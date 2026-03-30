'use server';

import { supabase } from "@/lib/supabase";
import { enforceRateLimit } from "@/lib/rateLimit";
import { logger } from "@/lib/logger";
import { PRIMARY_GEMINI_MODEL_ID } from "@/lib/gemini";

// Interface para dados do estoque do banco
interface EstoqueRow {
    id_produto: string;
    produto_descricao: string;
    estoque_atual: number | string;
    preco: number | string;
    dias_de_cobertura: number | string;
    media_diaria_venda?: number | string;
    custo?: number | string;
    margem_percentual?: number | string;
    classe_abc?: string;
    status_ruptura?: string;
    unidade_medida?: string;
    fornecedor?: string;
    categoria?: string;
}

export interface ProductCandidate {
    id: string;
    name: string;
    stock: number;
    price: number;
    coverage: number;
}

export async function getExcessStockProducts(): Promise<ProductCandidate[]> {
    try {
        const { data, error } = await supabase
            .from('dados_estoque')
            .select('*')
            // Order by highest coverage (Excess stock optimization)
            // Note: DB column is 'dias_de_cobertura' based on user screenshots
            .order('dias_de_cobertura', { ascending: false })
            .limit(50); // Fetch top 50 candidates

        if (error) throw error;
        if (!data) return [];

        return (data as EstoqueRow[]).map((item) => ({
            id: item.id_produto, // matches DB 'id_produto'
            name: item.produto_descricao, // matches DB 'produto_descricao'
            stock: Number(item.estoque_atual || 0),
            price: Number(item.preco || 0), // matches DB 'preco'
            coverage: Number(item.dias_de_cobertura || 0) // matches DB 'dias_de_cobertura'
        }));

    } catch (e) {
        logger.error("Error fetching excess stock:", e);
        return [];
    }
}

import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";

// Bucket name for campaign images
const STORAGE_BUCKET = 'campaign-images';

// Upload base64 image to Supabase Storage
async function uploadBase64ToStorage(
    base64Data: string,
    fileName: string
): Promise<string | null> {
    try {
        // Remove data URL prefix if present
        let base64Content = base64Data;
        if (base64Data.includes(',')) {
            base64Content = base64Data.split(',')[1];
        }

        // Convert base64 to Uint8Array
        const binaryString = atob(base64Content);
        const bytes = new Uint8Array(binaryString.length);
        for (let i = 0; i < binaryString.length; i++) {
            bytes[i] = binaryString.charCodeAt(i);
        }

        // Upload to Supabase Storage
        const { data, error } = await supabase.storage
            .from(STORAGE_BUCKET)
            .upload(fileName, bytes, {
                contentType: 'image/png',
                upsert: true
            });

        if (error) {
            console.error("❌ Erro upload Storage:", error);
            return null;
        }

        // Get public URL
        const { data: urlData } = supabase.storage
            .from(STORAGE_BUCKET)
            .getPublicUrl(fileName);

        console.log("✅ Imagem uploaded:", urlData.publicUrl);
        return urlData.publicUrl;
    } catch (e) {
        console.error("❌ Erro ao processar imagem:", e);
        return null;
    }
}

// ... keep interfaces ...

interface GenerateCampaignOptions {
    action?: string;
    context?: string;
}

export async function generateCampaign(productIds: string[], options?: GenerateCampaignOptions) {
    const action = options?.action || 'generate_campaign';
    const context = options?.context || 'Gerar campanha focada em conversão imediata (Excess Stock).';

    logger.info("Starting Campaign Generation for IDs:", productIds, { action, context });

    try {
        const cookieStore = await cookies();

        const supabaseAuth = createServerClient(
            process.env.NEXT_PUBLIC_SUPABASE_URL!,
            process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
            {
                cookies: {
                    getAll() {
                        return cookieStore.getAll()
                    },
                    setAll(cookiesToSet) {
                        try {
                            cookiesToSet.forEach(({ name, value, options }) =>
                                cookieStore.set(name, value, options)
                            )
                        } catch {
                            // Ignored
                        }
                    },
                },
            }
        );

        const { data: { user } } = await supabaseAuth.auth.getUser();
        const userId = user?.id || 'anonymous';
        logger.debug("User ID (Server Auth):", userId);

        try {
            enforceRateLimit('marketing', userId);
        } catch (rateLimitError: any) {
            return {
                success: false,
                error: rateLimitError.message
            };
        }

        const cart = await getMarketingProductsByIds(productIds);
        if (!cart.length) {
            logger.warn("No products found for provided IDs");
            return {
                success: false,
                error: "Produtos não encontrados."
            };
        }

        logger.info(`Found ${cart.length} products. Calling Gemini...`);

        const gemini = await generateCampaignWithGemini(cart, `[action: ${action}] ${context}`);
        if (!gemini.success || !gemini.data) {
            return {
                success: false,
                error: gemini.error || "Falha ao gerar campanha com o modelo de IA."
            };
        }

        const data = gemini.data;
        if (data.channels && Object.keys(data.channels).length > 0) {
            logger.debug("Campaign channels:", Object.keys(data.channels));
            return data;
        }
        return {
            success: true,
            campaign: data
        };
    } catch (e) {
        logger.error("Campaign Generation Critical Error:", e);
        return {
            success: false,
            error: e instanceof Error ? e.message : "Falha ao gerar campanha."
        };
    }
}

// Interface para campanha salva
export interface SavedCampaign {
    id: string;
    user_id: string;
    created_at: string;
    produtos: any[];
    instagram_copy: string | null;
    instagram_image_prompt: string | null;
    instagram_image_url?: string | null;
    whatsapp_script: string | null;
    whatsapp_trigger: string | null;
    physical_headline: string | null;
    physical_subheadline: string | null;
    physical_offer: string | null;
    physical_image_url?: string | null;
    status: string;
    analise_dados?: {
        sugestao?: string;
        [key: string]: any;
    };
}

// Salvar campanha no banco (recebe URLs de imagens já upadas do cliente)
export async function saveCampaign(
    userId: string,
    campaign: any,
    products: any[],
    _unused1?: string, // mantido para compatibilidade
    _unused2?: string, // mantido para compatibilidade
    instagramImageUrl?: string,
    physicalImageUrl?: string
): Promise<{ success: boolean; id?: string; error?: string }> {
    logger.debug("saveCampaign called:", { userId, productsCount: products?.length, hasInstagramImg: !!instagramImageUrl, hasPhysicalImg: !!physicalImageUrl });

    if (!userId) {
        logger.error("userId não fornecido");
        return { success: false, error: "userId não fornecido" };
    }

    if (!products || products.length === 0) {
        logger.error("Nenhum produto fornecido");
        return { success: false, error: "Nenhum produto fornecido" };
    }

    try {
        // Preparar dados para inserção
        const insertData: any = {
            user_id: userId,
            produtos: products.slice(0, 10).map((p: any) => ({
                id: String(p.id || p.codigo_produto || '').substring(0, 50),
                nome: String(p.nome || p.nome_produto || '').substring(0, 200),
                preco: Number(p.preco) || 0,
                estoque: Number(p.estoque || p.estoque_atual) || 0
            })),
            instagram_copy: (campaign?.channels?.instagram?.copy || '').substring(0, 5000) || null,
            instagram_image_prompt: (campaign?.channels?.instagram?.imagePrompt || '').substring(0, 1000) || null,
            whatsapp_script: (campaign?.channels?.whatsapp?.script || '').substring(0, 5000) || null,
            whatsapp_trigger: (campaign?.channels?.whatsapp?.trigger || '').substring(0, 200) || null,
            physical_headline: (campaign?.channels?.physical?.headline || '').substring(0, 200) || null,
            physical_subheadline: (campaign?.channels?.physical?.subheadline || '').substring(0, 500) || null,
            physical_offer: (campaign?.channels?.physical?.offer || '').substring(0, 500) || null,
            status: 'active'
        };

        // Adicionar URLs de imagens se existirem
        if (instagramImageUrl) {
            insertData.instagram_image_url = instagramImageUrl;
        }
        if (physicalImageUrl) {
            insertData.physical_image_url = physicalImageUrl;
        }

        logger.debug("Salvando campanha...");

        const { data, error } = await supabase
            .from('campanhas_marketing')
            .insert(insertData)
            .select('id')
            .single();

        if (error) {
            logger.error("Erro Supabase ao salvar campanha:", error);
            return { success: false, error: error.message };
        }

        logger.info("Campanha salva com ID:", data?.id);
        return { success: true, id: data?.id };
    } catch (e: any) {
        logger.error("Erro ao salvar campanha:", e);
        return { success: false, error: e.message };
    }
}

// Buscar histórico de campanhas
export async function getCampaignHistory(
    userId: string,
    limit: number = 20
): Promise<SavedCampaign[]> {
    try {
        const { data, error } = await supabase
            .from('campanhas_marketing')
            .select('*')
            .eq('user_id', userId)
            .eq('status', 'active')
            .order('created_at', { ascending: false })
            .limit(limit);

        if (error) {
            logger.error("Erro ao buscar campanhas:", error);
            return [];
        }

        return data || [];
    } catch (e) {
        logger.error("Erro ao buscar campanhas:", e);
        return [];
    }
}

// Buscar todas as campanhas (para quando não tem user_id)
export async function getAllCampaigns(limit: number = 50): Promise<SavedCampaign[]> {
    logger.debug("getAllCampaigns called, limit:", limit);
    try {
        const { data, error } = await supabase
            .from('campanhas_marketing')
            .select('*')
            .eq('status', 'active')
            .order('created_at', { ascending: false })
            .limit(limit);

        if (error) {
            logger.error("Erro ao buscar campanhas:", error);
            return [];
        }

        logger.debug("Campanhas encontradas:", data?.length || 0);
        return data || [];
    } catch (e) {
        logger.error("Erro ao buscar campanhas:", e);
        return [];
    }
}

// Deletar (arquivar) campanha
export async function deleteCampaign(campaignId: string): Promise<boolean> {
    try {
        const { error } = await supabase
            .from('campanhas_marketing')
            .update({ status: 'archived' })
            .eq('id', campaignId);

        if (error) {
            logger.error("Erro ao arquivar campanha:", error);
            return false;
        }

        return true;
    } catch (e) {
        logger.error("Erro ao arquivar campanha:", e);
        return false;
    }
}

// --- Tipos e funções para página Nova Campanha (marketing/new) ---
export interface CampaignStrategy {
    report: {
        title: string;
        hook: string;
        target_audience: string;
        coherence_analysis: string;
        mix_feedback: string;
    };
    pricing_strategy: {
        product_name: string;
        cost: number;
        original_price?: number;
        suggested_price: number;
        discount_percent: number;
        margin_percent: number;
        tactic: string;
    }[];
    dissemination_strategy?: {
        channels: string[];
        tactics: string[];
        budget_allocation?: { total_suggestion: number; allocations: { channel: string; percentage: number; rationale: string }[] };
        timeline: { day: string; title: string; description: string }[];
        estimated_reach?: string;
    };
    channels: {
        whatsapp: { script: string; trigger: string; script_options?: string[] };
        instagram: { copy: string; copy_options?: string[]; image_prompt: string; image_options?: { title: string; prompt: string }[] };
        physical: { headline: string; subheadline: string; offer: string; layout?: string; image_prompt: string; image_options?: { title: string; prompt: string }[] };
    };
}

export interface ProductCandidateMarketing {
    id: string;
    name: string;
    stock: number;
    price: number;
    cost?: number;
    coverage: number;
    abc: string;
    category?: string;
    status?: string;
    supplier?: string;
}

/** Aceita classe_abc como A/a, B/b, C/c (evita lista vazia com chip ativo e contagem > 0). */
function expandAbcCurveValues(curves: string[]): string[] {
    const out = new Set<string>();
    for (const c of curves) {
        const u = String(c).toUpperCase().trim();
        if (u === 'A' || u === 'B' || u === 'C') {
            out.add(u);
            out.add(u.toLowerCase());
        }
    }
    return Array.from(out);
}

function normalizeClasseAbc(value: unknown): string {
    const s = String(value ?? 'C').trim();
    if (!s) return 'C';
    const u = s.toUpperCase();
    if (u === 'A' || u === 'B' || u === 'C') return u;
    return 'C';
}

function mapRowToProductCandidateMarketing(item: Record<string, unknown>): ProductCandidateMarketing {
    return {
        id: item.id_produto as string,
        name: item.produto_descricao as string,
        stock: Number(item.estoque_atual || 0),
        price: Number(item.preco || 0),
        cost: Number(item.custo || 0),
        coverage: Number(item.dias_de_cobertura || 0),
        abc: normalizeClasseAbc(item.classe_abc),
        category: (item.categoria as string) || 'Geral',
        status: item.status_ruptura as string,
        supplier: item.fornecedor as string
    };
}

export type GetMarketingProductsResult =
    | { ok: true; products: ProductCandidateMarketing[] }
    | { ok: false; error: string };

export async function getMarketingProducts(filters: { search?: string; curves?: string[]; categories?: string[]; minStock?: number; limit?: number; offset?: number; statuses?: string[]; trends?: string[] } = {}): Promise<GetMarketingProductsResult> {
    const { createServerClient } = await import("@supabase/ssr");
    const { cookies } = await import("next/headers");
    const cookieStore = await cookies();
    const supabase = createServerClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
        {
            cookies: {
                getAll: () => cookieStore.getAll(),
                setAll: (c: { name: string; value: string; options?: object }[]) => {
                    try { c.forEach(({ name, value, options }) => cookieStore.set(name, value, options)); } catch { }
                }
            }
        }
    );
    let query = supabase.from('dados_estoque').select('*');
    if (filters.search) query = query.ilike('produto_descricao', `%${filters.search}%`);
    if (filters.curves?.length) {
        const expanded = expandAbcCurveValues(filters.curves);
        if (expanded.length) query = query.in('classe_abc', expanded);
    }
    if (filters.categories?.length) query = query.in('categoria', filters.categories);
    if (filters.minStock !== undefined) query = query.gte('estoque_atual', filters.minStock);
    if (filters.statuses?.length) query = query.in('status_ruptura', filters.statuses);
    if (filters.trends?.length) query = query.in('tendencia', filters.trends);
    const limit = filters.limit ?? 50;
    const offset = filters.offset ?? 0;
    query = query.order('id_produto', { ascending: true }).range(offset, offset + limit - 1);
    const { data, error } = await query;
    if (error) {
        logger.error("getMarketingProducts:", error);
        return { ok: false, error: error.message || 'Erro ao consultar produtos no banco.' };
    }
    return {
        ok: true,
        products: (data || []).map((item: Record<string, unknown>) => mapRowToProductCandidateMarketing(item))
    };
}

/** Busca produtos por IDs (ex.: vindos do chat para criar campanha). */
export async function getMarketingProductsByIds(ids: string[]): Promise<ProductCandidateMarketing[]> {
    if (!ids?.length) return [];
    const { createServerClient } = await import("@supabase/ssr");
    const { cookies } = await import("next/headers");
    const cookieStore = await cookies();
    const supabase = createServerClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
        {
            cookies: {
                getAll: () => cookieStore.getAll(),
                setAll: (c: { name: string; value: string; options?: object }[]) => {
                    try { c.forEach(({ name, value, options }) => cookieStore.set(name, value, options)); } catch { }
                }
            }
        }
    );
    const { data, error } = await supabase
        .from('dados_estoque')
        .select('*')
        .in('id_produto', ids);
    if (error) {
        logger.error("getMarketingProductsByIds:", error);
        return [];
    }
    return (data || []).map((item: Record<string, unknown>) => mapRowToProductCandidateMarketing(item));
}

export async function getCategories(): Promise<string[]> {
    const { createServerClient } = await import("@supabase/ssr");
    const { cookies } = await import("next/headers");
    const cookieStore = await cookies();
    const supabase = createServerClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
        {
            cookies: {
                getAll: () => cookieStore.getAll(),
                setAll: (c: { name: string; value: string; options?: object }[]) => {
                    try { c.forEach(({ name, value, options }) => cookieStore.set(name, value, options)); } catch { }
                }
            }
        }
    );
    const { data } = await supabase.from('dados_estoque').select('categoria').not('categoria', 'is', null);
    const set = new Set((data || []).map((r: { categoria: string }) => r.categoria).filter(Boolean));
    return Array.from(set).sort();
}

export async function getBestCampaignCandidates(strategy: 'clearance' | 'attraction'): Promise<ProductCandidateMarketing[]> {
    const { createServerClient } = await import("@supabase/ssr");
    const { cookies } = await import("next/headers");
    const cookieStore = await cookies();
    const supabase = createServerClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
        {
            cookies: {
                getAll: () => cookieStore.getAll(),
                setAll: (c: { name: string; value: string; options?: object }[]) => {
                    try { c.forEach(({ name, value, options }) => cookieStore.set(name, value, options)); } catch { }
                }
            }
        }
    );
    let query = supabase.from('dados_estoque').select('*');
    if (strategy === 'clearance') {
        query = query.in('classe_abc', expandAbcCurveValues(['C'])).order('estoque_atual', { ascending: false }).limit(5);
    } else {
        query = query.in('classe_abc', expandAbcCurveValues(['A'])).gte('estoque_atual', 20).order('estoque_atual', { ascending: false }).limit(3);
    }
    const { data, error } = await query;
    if (error) { logger.error("getBestCampaignCandidates:", error); return []; }
    return (data || []).map((item: Record<string, unknown>) => mapRowToProductCandidateMarketing(item));
}

export async function getFilterCounts(): Promise<Record<string, number>> {
    const { createServerClient } = await import("@supabase/ssr");
    const { cookies } = await import("next/headers");
    const cookieStore = await cookies();
    const supabase = createServerClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
        {
            cookies: {
                getAll: () => cookieStore.getAll(),
                setAll: (c: { name: string; value: string; options?: object }[]) => {
                    try { c.forEach(({ name, value, options }) => cookieStore.set(name, value, options)); } catch { }
                }
            }
        }
    );
    const baseCount = () => supabase.from('dados_estoque').select('*', { count: 'exact', head: true });
    const [rAll, rA, rB, rC, rEx, rSau, rAte, rCri, rCai, rSub, rEst] = await Promise.all([
        baseCount(),
        baseCount().in('classe_abc', expandAbcCurveValues(['A'])),
        baseCount().in('classe_abc', expandAbcCurveValues(['B'])),
        baseCount().in('classe_abc', expandAbcCurveValues(['C'])),
        baseCount().eq('status_ruptura', '⚪ Excesso'),
        baseCount().eq('status_ruptura', '🟢 Saudável'),
        baseCount().eq('status_ruptura', '🟡 Atenção'),
        baseCount().eq('status_ruptura', '🟠 Crítico'),
        baseCount().eq('tendencia', '📉 Caindo'),
        baseCount().in('tendencia', ['📈 Subindo', '📈 Novo']),
        baseCount().eq('tendencia', '➡️ Estável')
    ]);
    const getCount = (r: { count?: number | null }) => r?.count ?? 0;
    return {
        ALL: getCount(rAll as { count?: number | null }),
        A: getCount(rA as { count?: number | null }), B: getCount(rB as { count?: number | null }), C: getCount(rC as { count?: number | null }),
        EXCESSO: getCount(rEx as { count?: number | null }), SAUDAVEL: getCount(rSau as { count?: number | null }), ATENCAO: getCount(rAte as { count?: number | null }), CRITICO: getCount(rCri as { count?: number | null }),
        CAINDO: getCount(rCai as { count?: number | null }), SUBINDO: getCount(rSub as { count?: number | null }), ESTAVEL: getCount(rEst as { count?: number | null })
    };
}

export async function getCurrentUserId(): Promise<string | null> {
    const { createServerClient } = await import("@supabase/ssr");
    const { cookies } = await import("next/headers");
    const cookieStore = await cookies();
    const supabase = createServerClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
        {
            cookies: {
                getAll: () => cookieStore.getAll(),
                setAll: (c: { name: string; value: string; options?: object }[]) => {
                    try { c.forEach(({ name, value, options }) => cookieStore.set(name, value, options)); } catch { }
                }
            }
        }
    );
    const { data: { user } } = await supabase.auth.getUser();
    return user?.id ?? null;
}

export async function saveCampaignForCurrentUser(campaign: CampaignStrategy, products: { id: string; name: string; price?: number; stock?: number }[], instagramImageUrl?: string, physicalImageUrl?: string): Promise<{ success: boolean; id?: string; error?: string }> {
    const userId = await getCurrentUserId();
    if (!userId) return { success: false, error: "Usuário não autenticado." };
    return saveCampaign(userId, campaign, products, undefined, undefined, instagramImageUrl, physicalImageUrl);
}

const DEFAULT_VERBA_FALLBACK = 3000;

const num = (v: unknown, fallback = 0): number => {
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
};

/** Garante números finitos e verba de divulgação exibível no BudgetOptimizer (evita NaN). Não exportar: em 'use server' só ações async podem ser exportadas. */
function sanitizeCampaignStrategy(data: CampaignStrategy): CampaignStrategy {
    const out: CampaignStrategy = { ...data, report: { ...data.report } };
    if (Array.isArray(data.pricing_strategy)) {
        out.pricing_strategy = data.pricing_strategy.map((row) => {
            const cost = num(row.cost, 0);
            const orig = row.original_price != null ? num(row.original_price, NaN) : NaN;
            const suggested = Math.max(0, num(row.suggested_price, 0));
            return {
                ...row,
                cost,
                original_price: Number.isFinite(orig) ? orig : undefined,
                suggested_price: suggested,
                discount_percent: num(row.discount_percent, 0),
                margin_percent: num(row.margin_percent, 0),
            };
        });
    }
    if (data.dissemination_strategy) {
        const ds = { ...data.dissemination_strategy };
        const ba = ds.budget_allocation;
        const totalRaw = num(ba?.total_suggestion, NaN);
        const total_suggestion = Number.isFinite(totalRaw) && totalRaw >= 0 ? totalRaw : DEFAULT_VERBA_FALLBACK;
        const allocations = (ba?.allocations ?? []).map((a) => ({
            channel: String(a.channel ?? ""),
            percentage: Math.min(100, Math.max(0, num(a.percentage, 0))),
            rationale: String(a.rationale ?? ""),
        }));
        ds.budget_allocation = { total_suggestion, allocations };
        out.dissemination_strategy = ds;
    }
    return out;
}

export async function generateCampaignWithGemini(products: ProductCandidateMarketing[], context: string): Promise<{ success: boolean; data?: CampaignStrategy; error?: string }> {
    const { GoogleGenerativeAI } = await import("@google/generative-ai");
    const { getUpcomingSeasonality } = await import("@/lib/seasonality");
    const key = process.env.GEMINI_API_KEY || process.env.GOOGLE_GENERATIVE_AI_API_KEY;
    if (!key) {
        return { success: false, error: "Chave de API Google não configurada (GEMINI_API_KEY ou GOOGLE_GENERATIVE_AI_API_KEY)." };
    }
    try {
        const userId = await getCurrentUserId();
        try {
            enforceRateLimit('marketing', userId ?? 'anonymous');
        } catch {
            return { success: false, error: 'Muitas gerações em pouco tempo. Aguarde um minuto e tente novamente.' };
        }
        const genAI = new GoogleGenerativeAI(key);
        const model = genAI.getGenerativeModel({ model: PRIMARY_GEMINI_MODEL_ID });
        const events = getUpcomingSeasonality();
        let seasonalityText = "";
        if (events.length > 0) {
            const next = events[0];
            seasonalityText = `SEASONALITY: ${next.name} em ${next.daysUntil} dias. ${next.description}`;
        }
        const productList = products.map(p => `- ${p.name} (Curva ${p.abc}) | R$${p.price} | Estoque: ${p.stock}`).join('\n');
        const prompt = `You are a Senior Retail Marketing Strategist. CONTEXT: "${context}" ${seasonalityText} PRODUCTS: ${productList}
Return ONLY valid JSON (no markdown). All monetary values must be numbers in Brazilian Reais (BRL) with 2 decimal places where applicable.
Rules:
- pricing_strategy: each row must have numeric cost, original_price, suggested_price (>= 0), discount_percent, margin_percent (margin may be negative for loss leaders). suggested_price is in BRL (e.g. 0.48 not 0.48 cents ambiguity).
- dissemination_strategy.budget_allocation.total_suggestion: REQUIRED positive number (total campaign budget in BRL, e.g. 1500 to 8000 for a small retail campaign). Never omit or use null.
- budget_allocation.allocations: each percentage 0-100; channels should sum to about 100%.
Structure: report: { title, hook, target_audience, coherence_analysis, mix_feedback }, pricing_strategy: [ { product_name, cost, original_price, suggested_price, discount_percent, margin_percent, tactic } ], dissemination_strategy: { channels[], tactics[], budget_allocation: { total_suggestion, allocations: [ { channel, percentage, rationale } ] }, timeline: [ { day, title, description } ], estimated_reach }, channels: { whatsapp: { script, script_options[], trigger }, instagram: { copy, copy_options[], image_prompt, image_options: [ { title, prompt } ] }, physical: { headline, subheadline, offer, layout, image_prompt, image_options: [ { title, prompt } ] } } }`;
        const result = await model.generateContent({ contents: [{ role: 'user', parts: [{ text: prompt }] }] });
        let text = result.response.text().replace(/```json\s*/g, '').replace(/```\s*/g, '').trim();
        const data = sanitizeCampaignStrategy(JSON.parse(text) as CampaignStrategy);
        return { success: true, data };
    } catch (e) {
        logger.error("generateCampaignWithGemini:", e);
        return { success: false, error: e instanceof Error ? e.message : "Erro ao gerar campanha." };
    }
}
