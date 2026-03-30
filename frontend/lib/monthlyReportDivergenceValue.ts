/**
 * Valores monetários de sobra/falta no relatório mensal (divergência = contagem − saldo).
 * Custo inválido ou ausente: sem valores monetários (null).
 */
export function valorSobraFaltaMonetario(
    divergenceQty: number | null | undefined,
    custoUnitario: number
): { valorSobrando: number | null; valorFaltando: number | null } {
    if (!Number.isFinite(custoUnitario) || custoUnitario < 0) {
        return { valorSobrando: null, valorFaltando: null };
    }
    if (divergenceQty === null || divergenceQty === undefined || Number.isNaN(Number(divergenceQty))) {
        return { valorSobrando: null, valorFaltando: null };
    }
    const d = Number(divergenceQty);
    if (d === 0) {
        return { valorSobrando: null, valorFaltando: null };
    }
    const round2 = (n: number) => Math.round(n * 100) / 100;
    if (d > 0) {
        return { valorSobrando: round2(d * custoUnitario), valorFaltando: null };
    }
    return { valorSobrando: null, valorFaltando: round2(-d * custoUnitario) };
}
