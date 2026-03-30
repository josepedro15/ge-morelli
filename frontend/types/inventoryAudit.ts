// Tipos: auxílio a inventários (auditoria diária + exportação)

export type AuditMotivo =
    | "Ruptura"
    | "Crítico"
    | "Rodízio ABC-A"
    | "Rodízio ABC-B"
    | "Rodízio ABC-C";

export interface AuditListItem {
    id_produto: number;
    produto_descricao: string | null;
    estoque_atual: number;
    custo: number;
    classe_abc: string;
    motivo: AuditMotivo;
    status_ruptura: string | null;
}

export interface DailyAuditConfig {
    targetCount: number;
    quotaA?: number;
    quotaB?: number;
    quotaC?: number;
}

export interface DailyAuditResult {
    items: AuditListItem[];
    dateISO: string;
    mandatoryCount: number;
    rotationCount: number;
    suggestedIdealCount: number;
    targetCount: number;
}

export interface AuditExportRow {
    id_produto: number;
    produto_descricao: string;
    saldo_sistema: number;
    localizacao: string;
    motivo: string;
    classe_abc: string;
    contagem_1: string;
    contagem_2: string;
    conferencia: string;
    observacoes: string;
}

export interface AuditSession {
    id: number;
    audit_date: string;
    branch_id: string | null;
    target_count: number;
    suggested_count: number;
    status: "open" | "closed";
    created_by: string;
    created_at: string;
}

export interface AuditSessionItem extends AuditListItem {
    id: number;
    session_id: number;
    counted_qty: number | null;
    divergence_qty: number | null;
    divergence_abs: number | null;
    counted_by: string | null;
    counted_at: string | null;
    notes: string | null;
}

export interface MonthlyBatch {
    id: number;
    month_ref: string;
    branch_id: string | null;
    batch_number: number;
    batch_size: number;
    total_items: number;
    created_by: string;
    created_at: string;
}

export interface MonthlyBatchItem {
    id: number;
    batch_id: number;
    id_produto: number;
    produto_descricao_snapshot: string | null;
    saldo_sistema: number;
    counted_qty: number | null;
    divergence_qty: number | null;
    notes: string | null;
    counted_by: string | null;
    counted_at: string | null;
}

/** Resumo do relatório mensal (todas as contagens do month_ref). */
export interface MonthlyInventoryReportSummary {
    month_ref: string;
    total_skus: number;
    counted_skus: number;
    pending_skus: number;
    divergent_skus: number;
    sum_abs_divergence: number;
    pct_counted: number;
}

/** Linha de detalhe do relatório com número do lote. */
export interface MonthlyReportDetailRow {
    lote: number;
    id_produto: number;
    produto_descricao: string;
    saldo_sistema: number;
    contagem: string;
    divergencia: string;
    conferencia: string;
    observacoes: string;
    /** Custo unitário atual em `dados_estoque`; null se SKU não encontrado ou inválido. */
    custo_unitario: number | null;
    /** R$ de sobra (divergência > 0 × custo); null se não aplicável. */
    valor_sobrando: number | null;
    /** R$ de falta (divergência < 0 × |divergência| × custo); null se não aplicável. */
    valor_faltando: number | null;
}
