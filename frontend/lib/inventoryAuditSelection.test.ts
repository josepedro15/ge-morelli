import { describe, it, expect } from "vitest";
import {
    buildDailyAuditList,
    calculateDivergence,
    calculateIdealPerDay,
    splitProductsIntoFixedBatches,
    stableHash,
    scoreForDay,
    isMandatoryAudit,
} from "./inventoryAuditSelection";
import type { DadosEstoque } from "@/types/estoque";

function mockProduct(overrides: Partial<DadosEstoque>): DadosEstoque {
    return {
        id: overrides.id_produto ?? 1,
        id_produto: overrides.id_produto ?? 1,
        produto_descricao: overrides.produto_descricao ?? "Produto",
        fornecedor_principal: null,
        cod_fornecedor: null,
        compras_do_fornecedor: 0,
        ultima_compra_fornecedor: null,
        qtd_fornecedores: 0,
        todos_fornecedores: null,
        estoque_atual: overrides.estoque_atual ?? 10,
        estoque_transito: 0,
        estoque_projetado: 10,
        pedidos_abertos: 0,
        dias_aguardando: null,
        fornecedores_pendentes: null,
        preco: 1,
        custo: 0.5,
        margem_unitaria: 0.5,
        margem_percentual: 50,
        qtd_vendida_60d: 0,
        faturamento_60d: 0,
        lucro_60d: 0,
        media_diaria_venda: 0,
        dias_de_cobertura: 10,
        dias_cobertura_projetado: 10,
        status_ruptura: overrides.status_ruptura ?? "🟢 Saudável",
        classe_abc: overrides.classe_abc ?? "C",
        percentual_acumulado_abc: 50,
        giro_mensal: 0,
        valor_estoque_custo: 5,
        valor_estoque_venda: 10,
        valor_transito_custo: 0,
        sugestao_compra_ajustada: 0,
        sugestao_compra_60d: 0,
        vendas_periodo_atual: 0,
        vendas_periodo_anterior: 0,
        tendencia: "➡️ Estável",
        variacao_percentual: 0,
        ultima_venda: null,
        dias_sem_venda: 0,
        prioridade_compra: "5-NENHUMA",
        alerta_estoque: "✅ OK",
        ...overrides,
    } as DadosEstoque;
}

describe("stableHash / scoreForDay", () => {
    it("retorna o mesmo hash para a mesma entrada", () => {
        expect(stableHash("a")).toBe(stableHash("a"));
        expect(stableHash("x:y")).not.toBe(stableHash("y:x"));
    });

    it("scoreForDay é determinístico por id e data", () => {
        expect(scoreForDay(100, "2026-03-30")).toBe(scoreForDay(100, "2026-03-30"));
        expect(scoreForDay(100, "2026-03-30")).not.toBe(scoreForDay(100, "2026-03-31"));
    });
});

describe("isMandatoryAudit", () => {
    it("identifica ruptura e crítico", () => {
        expect(isMandatoryAudit(mockProduct({ status_ruptura: "🔴 Ruptura" }))).toBe(true);
        expect(isMandatoryAudit(mockProduct({ status_ruptura: "🟠 Crítico" }))).toBe(true);
        expect(isMandatoryAudit(mockProduct({ status_ruptura: "🟢 Saudável" }))).toBe(false);
    });
});

describe("buildDailyAuditList", () => {
    it("lista idêntica para a mesma data e mesmos produtos", () => {
        const items = [
            mockProduct({ id_produto: 1, id: 1, status_ruptura: "🔴 Ruptura", classe_abc: "A" }),
            mockProduct({ id_produto: 2, id: 2, classe_abc: "A" }),
            mockProduct({ id_produto: 3, id: 3, classe_abc: "B" }),
        ];
        const a = buildDailyAuditList(items, "2026-03-15");
        const b = buildDailyAuditList(items, "2026-03-15");
        expect(a.items).toEqual(b.items);
        expect(a.dateISO).toBe("2026-03-15");
    });

    it("respeita targetCount e prioriza ruptura/crítico", () => {
        const items = [
            mockProduct({ id_produto: 10, id: 10, status_ruptura: "🔴 Ruptura" }),
            mockProduct({ id_produto: 11, id: 11, status_ruptura: "🟠 Crítico" }),
            mockProduct({ id_produto: 12, id: 12, status_ruptura: "🟢 Saudável", classe_abc: "A" }),
            mockProduct({ id_produto: 13, id: 13, status_ruptura: "🟢 Saudável", classe_abc: "B" }),
        ];
        const r = buildDailyAuditList(items, "2026-01-01", { targetCount: 2 });
        const ids = r.items.map((x) => x.id_produto);
        expect(r.items.length).toBe(2);
        expect(ids).toContain(10);
        expect(ids).toContain(11);
    });

    it("mudança de data altera seleção por score", () => {
        const pool: DadosEstoque[] = [];
        for (let i = 100; i < 200; i++) {
            pool.push(
                mockProduct({
                    id: i,
                    id_produto: i,
                    classe_abc: "A",
                    status_ruptura: "🟢 Saudável",
                })
            );
        }
        const r1 = buildDailyAuditList(pool, "2026-06-01", { targetCount: 20 });
        const r2 = buildDailyAuditList(pool, "2026-06-02", { targetCount: 20 });
        const s1 = r1.items
            .filter((x) => x.motivo === "Rodízio ABC-A")
            .map((x) => x.id_produto)
            .sort((a, b) => a - b);
        const s2 = r2.items
            .filter((x) => x.motivo === "Rodízio ABC-A")
            .map((x) => x.id_produto)
            .sort((a, b) => a - b);
        expect(s1.length).toBe(20);
        expect(s2.length).toBe(20);
        expect(s1).not.toEqual(s2);
    });
});

describe("calculateDivergence", () => {
    it("calcula divergência corretamente", () => {
        expect(calculateDivergence(10, 8)).toEqual({ divergenceQty: -2, divergenceAbs: 2 });
        expect(calculateDivergence(10, 10)).toEqual({ divergenceQty: 0, divergenceAbs: 0 });
        expect(calculateDivergence(10, null)).toEqual({ divergenceQty: null, divergenceAbs: null });
    });
});

describe("calculateIdealPerDay", () => {
    it("aplica piso e teto", () => {
        expect(calculateIdealPerDay(100, 20)).toBe(10);
        expect(calculateIdealPerDay(5000, 10)).toBe(60);
        expect(calculateIdealPerDay(240, 12)).toBe(20);
    });
});

describe("splitProductsIntoFixedBatches", () => {
    it("divide em lotes fixos", () => {
        const data = [1, 2, 3, 4, 5];
        const chunks = splitProductsIntoFixedBatches(data, 2);
        expect(chunks).toEqual([[1, 2], [3, 4], [5]]);
    });
});
