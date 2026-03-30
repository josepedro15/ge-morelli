import { z } from 'zod';
import { createClient } from '@supabase/supabase-js';
// import { supabase } from '@/lib/supabase'; // Deprecated for this tool, we need admin access
import { tool } from 'ai';

const analyzeStockParameters = z.object({
    filterType: z.enum(['low_stock', 'excess', 'excess_promo', 'category', 'specific_item', 'general']).describe(`
        Tipo de filtro a aplicar. ESCOLHA COM CUIDADO:
        - "excess": USE para lista de EXCESSO/capital parado (ex: "lista de excesso", "excesso por prioridade", "o que está sobrando?").
        - "excess_promo": USE quando o usuário pedir "produtos para promoção", "itens para liquidação", "o que colocar em promoção". Retorna itens em EXCESSO ou alta cobertura (ideais para promoção).
        - "specific_item": USE SEMPRE que o usuário perguntar sobre um PRODUTO ESPECÍFICO (ex: "cimento", "rolamento 6205").
        - "low_stock": USE para RUPTURA/FALTA/CRÍTICO (ex: "o que está em falta?", "o que repor?"). NUNCA use para excesso ou promoção.
        - "category": Para filtrar por categoria de produto
        - "general": Para consultas gerais sem filtro
    `),
    filterValue: z.string().optional().describe(`
        O termo de busca. OBRIGATÓRIO para specific_item e category.
        Para specific_item: use o nome do produto (ex: "rolamento 6205", "retentor sabó", "correia gates")
        Para category: use o nome da categoria
    `),
});

// Helper to get admin client
function getAdminSupabase() {
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
    const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

    if (supabaseServiceKey) {
        return createClient(supabaseUrl, supabaseServiceKey);
    }
    // Fallback to anon key if service key missing (might fail RLS but better than crash)
    const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
    return createClient(supabaseUrl, supabaseAnonKey);
}

export const tools = {
    analyzeStock: tool({
        description: `Buscar produtos no estoque.
- "excesso", "lista de excesso", "excesso por prioridade", "capital parado" → filterType="excess".
- "produtos para promoção", "itens para liquidação", "o que colocar em promoção" → filterType="excess_promo".
- "falta", "ruptura", "crítico", "o que comprar" → filterType="low_stock".
- Produto específico (nome) → filterType="specific_item" e filterValue="nome do produto".`,
        parameters: analyzeStockParameters,
        execute: async ({ filterType, filterValue }: any) => {
            try {
                console.log(`[analyzeStock] Executing with filterType: ${filterType}, filterValue: ${filterValue}`);

                // Use Admin/Service client to bypass RLS for the AI Assistant
                const supabase = getAdminSupabase();

                let query = supabase
                    .from('dados_estoque')
                    .select('*');

                if (filterType === 'low_stock') {
                    // Ruptura ou Crítico
                    query = query.or('status_ruptura.ilike.%Ruptura%,status_ruptura.ilike.%Crítico%');
                } else if (filterType === 'excess') {
                    // Excesso (capital parado) — lista de excesso por prioridade
                    query = query.ilike('status_ruptura', '%Excesso%');
                } else if (filterType === 'excess_promo') {
                    // Promoção = itens em EXCESSO ou alta cobertura. NUNCA incluir Crítico/Ruptura.
                    query = query
                        .not('status_ruptura', 'ilike', '%Crítico%')
                        .not('status_ruptura', 'ilike', '%Ruptura%')
                        .or('status_ruptura.ilike.%Excesso%,status_ruptura.ilike.%excesso%,dias_de_cobertura.gte.60')
                        .order('dias_de_cobertura', { ascending: false });
                } else if (filterType === 'category' && filterValue) {
                    // 'categoria' column does not exist in dados_estoque, searching in description as fallback
                    query = query.ilike('produto_descricao', `%${filterValue}%`);
                } else if (filterType === 'specific_item' && filterValue) {
                    query = query.ilike('produto_descricao', `%${filterValue}%`);
                }

                // Limit results to avoid token overflow, though "general" checks might be large.
                // 50 seems reasonable for a chat context.
                const { data, error } = await query.limit(50);

                if (error) {
                    console.error("[analyzeStock] Error fetching data:", error);
                    return { error: `Erro ao buscar dados do estoque: ${error.message}` };
                }

                if (!data || data.length === 0) {
                    return { filterType, message: "Nenhum item encontrado com os critérios fornecidos." };
                }

                // Para excess_promo: garantir que nenhum item Crítico/Ruptura vaze (segurança extra)
                let items = data.map(item => ({
                        id: item.id_produto, // SKU
                        produto: item.produto_descricao || `Produto ${item.id_produto}`,
                        quantidade: item.estoque_atual,
                        status: item.status_ruptura,
                        abc: item.classe_abc,
                        preco: item.preco,
                        // Detailed fields for AI context
                        custo: item.custo,
                        margem: item.margem_percentual,
                        lucro_60d: item.lucro_60d,
                        giro: item.giro_mensal,
                        dias_cobertura: item.dias_de_cobertura,
                        media_venda: item.media_diaria_venda,
                        sugestao_compra: item.sugestao_compra_60d,
                        tendencia: item.tendencia,
                        ultimo_venda: item.ultima_venda,
                        valor_estoque: item.valor_estoque_venda
                    }));
                if (filterType === 'excess_promo') {
                    const statusStr = (s: unknown) => (s != null ? String(s) : '');
                    items = items.filter((item: any) => {
                        const s = statusStr(item.status).toLowerCase();
                        return !s.includes('crítico') && !s.includes('ruptura');
                    });
                }
                return {
                    filterType,
                    count: items.length,
                    items
                };
            } catch (err: any) {
                console.error("[analyzeStock] CRITICAL EXCEPTION:", err);
                return { error: `Erro Crítico na ferramenta: ${err.message}` };
            }
        }
    } as any),

    generateMarketingCampaign: tool({
        description: `CRIA UMA CAMPANHA DE MARKETING REAL.
USE QUANDO:
- O usuário pedir "crie um anúncio", "faça uma promoção", "ajude a vender isso".
- Você detectar "Excesso" ou "Sem Giro" e o usuário aceitar a sugestão de campanha.
NÃO USE:
- Se o produto estiver em RUPTURA (não faz sentido anunciar o que não tem).`,
        parameters: z.object({
            productIds: z.array(z.string()).describe('Lista de IDs (SKUs) dos produtos para a campanha.'),
            objective: z.enum(['conversion', 'awareness', 'clearance']).optional().describe('Objetivo da campanha (ex: queima de estoque).')
        }),
        execute: async ({ productIds, objective }: { productIds?: string[], objective?: string }) => {
            try {
                const ids = Array.isArray(productIds) ? productIds : [];
                if (ids.length === 0) {
                    return { error: 'Nenhum produto selecionado. Indique os SKUs dos produtos (ex.: 3417, 4721, 15231) ou peça ao usuário para clicar em "Usar os 3 sugeridos" na mensagem anterior para ir à página de campanhas.' };
                }
                console.log(`[generateMarketingCampaign] Criando campanha para: ${ids.join(', ')}`);
                const { generateCampaign } = await import('@/app/actions/marketing');
                const result = await generateCampaign(ids, { context: objective || 'clearance' });
                return result;
            } catch (err: any) {
                console.error("[generateMarketingCampaign] Error:", err);
                return { error: `Erro ao criar campanha: ${err.message}` };
            }
        }
    } as any),

    getDashboardSummary: tool({
        description: `Retorna um RESUMO EXECUTIVO do estoque com métricas já calculadas do dashboard.
USE QUANDO:
- O usuário pedir "análise geral", "saúde do estoque", "como está meu estoque?", "relatório geral", "visão geral", "resumo do estoque".
- Perguntas amplas que não são sobre um produto específico.
NÃO USE:
- Se o usuário perguntar sobre um produto específico (use analyzeStock com specific_item).
- Se o usuário pedir lista de excesso ou falta (use analyzeStock com excess/low_stock).`,
        parameters: z.object({}),
        execute: async () => {
            try {
                console.log('[getDashboardSummary] Buscando dados do dashboard...');

                const { getStockData } = await import('@/app/actions/inventory');
                const { calculateDashboardMetrics } = await import('@/lib/analytics');

                const { produtos } = await getStockData();
                const metrics = calculateDashboardMetrics(produtos);

                const fmt = (n: number) =>
                    new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(n);
                const pct = (n: number) => `${n.toFixed(1)}%`;

                // Resumo compacto para o modelo analisar
                return {
                    resumo_financeiro: {
                        valor_estoque_custo: fmt(metrics.financial.totalInventoryValue),
                        receita_potencial: fmt(metrics.financial.totalRevenuePotential),
                        lucro_projetado: fmt(metrics.financial.projectedProfit),
                        margem_media: pct(metrics.financial.averageMargin),
                        total_skus: metrics.financial.totalSkuCount,
                        valor_em_transito: fmt(metrics.financial.totalTransitValue),
                    },
                    saude_estoque: {
                        distribuicao_status: metrics.charts.statusDistribution.map(s => ({
                            status: s.name,
                            quantidade: s.value,
                            percentual: pct((s.value / metrics.financial.totalSkuCount) * 100),
                        })),
                        itens_ruptura_critico: metrics.risk.ruptureCount,
                        itens_excesso: metrics.risk.excessCount,
                        share_ruptura: pct(metrics.risk.ruptureShare),
                        share_saudavel: pct(metrics.risk.healthyShare),
                    },
                    curva_abc: {
                        A: { quantidade: metrics.abc.a.count, percentual: pct(metrics.abc.a.percentage), valor_estoque: fmt(metrics.abc.a.value) },
                        B: { quantidade: metrics.abc.b.count, percentual: pct(metrics.abc.b.percentage), valor_estoque: fmt(metrics.abc.b.value) },
                        C: { quantidade: metrics.abc.c.count, percentual: pct(metrics.abc.c.percentage), valor_estoque: fmt(metrics.abc.c.value) },
                    },
                    tendencias: {
                        subindo: { quantidade: metrics.trends.subindo.count, percentual: pct(metrics.trends.subindo.percentage) },
                        estavel: { quantidade: metrics.trends.estavel.count, percentual: pct(metrics.trends.estavel.percentage) },
                        caindo: { quantidade: metrics.trends.caindo.count, percentual: pct(metrics.trends.caindo.percentage) },
                    },
                    alertas: {
                        produtos_mortos: { quantidade: metrics.alerts.mortos.count, valor_parado: fmt(metrics.alerts.mortos.value) },
                        liquidar_urgente: { quantidade: metrics.alerts.liquidar.count, valor_parado: fmt(metrics.alerts.liquidar.value) },
                        ruptura_critico: { quantidade: metrics.risk.ruptureCount },
                    },
                    top_5_rupturas_criticas: metrics.topMovers.rupture.map(i => ({
                        sku: i.id,
                        nome: i.name,
                        perda_diaria_estimada: fmt(i.value),
                        curva: i.classeAbc,
                    })),
                    top_5_excessos: metrics.topMovers.excess.map(i => ({
                        sku: i.id,
                        nome: i.name,
                        capital_parado: fmt(i.value),
                        curva: i.classeAbc,
                    })),
                    acoes_prioritarias: metrics.priorityActions.slice(0, 10).map(a => ({
                        sku: a.id,
                        nome: a.name,
                        prioridade: a.prioridade,
                        curva: a.classeAbc,
                        estoque_atual: a.estoqueAtual,
                        dias_cobertura: a.diasCobertura,
                        tendencia: a.tendencia,
                    })),
                };
            } catch (err: any) {
                console.error('[getDashboardSummary] Error:', err);
                return { error: `Erro ao gerar resumo do dashboard: ${err.message}` };
            }
        }
    } as any),

    calculatePurchaseNeeds: tool({
        description: `CALCULA SUGESTÃO DE COMPRA TÉCNICA.
USE QUANDO:
- O usuário perguntar "quanto comprar?", "fazer pedido", "sugestão de reposição".
- Você detectar "Ruptura" ou "Baixa Cobertura".`,
        parameters: z.object({
            sku: z.string().describe('SKU do produto principal.'),
            currentStock: z.coerce.number().describe('Estoque atual.'),
            monthlySales: z.coerce.number().describe('Venda média mensal (giro).'),
            leadTimeDays: z.coerce.number().default(7).describe('Tempo de entrega do fornecedor em dias.'),
            safetyStockDays: z.coerce.number().default(15).describe('Dias de margem de segurança desejada.')
        }),
        execute: async (raw: { sku: string; currentStock: number; monthlySales: number; leadTimeDays: number; safetyStockDays: number }) => {
            const sku = String(raw.sku ?? '').trim();
            const currentStock = Number(raw.currentStock);
            const monthlySales = Number(raw.monthlySales);
            const leadTimeDays = Number.isFinite(Number(raw.leadTimeDays)) ? Number(raw.leadTimeDays) : 7;
            const safetyStockDays = Number.isFinite(Number(raw.safetyStockDays)) ? Number(raw.safetyStockDays) : 15;

            if (!sku) {
                return { error: 'SKU inválido ou ausente. Informe o código do produto.' };
            }
            if (!Number.isFinite(currentStock) || currentStock < 0 || !Number.isFinite(monthlySales) || monthlySales < 0) {
                return {
                    error: `Estoque ou giro mensal inválidos. Use números (ex.: estoque atual e quantidade vendida por mês). Recebido: estoque=${String(raw.currentStock)}, giro mensal=${String(raw.monthlySales)}.`
                };
            }
            if (!Number.isFinite(leadTimeDays) || leadTimeDays < 0 || !Number.isFinite(safetyStockDays) || safetyStockDays < 0) {
                return { error: 'Prazo de entrega ou dias de segurança inválidos.' };
            }

            const dailySales = monthlySales / 30;
            const consumptionDuringLeadTime = dailySales * leadTimeDays;
            const safetyStockQty = dailySales * safetyStockDays;
            const orderPoint = consumptionDuringLeadTime + safetyStockQty;
            const suggestQty = Math.max(0, orderPoint - currentStock);

            const fmt = (n: number, d: number) => (Number.isFinite(n) ? n.toFixed(d) : '0');

            return {
                sku,
                status: currentStock < orderPoint ? 'REPOR' : 'CONFORTÁVEL',
                calculation: {
                    dailySales: fmt(dailySales, 2),
                    leadTimeConsumption: fmt(consumptionDuringLeadTime, 1),
                    safetyStock: fmt(safetyStockQty, 1),
                    orderPoint: fmt(orderPoint, 1)
                },
                suggestedPurchaseQuantity: Math.ceil(Number.isFinite(suggestQty) ? suggestQty : 0),
                urgency: currentStock === 0 ? 'CRÍTICA' : (currentStock < consumptionDuringLeadTime ? 'ALTA' : 'NORMAL')
            };
        }
    } as any)
};
