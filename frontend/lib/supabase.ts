import { createClient, type SupabaseClient } from "@supabase/supabase-js";

let _anon: SupabaseClient | null = null;

/**
 * Cliente anon singleton (lazy). Não chamar createClient no import do módulo —
 * evita falha no build (ex.: Vercel) quando o grafo de módulos carrega antes das env.
 */
export function getSupabaseAnon(): SupabaseClient {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!url || !key) {
        throw new Error(
            "Missing NEXT_PUBLIC_SUPABASE_URL or NEXT_PUBLIC_SUPABASE_ANON_KEY"
        );
    }
    if (!_anon) {
        _anon = createClient(url, key);
    }
    return _anon;
}

/** Compat: delega ao singleton lazy (só cria o client no primeiro acesso). */
export const supabase: SupabaseClient = new Proxy({} as SupabaseClient, {
    get(_target, prop, receiver) {
        const client = getSupabaseAnon();
        const value = Reflect.get(client, prop, receiver);
        if (typeof value === "function") {
            return value.bind(client);
        }
        return value;
    },
});
