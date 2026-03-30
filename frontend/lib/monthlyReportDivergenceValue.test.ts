import { describe, it, expect } from "vitest";
import { valorSobraFaltaMonetario } from "./monthlyReportDivergenceValue";

describe("valorSobraFaltaMonetario", () => {
    it("sem divergência (null): ambos null", () => {
        expect(valorSobraFaltaMonetario(null, 5)).toEqual({ valorSobrando: null, valorFaltando: null });
    });

    it("divergência zero: ambos null", () => {
        expect(valorSobraFaltaMonetario(0, 5)).toEqual({ valorSobrando: null, valorFaltando: null });
    });

    it("sobra: valor no sobrando", () => {
        expect(valorSobraFaltaMonetario(2, 3.5)).toEqual({ valorSobrando: 7, valorFaltando: null });
    });

    it("falta: valor no faltando", () => {
        expect(valorSobraFaltaMonetario(-4, 2.25)).toEqual({ valorSobrando: null, valorFaltando: 9 });
    });

    it("arredonda a 2 casas", () => {
        expect(valorSobraFaltaMonetario(3, 1.333)).toEqual({ valorSobrando: 4, valorFaltando: null });
    });

    it("custo zero com divergência: valores zero", () => {
        expect(valorSobraFaltaMonetario(10, 0)).toEqual({ valorSobrando: 0, valorFaltando: null });
        expect(valorSobraFaltaMonetario(-2, 0)).toEqual({ valorSobrando: null, valorFaltando: 0 });
    });

    it("custo inválido: ambos null", () => {
        expect(valorSobraFaltaMonetario(1, NaN)).toEqual({ valorSobrando: null, valorFaltando: null });
        expect(valorSobraFaltaMonetario(1, -1)).toEqual({ valorSobrando: null, valorFaltando: null });
    });
});
