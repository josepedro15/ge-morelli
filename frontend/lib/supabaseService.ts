import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseAnon } from "@/lib/supabase";

let serviceClient: SupabaseClient | null = null;

/**
 * Cliente Supabase para server actions: usa service role se disponível (ignora RLS e evita falhas de leitura).
 * Sem service role, cai no client anon (mesmo comportamento anterior).
 */
export function getSupabaseForServer(): SupabaseClient {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (url && serviceKey) {
        if (!serviceClient) {
            serviceClient = createClient(url, serviceKey, {
                auth: { persistSession: false, autoRefreshToken: false },
            });
        }
        return serviceClient;
    }
    return getSupabaseAnon();
}
