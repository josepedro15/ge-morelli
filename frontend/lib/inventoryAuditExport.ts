import type {
    AuditExportRow,
    AuditSessionItem,
    MonthlyBatchItem,
    MonthlyInventoryReportSummary,
    MonthlyReportDetailRow,
} from "@/types/inventoryAudit";

export function toDailyExportRows(items: AuditSessionItem[]): AuditExportRow[] {
    return items.map((i) => ({
        id_produto: i.id_produto,
        produto_descricao: i.produto_descricao ?? "",
        saldo_sistema: i.estoque_atual,
        localizacao: "—",
        motivo: i.motivo,
        classe_abc: i.classe_abc ?? "",
        contagem_1: i.counted_qty === null ? "" : String(i.counted_qty),
        contagem_2: "",
        conferencia: i.divergence_qty === null ? "" : i.divergence_qty === 0 ? "OK" : "DIVERGENTE",
        observacoes: i.notes ?? "",
    }));
}

export function toMonthlyExportRows(items: MonthlyBatchItem[]): AuditExportRow[] {
    return items.map((i) => ({
        id_produto: i.id_produto,
        produto_descricao: i.produto_descricao_snapshot ?? "",
        saldo_sistema: i.saldo_sistema,
        localizacao: "—",
        motivo: "Lote mensal",
        classe_abc: "",
        contagem_1: i.counted_qty === null ? "" : String(i.counted_qty),
        contagem_2: "",
        conferencia: i.divergence_qty === null ? "" : i.divergence_qty === 0 ? "OK" : "DIVERGENTE",
        observacoes: i.notes ?? "",
    }));
}

/** Folha Resumo do relatório mensal (duas colunas). */
export function monthlyReportSummaryToRows(
    s: MonthlyInventoryReportSummary
): { metrica: string; valor: string | number }[] {
    return [
        { metrica: "Período (mês)", valor: s.month_ref },
        { metrica: "Total de SKUs", valor: s.total_skus },
        { metrica: "SKUs com contagem", valor: s.counted_skus },
        { metrica: "SKUs pendentes", valor: s.pending_skus },
        { metrica: "SKUs com divergência", valor: s.divergent_skus },
        { metrica: "Soma |divergência|", valor: s.sum_abs_divergence },
        { metrica: "% contado", valor: `${s.pct_counted}%` },
    ];
}

/** Folha Detalhe: chaves estáveis para json_to_sheet. */
export function monthlyReportDetailToExportRows(rows: MonthlyReportDetailRow[]) {
    return rows.map((r) => ({
        lote: r.lote,
        id_produto: r.id_produto,
        produto_descricao: r.produto_descricao,
        saldo_sistema: r.saldo_sistema,
        contagem: r.contagem,
        divergencia: r.divergencia,
        custo_unitario: r.custo_unitario === null ? "" : r.custo_unitario,
        valor_sobrando: r.valor_sobrando === null ? "" : r.valor_sobrando,
        valor_faltando: r.valor_faltando === null ? "" : r.valor_faltando,
        conferencia: r.conferencia,
        observacoes: r.observacoes,
    }));
}
