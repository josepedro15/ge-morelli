import type { MonthlyInventoryReportSummary } from "@/types/inventoryAudit";

export interface AggregateInputRow {
    counted_qty: number | null;
    divergence_qty: number | null;
}

/**
 * Métricas agregadas a partir de todas as linhas de itens do inventário mensal (todos os lotes do mês).
 */
export function aggregateMonthlyInventoryMetrics(
    monthRef: string,
    items: AggregateInputRow[]
): MonthlyInventoryReportSummary {
    const totalSkus = items.length;
    let countedSkus = 0;
    let divergentSkus = 0;
    let sumAbsDivergence = 0;

    for (const i of items) {
        if (i.counted_qty !== null && i.counted_qty !== undefined) {
            countedSkus += 1;
        }
        const d = i.divergence_qty;
        if (d !== null && d !== undefined && Number(d) !== 0) {
            divergentSkus += 1;
            sumAbsDivergence += Math.abs(Number(d));
        }
    }

    const pendingSkus = totalSkus - countedSkus;
    const pctCounted = totalSkus > 0 ? Math.round((countedSkus / totalSkus) * 1000) / 10 : 0;

    return {
        month_ref: monthRef,
        total_skus: totalSkus,
        counted_skus: countedSkus,
        pending_skus: pendingSkus,
        divergent_skus: divergentSkus,
        sum_abs_divergence: Math.round(sumAbsDivergence * 100) / 100,
        pct_counted: pctCounted,
    };
}
