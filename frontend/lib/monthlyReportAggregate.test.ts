import { describe, it, expect } from "vitest";
import { aggregateMonthlyInventoryMetrics } from "./monthlyReportAggregate";

describe("aggregateMonthlyInventoryMetrics", () => {
    it("retorna zeros para lista vazia", () => {
        const s = aggregateMonthlyInventoryMetrics("2026-03", []);
        expect(s.month_ref).toBe("2026-03");
        expect(s.total_skus).toBe(0);
        expect(s.counted_skus).toBe(0);
        expect(s.pending_skus).toBe(0);
        expect(s.divergent_skus).toBe(0);
        expect(s.sum_abs_divergence).toBe(0);
        expect(s.pct_counted).toBe(0);
    });

    it("conta contagens e divergências", () => {
        const s = aggregateMonthlyInventoryMetrics("2026-01", [
            { counted_qty: 10, divergence_qty: 0 },
            { counted_qty: 5, divergence_qty: 2 },
            { counted_qty: null, divergence_qty: null },
        ]);
        expect(s.total_skus).toBe(3);
        expect(s.counted_skus).toBe(2);
        expect(s.pending_skus).toBe(1);
        expect(s.divergent_skus).toBe(1);
        expect(s.sum_abs_divergence).toBe(2);
        expect(s.pct_counted).toBeCloseTo(66.7, 0);
    });

    it("conta divergência negativa no somatório absoluto", () => {
        const s = aggregateMonthlyInventoryMetrics("2026-02", [
            { counted_qty: 1, divergence_qty: -3 },
        ]);
        expect(s.divergent_skus).toBe(1);
        expect(s.sum_abs_divergence).toBe(3);
    });
});
