import type { DadosEstoque } from "@/types/estoque";
import type {
    AuditExportRow,
    AuditListItem,
    AuditMotivo,
    DailyAuditConfig,
    DailyAuditResult,
} from "@/types/inventoryAudit";

const DEFAULT_TARGET_COUNT = 20;

/** FNV-1a — estável entre execuções para a mesma string */
export function stableHash(input: string): number {
    let h = 2166136261;
    for (let i = 0; i < input.length; i++) {
        h ^= input.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return h >>> 0;
}

export function scoreForDay(idProduto: number, dayKey: string): number {
    return stableHash(`${idProduto}:${dayKey}`);
}

export function isMandatoryAudit(p: DadosEstoque): boolean {
    const s = p.status_ruptura ?? "";
    return s.includes("Ruptura") || s.includes("Crítico");
}

export function mandatoryMotivo(p: DadosEstoque): AuditMotivo {
    const s = p.status_ruptura ?? "";
    if (s.includes("Ruptura")) return "Ruptura";
    if (s.includes("Crítico")) return "Crítico";
    return "Crítico";
}

function priorityWeight(p: DadosEstoque): number {
    const status = p.status_ruptura ?? "";
    if (status.includes("Ruptura")) return 0;
    if (status.includes("Crítico")) return 1;
    const abc = p.classe_abc ?? "";
    if (abc === "A") return 2;
    if (abc === "B") return 3;
    if (abc === "C") return 4;
    return 5;
}

function toAuditItem(p: DadosEstoque, motivo: AuditMotivo): AuditListItem {
    return {
        id_produto: p.id_produto,
        produto_descricao: p.produto_descricao,
        estoque_atual: Number(p.estoque_atual) || 0,
        custo: Number(p.custo) || 0,
        classe_abc: p.classe_abc ?? "",
        motivo,
        status_ruptura: p.status_ruptura,
    };
}

function reasonFromProduct(p: DadosEstoque): AuditMotivo {
    const s = p.status_ruptura ?? "";
    if (s.includes("Ruptura")) return "Ruptura";
    if (s.includes("Crítico")) return "Crítico";
    return rotationMotivo(p.classe_abc ?? "");
}

function rotationMotivo(abc: string): AuditMotivo {
    if (abc === "A") return "Rodízio ABC-A";
    if (abc === "B") return "Rodízio ABC-B";
    return "Rodízio ABC-C";
}

export function calculateDivergence(
    saldoSistema: number,
    countedQty: number | null
): { divergenceQty: number | null; divergenceAbs: number | null } {
    if (countedQty === null || Number.isNaN(countedQty)) {
        return { divergenceQty: null, divergenceAbs: null };
    }
    const d = countedQty - saldoSistema;
    return { divergenceQty: d, divergenceAbs: Math.abs(d) };
}

export function calculateIdealPerDay(
    totalProducts: number,
    remainingBusinessDays: number
): number {
    if (remainingBusinessDays <= 0) return 10;
    const raw = Math.ceil(totalProducts / remainingBusinessDays);
    return Math.max(10, Math.min(60, raw));
}

export function splitProductsIntoFixedBatches<T>(items: T[], batchSize: number): T[][] {
    if (batchSize <= 0) return [items];
    const batches: T[][] = [];
    for (let i = 0; i < items.length; i += batchSize) {
        batches.push(items.slice(i, i + batchSize));
    }
    return batches;
}

/**
 * Monta a lista do dia: ordenação por prioridade (ruptura/crítico primeiro, depois ABC), desempate
 * determinístico; depois top-N até targetCount. suggestedIdealCount no resultado é preenchido pelo caller.
 */
export function buildDailyAuditList(
    produtos: DadosEstoque[],
    dateISO: string,
    config: Partial<DailyAuditConfig> = {}
): DailyAuditResult {
    const dayKey = dateISO.slice(0, 10);
    const targetCount = Math.max(1, config.targetCount ?? DEFAULT_TARGET_COUNT);

    const ranked = [...produtos].sort((a, b) => {
        const p = priorityWeight(a) - priorityWeight(b);
        if (p !== 0) return p;
        const s = scoreForDay(a.id_produto, dayKey) - scoreForDay(b.id_produto, dayKey);
        if (s !== 0) return s;
        return a.id_produto - b.id_produto;
    });

    const selected = ranked.slice(0, targetCount);
    const combined = selected.map((p) => toAuditItem(p, reasonFromProduct(p)));

    const mandatoryCount = combined.filter(
        (i) => i.motivo === "Ruptura" || i.motivo === "Crítico"
    ).length;

    return {
        items: combined,
        dateISO: dayKey,
        mandatoryCount,
        rotationCount: combined.length - mandatoryCount,
        suggestedIdealCount: 0,
        targetCount,
    };
}

export function auditItemsToExportRows(items: AuditListItem[]): AuditExportRow[] {
    return items.map((i) => ({
        id_produto: i.id_produto,
        produto_descricao: i.produto_descricao ?? "",
        saldo_sistema: i.estoque_atual,
        localizacao: "—",
        motivo: i.motivo,
        classe_abc: i.classe_abc,
        contagem_1: "",
        contagem_2: "",
        conferencia: "",
        observacoes: "",
    }));
}
