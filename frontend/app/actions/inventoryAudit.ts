"use server";

/**
 * Inventário / auditoria (Supabase `inventory_*`).
 *
 * Segurança com `getSupabaseForServer()` (service role ignora RLS): todas as leituras/escritas
 * devem filtrar pelo ator (`resolveActorUserId` → `user_id` / `created_by`). Não expor dados
 * sem verificar sessão/lote pertencente ao utilizador (ver `listAuditSessionItems`, `saveAuditCount`,
 * `getMonthlyBatchItems`, `saveMonthlyBatchCount`). Relatórios mensais usam apenas `batch_id`
 * devolvidos por `listMonthlyBatches` (já filtrado por `created_by` e `branch_id`).
 */

import { getStockDataCachedForInventory } from "@/app/actions/inventory";
import { valorSobraFaltaMonetario } from "@/lib/monthlyReportDivergenceValue";
import { getSupabaseForServer } from "@/lib/supabaseService";
import {
    buildDailyAuditList,
    calculateDivergence,
    calculateIdealPerDay,
    splitProductsIntoFixedBatches,
} from "@/lib/inventoryAuditSelection";
import type {
    AuditListItem,
    AuditSession,
    AuditSessionItem,
    DailyAuditConfig,
    DailyAuditResult,
    MonthlyBatch,
    MonthlyBatchItem,
    MonthlyInventoryReportSummary,
    MonthlyReportDetailRow,
} from "@/types/inventoryAudit";
import { aggregateMonthlyInventoryMetrics } from "@/lib/monthlyReportAggregate";
import { logger } from "@/lib/logger";
import { createClient } from "@/utils/supabase/server";

function parseDateISO(input: string | undefined): string {
    if (!input || !/^\d{4}-\d{2}-\d{2}$/.test(input.slice(0, 10))) {
        return new Date().toISOString().slice(0, 10);
    }
    return input.slice(0, 10);
}

function monthRefFromDate(dateISO: string): string {
    return dateISO.slice(0, 7);
}

function toNumber(value: unknown, fallback = 0): number {
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
}

function countBusinessDaysRemaining(dateISO: string): number {
    const now = new Date(`${dateISO}T12:00:00`);
    const end = new Date(now.getFullYear(), now.getMonth() + 1, 0, 12, 0, 0);
    let count = 0;
    const cursor = new Date(now);
    while (cursor <= end) {
        const day = cursor.getDay();
        if (day !== 0 && day !== 6) count += 1;
        cursor.setDate(cursor.getDate() + 1);
    }
    return count;
}

/** Utilizador autenticado (Supabase Auth) ou null — nunca partilhar dados entre anónimos. */
async function resolveActorUserId(explicitUserId?: string): Promise<string | null> {
    if (explicitUserId && explicitUserId.trim()) return explicitUserId.trim();
    try {
        const supabase = await createClient();
        const {
            data: { user },
        } = await supabase.auth.getUser();
        if (user?.id) return user.id;
    } catch {
        // noop
    }
    return null;
}

/** Linhas só para exibição quando o banco ainda não tem registros (migração pendente ou falha no upsert). */
function mapAuditListToSessionItems(list: AuditListItem[], sessionId: number): AuditSessionItem[] {
    return list.map((i, idx) => ({
        ...i,
        id: -(idx + 1),
        session_id: sessionId,
        counted_qty: null,
        divergence_qty: null,
        divergence_abs: null,
        counted_by: null,
        counted_at: null,
        notes: null,
    }));
}

function mapSessionItem(row: any): AuditSessionItem {
    return {
        id: toNumber(row.id),
        session_id: toNumber(row.session_id),
        id_produto: toNumber(row.id_produto),
        produto_descricao: row.produto_descricao_snapshot ?? null,
        estoque_atual: toNumber(row.saldo_sistema),
        custo: 0,
        classe_abc: row.abc_class ?? "",
        motivo: row.motivo,
        status_ruptura: row.status_ruptura_snapshot ?? null,
        counted_qty: row.counted_qty === null ? null : toNumber(row.counted_qty),
        divergence_qty: row.divergence_qty === null ? null : toNumber(row.divergence_qty),
        divergence_abs: row.divergence_abs === null ? null : toNumber(row.divergence_abs),
        counted_by: row.counted_by ?? null,
        counted_at: row.counted_at ?? null,
        notes: row.notes ?? null,
    };
}

export async function getDailyTarget(userId?: string, branchId?: string | null): Promise<number> {
    try {
        const actorId = await resolveActorUserId(userId);
        if (!actorId) return 20;
        const supabase = getSupabaseForServer();
        let query = supabase
            .from("inventory_audit_settings")
            .select("daily_target_count")
            .eq("user_id", actorId)
            .limit(1);
        query = branchId ? query.eq("branch_id", branchId) : query.is("branch_id", null);
        const { data } = await query.maybeSingle();
        return toNumber(data?.daily_target_count, 20);
    } catch (e) {
        logger.error("getDailyTarget:", e);
        return 20;
    }
}

export async function updateDailyTarget(
    targetCount: number,
    userId?: string,
    branchId?: string | null
): Promise<{ success: boolean; targetCount: number }> {
    const safeTarget = Math.max(1, Math.floor(targetCount));
    try {
        const actorId = await resolveActorUserId(userId);
        if (!actorId) return { success: false, targetCount: safeTarget };
        const supabase = getSupabaseForServer();
        const payload = {
            user_id: actorId,
            branch_id: branchId ?? null,
            daily_target_count: safeTarget,
        };
        const { error } = await supabase
            .from("inventory_audit_settings")
            .upsert(payload, { onConflict: "user_id,branch_id" });
        if (error) throw error;
        return { success: true, targetCount: safeTarget };
    } catch (e) {
        logger.error("updateDailyTarget:", e);
        return { success: false, targetCount: safeTarget };
    }
}

/**
 * Lista de auditoria do dia: prioridade global (ruptura/crítico primeiro) + rodízio ABC, top-N por meta (determinístico por data).
 */
export async function getDailyAuditList(
    dateISO?: string,
    config?: Partial<DailyAuditConfig>
): Promise<DailyAuditResult> {
    try {
        const produtos = await getStockDataCachedForInventory();
        const day = parseDateISO(dateISO);
        const daysRemaining = countBusinessDaysRemaining(day);
        const suggestedIdealCount = calculateIdealPerDay(produtos.length, daysRemaining);
        const targetCount = Math.max(1, config?.targetCount ?? suggestedIdealCount);
        const result = buildDailyAuditList(produtos, day, { ...config, targetCount });
        return { ...result, suggestedIdealCount, targetCount };
    } catch (e) {
        logger.error("getDailyAuditList:", e);
        const day = parseDateISO(dateISO);
        return {
            items: [],
            dateISO: day,
            mandatoryCount: 0,
            rotationCount: 0,
            suggestedIdealCount: 20,
            targetCount: config?.targetCount ?? 20,
        };
    }
}

export async function getOrCreateDailySession(
    auditDate: string,
    targetCount: number,
    branchId?: string | null,
    userId?: string
): Promise<AuditSession | null> {
    try {
        const actorId = await resolveActorUserId(userId);
        if (!actorId) return null;
        const supabase = getSupabaseForServer();
        const day = parseDateISO(auditDate);

        let lookup = supabase
            .from("inventory_audit_session")
            .select("*")
            .eq("audit_date", day)
            .eq("created_by", actorId)
            .limit(1);
        lookup = branchId ? lookup.eq("branch_id", branchId) : lookup.is("branch_id", null);
        const { data: existing } = await lookup.maybeSingle();
        if (existing) return existing as AuditSession;

        const { data, error } = await supabase
            .from("inventory_audit_session")
            .insert({
                audit_date: day,
                branch_id: branchId ?? null,
                target_count: Math.max(1, Math.floor(targetCount)),
                suggested_count: Math.max(1, Math.floor(targetCount)),
                status: "open",
                created_by: actorId,
            })
            .select("*")
            .single();
        if (error) throw error;
        return data as AuditSession;
    } catch (e) {
        logger.error("getOrCreateDailySession:", e);
        return null;
    }
}

export async function listAuditSessionItems(
    sessionId: number,
    userId?: string
): Promise<AuditSessionItem[]> {
    try {
        const actorId = await resolveActorUserId(userId);
        if (!actorId) return [];
        const supabase = getSupabaseForServer();
        const { data: sessionRow } = await supabase
            .from("inventory_audit_session")
            .select("id")
            .eq("id", sessionId)
            .eq("created_by", actorId)
            .maybeSingle();
        if (!sessionRow) return [];

        const { data, error } = await supabase
            .from("inventory_audit_item")
            .select("*")
            .eq("session_id", sessionId)
            .order("id_produto", { ascending: true });
        if (error) throw error;
        return (data ?? []).map(mapSessionItem);
    } catch (e) {
        logger.error("listAuditSessionItems:", e);
        return [];
    }
}

export async function saveAuditCount(
    sessionId: number,
    idProduto: number,
    countedQty: number,
    notes?: string,
    userId?: string
): Promise<{ success: boolean }> {
    try {
        const actorId = await resolveActorUserId(userId);
        if (!actorId) return { success: false };
        const supabase = getSupabaseForServer();

        const { data: sessionRow, error: sessionErr } = await supabase
            .from("inventory_audit_session")
            .select("id")
            .eq("id", sessionId)
            .eq("created_by", actorId)
            .maybeSingle();
        if (sessionErr || !sessionRow) return { success: false };

        const { data: row, error: rowError } = await supabase
            .from("inventory_audit_item")
            .select("id, saldo_sistema")
            .eq("session_id", sessionId)
            .eq("id_produto", idProduto)
            .single();
        if (rowError || !row) throw rowError ?? new Error("Item não encontrado");

        const saldoSistema = toNumber(row.saldo_sistema);
        const { divergenceQty, divergenceAbs } = calculateDivergence(saldoSistema, countedQty);

        const { error } = await supabase
            .from("inventory_audit_item")
            .update({
                counted_qty: countedQty,
                divergence_qty: divergenceQty,
                divergence_abs: divergenceAbs,
                notes: notes ?? null,
                counted_by: actorId,
                counted_at: new Date().toISOString(),
            })
            .eq("id", row.id);
        if (error) throw error;
        return { success: true };
    } catch (e) {
        logger.error("saveAuditCount:", e);
        return { success: false };
    }
}

export async function getDailyAuditOperational(
    dateISO?: string,
    targetCount?: number,
    branchId?: string | null,
    userId?: string
): Promise<{
    session: AuditSession | null;
    result: DailyAuditResult;
    items: AuditSessionItem[];
    authenticated: boolean;
}> {
    const actorId = await resolveActorUserId(userId);
    const authenticated = actorId !== null;

    const target = targetCount ?? (await getDailyTarget(undefined, branchId));
    const result = await getDailyAuditList(dateISO, { targetCount: target });

    if (!actorId) {
        return {
            session: null,
            result,
            items: mapAuditListToSessionItems(result.items, 0),
            authenticated: false,
        };
    }

    const session = await getOrCreateDailySession(result.dateISO, target, branchId, actorId);

    if (!session) {
        return {
            session: null,
            result,
            items: mapAuditListToSessionItems(result.items, 0),
            authenticated: true,
        };
    }

    const sid = toNumber(session.id);

    if (result.items.length > 0) {
        try {
            const supabase = getSupabaseForServer();
            const rows = result.items.map((i) => ({
                session_id: sid,
                id_produto: i.id_produto,
                produto_descricao_snapshot: i.produto_descricao,
                saldo_sistema: i.estoque_atual,
                motivo: i.motivo,
                abc_class: i.classe_abc,
                status_ruptura_snapshot: i.status_ruptura,
            }));
            const { error } = await supabase
                .from("inventory_audit_item")
                .upsert(rows, { onConflict: "session_id,id_produto" });
            if (error) throw error;
        } catch (e) {
            logger.error("getDailyAuditOperational upsert:", e);
        }
    }

    let items = await listAuditSessionItems(sid);
    if (items.length === 0 && result.items.length > 0) {
        items = mapAuditListToSessionItems(result.items, sid);
    }

    const sessionNormalized: AuditSession = {
        ...session,
        id: sid,
    };

    return { session: sessionNormalized, result, items, authenticated: true };
}

export async function generateMonthlyBatches(
    monthRef?: string,
    batchSize = 100,
    branchId?: string | null,
    userId?: string
): Promise<{ success: boolean; batches: MonthlyBatch[] }> {
    try {
        const actorId = await resolveActorUserId(userId);
        if (!actorId) return { success: false, batches: [] };
        const day = parseDateISO(`${monthRefFromDate(parseDateISO(undefined))}-01`);
        const month = monthRef ?? monthRefFromDate(day);
        const size = Math.max(1, Math.floor(batchSize));
        const supabase = getSupabaseForServer();

        let existingQuery = supabase
            .from("inventory_monthly_batch")
            .select("id")
            .eq("month_ref", month)
            .eq("created_by", actorId);
        existingQuery = branchId ? existingQuery.eq("branch_id", branchId) : existingQuery.is("branch_id", null);
        const { data: existing } = await existingQuery;
        const existingIds = (existing ?? []).map((x: any) => x.id);
        if (existingIds.length > 0) {
            await supabase.from("inventory_monthly_batch_item").delete().in("batch_id", existingIds);
            await supabase.from("inventory_monthly_batch").delete().in("id", existingIds);
        }

        const produtos = await getStockDataCachedForInventory();
        const ordered = [...produtos].sort((a, b) => a.id_produto - b.id_produto);
        const grouped = splitProductsIntoFixedBatches(ordered, size);

        const insertedBatches: MonthlyBatch[] = [];
        for (let i = 0; i < grouped.length; i++) {
            const items = grouped[i];
            const { data: batch, error: batchError } = await supabase
                .from("inventory_monthly_batch")
                .insert({
                    month_ref: month,
                    branch_id: branchId ?? null,
                    batch_number: i + 1,
                    batch_size: size,
                    total_items: items.length,
                    created_by: actorId,
                })
                .select("*")
                .single();
            if (batchError || !batch) throw batchError ?? new Error("Falha ao criar lote");
            insertedBatches.push(batch as MonthlyBatch);

            const rows = items.map((p) => ({
                batch_id: batch.id,
                id_produto: p.id_produto,
                produto_descricao_snapshot: p.produto_descricao,
                saldo_sistema: toNumber(p.estoque_atual),
            }));
            const { error: itemError } = await supabase
                .from("inventory_monthly_batch_item")
                .insert(rows);
            if (itemError) throw itemError;
        }

        return { success: true, batches: insertedBatches };
    } catch (e) {
        logger.error("generateMonthlyBatches:", e);
        return { success: false, batches: [] };
    }
}

export async function clearMonthlyBatches(
    monthRef?: string,
    userId?: string,
    branchId?: string | null
): Promise<{ success: boolean }> {
    try {
        const actorId = await resolveActorUserId(userId);
        if (!actorId) return { success: false };
        const day = parseDateISO(`${monthRefFromDate(parseDateISO(undefined))}-01`);
        const month = monthRef ?? monthRefFromDate(day);
        const supabase = getSupabaseForServer();

        let existingQuery = supabase
            .from("inventory_monthly_batch")
            .select("id")
            .eq("month_ref", month)
            .eq("created_by", actorId);
        existingQuery = branchId ? existingQuery.eq("branch_id", branchId) : existingQuery.is("branch_id", null);
        const { data: existing } = await existingQuery;
        const existingIds = (existing ?? []).map((x: { id: number }) => x.id);
        if (existingIds.length > 0) {
            await supabase.from("inventory_monthly_batch_item").delete().in("batch_id", existingIds);
            await supabase.from("inventory_monthly_batch").delete().in("id", existingIds);
        }
        return { success: true };
    } catch (e) {
        logger.error("clearMonthlyBatches:", e);
        return { success: false };
    }
}

export async function getMonthlyInventoryReport(
    monthRef?: string,
    userId?: string,
    branchId?: string | null
): Promise<{ summary: MonthlyInventoryReportSummary; details: MonthlyReportDetailRow[] } | null> {
    try {
        const actorId = await resolveActorUserId(userId);
        if (!actorId) return null;
        const month = monthRef ?? monthRefFromDate(parseDateISO(undefined));
        const batches = await listMonthlyBatches(month, actorId, branchId);
        if (batches.length === 0) {
            return {
                summary: aggregateMonthlyInventoryMetrics(month, []),
                details: [],
            };
        }

        const supabase = getSupabaseForServer();
        const batchIds = batches.map((b) => b.id);
        const batchNumberById = new Map(batches.map((b) => [b.id, b.batch_number]));

        const { data: rows, error } = await supabase
            .from("inventory_monthly_batch_item")
            .select("*")
            .in("batch_id", batchIds);
        if (error) throw error;

        const items = (rows ?? []) as MonthlyBatchItem[];
        items.sort((a, b) => {
            const ba = batchNumberById.get(a.batch_id) ?? 0;
            const bb = batchNumberById.get(b.batch_id) ?? 0;
            if (ba !== bb) return ba - bb;
            return a.id_produto - b.id_produto;
        });
        const summary = aggregateMonthlyInventoryMetrics(month, items);

        const produtos = await getStockDataCachedForInventory();
        const custoPorSku = new Map<number, number>();
        for (const p of produtos) {
            const c = Number(p.custo);
            if (Number.isFinite(c) && c >= 0) {
                custoPorSku.set(p.id_produto, c);
            }
        }

        const details: MonthlyReportDetailRow[] = items.map((i) => {
            const lote = batchNumberById.get(i.batch_id) ?? 0;
            const conf =
                i.divergence_qty === null || i.divergence_qty === undefined
                    ? ""
                    : Number(i.divergence_qty) === 0
                      ? "OK"
                      : "DIVERGENTE";
            const custo = custoPorSku.get(i.id_produto);
            const custo_unitario = custo !== undefined ? custo : null;
            const { valorSobrando, valorFaltando } = valorSobraFaltaMonetario(
                i.divergence_qty,
                custo !== undefined ? custo : Number.NaN
            );
            return {
                lote,
                id_produto: i.id_produto,
                produto_descricao: i.produto_descricao_snapshot ?? "",
                saldo_sistema: toNumber(i.saldo_sistema),
                contagem: i.counted_qty === null || i.counted_qty === undefined ? "" : String(i.counted_qty),
                divergencia:
                    i.divergence_qty === null || i.divergence_qty === undefined ? "" : String(i.divergence_qty),
                conferencia: conf,
                observacoes: i.notes ?? "",
                custo_unitario,
                valor_sobrando: valorSobrando,
                valor_faltando: valorFaltando,
            };
        });

        return { summary, details };
    } catch (e) {
        logger.error("getMonthlyInventoryReport:", e);
        return null;
    }
}

export async function listMonthlyBatches(
    monthRef?: string,
    userId?: string,
    branchId?: string | null
): Promise<MonthlyBatch[]> {
    try {
        const actorId = await resolveActorUserId(userId);
        if (!actorId) return [];
        const month = monthRef ?? monthRefFromDate(parseDateISO(undefined));
        const supabase = getSupabaseForServer();
        let q = supabase
            .from("inventory_monthly_batch")
            .select("*")
            .eq("month_ref", month)
            .eq("created_by", actorId);
        q = branchId ? q.eq("branch_id", branchId) : q.is("branch_id", null);
        const { data, error } = await q.order("batch_number", { ascending: true });
        if (error) throw error;
        return (data ?? []) as MonthlyBatch[];
    } catch (e) {
        logger.error("listMonthlyBatches:", e);
        return [];
    }
}

export async function getMonthlyBatchItems(batchId: number, userId?: string): Promise<MonthlyBatchItem[]> {
    try {
        const actorId = await resolveActorUserId(userId);
        if (!actorId) return [];
        const supabase = getSupabaseForServer();
        const { data: batch, error: batchErr } = await supabase
            .from("inventory_monthly_batch")
            .select("id")
            .eq("id", batchId)
            .eq("created_by", actorId)
            .maybeSingle();
        if (batchErr || !batch) return [];

        const { data, error } = await supabase
            .from("inventory_monthly_batch_item")
            .select("*")
            .eq("batch_id", batchId)
            .order("id_produto", { ascending: true });
        if (error) throw error;
        return (data ?? []) as MonthlyBatchItem[];
    } catch (e) {
        logger.error("getMonthlyBatchItems:", e);
        return [];
    }
}

export async function saveMonthlyBatchCount(
    batchItemId: number,
    countedQty: number,
    notes?: string,
    userId?: string
): Promise<{ success: boolean }> {
    try {
        const actorId = await resolveActorUserId(userId);
        if (!actorId) return { success: false };
        const supabase = getSupabaseForServer();

        const { data: itemRow, error: itemErr } = await supabase
            .from("inventory_monthly_batch_item")
            .select("id, saldo_sistema, batch_id")
            .eq("id", batchItemId)
            .maybeSingle();
        if (itemErr || !itemRow) return { success: false };

        const { data: batch, error: batchErr } = await supabase
            .from("inventory_monthly_batch")
            .select("id")
            .eq("id", itemRow.batch_id)
            .eq("created_by", actorId)
            .maybeSingle();
        if (batchErr || !batch) return { success: false };

        const saldoSistema = toNumber(itemRow.saldo_sistema);
        const { divergenceQty } = calculateDivergence(saldoSistema, countedQty);

        const { error } = await supabase
            .from("inventory_monthly_batch_item")
            .update({
                counted_qty: countedQty,
                divergence_qty: divergenceQty,
                notes: notes ?? null,
                counted_by: actorId,
                counted_at: new Date().toISOString(),
            })
            .eq("id", batchItemId);
        if (error) throw error;
        return { success: true };
    } catch (e) {
        logger.error("saveMonthlyBatchCount:", e);
        return { success: false };
    }
}
