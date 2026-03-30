"use server";

import { createClient } from "@/utils/supabase/server";
import { enforceRateLimit } from "@/lib/rateLimit";
import { logger } from "@/lib/logger";

// Tipo para mensagens do histórico
interface ConversationMessage {
    role: 'user' | 'assistant';
    content: string;
}

type PurchaseNeedsCalculation = {
    dailySales: string;
    leadTimeConsumption: string;
    safetyStock: string;
    orderPoint: string;
};

function isPurchaseNeedsToolOutput(o: unknown): o is {
    sku: string;
    calculation: PurchaseNeedsCalculation;
    suggestedPurchaseQuantity?: number;
    status?: string;
    urgency?: string;
    error?: string;
} {
    if (!o || typeof o !== 'object') return false;
    const x = o as Record<string, unknown>;
    if (Array.isArray(x.items)) return false;
    if (typeof x.sku !== 'string') return false;
    const calc = x.calculation;
    if (!calc || typeof calc !== 'object') return false;
    const c = calc as Record<string, unknown>;
    return (
        typeof c.dailySales === 'string' &&
        typeof c.leadTimeConsumption === 'string' &&
        typeof c.safetyStock === 'string' &&
        typeof c.orderPoint === 'string'
    );
}

function formatPurchaseNeedsForUser(o: {
    sku: string;
    calculation: PurchaseNeedsCalculation;
    suggestedPurchaseQuantity?: number;
    status?: string;
    urgency?: string;
    error?: string;
}): string {
    if (typeof o.error === 'string' && o.error.length > 0) {
        return `Não foi possível calcular a reposição: ${o.error}`;
    }
    const c = o.calculation;
    const qtd = o.suggestedPurchaseQuantity ?? 0;
    return [
        `### Sugestão de compra — SKU **${o.sku}**`,
        '',
        `- **Situação:** ${o.status ?? '-'}`,
        `- **Urgência:** ${o.urgency ?? '-'}`,
        `- **Ponto de pedido (PP):** ${c.orderPoint} un`,
        `- **Consumo no prazo de entrega:** ${c.leadTimeConsumption} un`,
        `- **Estoque de segurança (quantidade):** ${c.safetyStock} un`,
        `- **Venda média diária:** ${c.dailySales} un/dia`,
        '',
        `**Quantidade sugerida de compra:** **${qtd}** un`,
    ].join('\n');
}

// Versão COM memória - recebe histórico de conversa
export async function sendMessage(
    message: string,
    conversationHistory: ConversationMessage[] = [],
    product_data?: any
) {
    try {
        const supabase = await createClient();
        const { data: { user } } = await supabase.auth.getUser();
        const userId = user?.id || "anonymous";

        // Apply rate limiting
        try {
            enforceRateLimit('chat', userId);
        } catch (rateLimitError: any) {
            return `Erro: ${rateLimitError.message}`;
        }

        const { generateText } = await import('ai');
        const { getGeminiModel, fallbackModels } = await import('@/lib/gemini');
        const { tools } = await import('@/app/api/chat/tools');

        const { systemPrompt } = await import('@/app/actions/systemPrompt');

        const msg = message.trim().toLowerCase();

        // Confirmação "usar os 3 primeiros": extrair link da última resposta do assistente e devolver o link de campanha
        const intentConfirmarTres = /pode\s+ser\s+os\s+3|usar\s+os\s+3\s+sugeridos|sim,?\s+os\s+3|os\s+3\s+primeiros|quero\s+os\s+3\s+primeiros|pode\s+ser\s+os\s+três|os\s+três\s+primeiros/i.test(msg);
        if (intentConfirmarTres && conversationHistory.length > 0) {
            const lastAssistant = [...conversationHistory].reverse().find(m => m.role === 'assistant');
            const content = lastAssistant?.content || '';
            const match = content.match(/\/marketing\/new\?productIds=([^)\s"'\]]+)/);
            if (match && match[1]) {
                const productIdsParam = decodeURIComponent(match[1].replace(/&.*$/, ''));
                const campaignUrl = `/marketing/new?productIds=${encodeURIComponent(productIdsParam)}`;
                return `Beleza! **[Clique aqui para abrir a campanha com os 3 produtos](${campaignUrl})** — você será redirecionado à página de campanhas e a produção já começará com eles.`;
            }
        }

        // Intenção: Análise geral / saúde do estoque → usa getDashboardSummary (dados já calculados)
        const intentDashboard = /an[aá]lise\s+(da\s+)?sa[uú]de|sa[uú]de\s+do\s+(meu\s+)?estoque|como\s+est[aá]\s+(meu\s+)?estoque|relat[oó]rio\s+geral|vis[aã]o\s+geral|an[aá]lise\s+geral|resumo\s+do\s+estoque|an[aá]lise\s+do\s+estoque|diagnos?tico\s+do\s+estoque|raio[\s-]?x/i.test(msg);

        if (intentDashboard) {
            try {
                console.log('[Chat Action] Intent dashboard detectado, chamando getDashboardSummary...');
                const dashboardResult = await (tools as any).getDashboardSummary.execute({});

                if (dashboardResult?.error) {
                    return `Erro ao gerar resumo: ${dashboardResult.error}`;
                }

                // Passa os dados do dashboard para o modelo gerar uma análise executiva
                const dashboardContext = JSON.stringify(dashboardResult, null, 2);
                const analysisPrompt = `O usuário pediu uma análise da saúde do estoque. Aqui estão os dados do dashboard já calculados:

${dashboardContext}

Com base nesses dados, gere uma análise executiva em 3 blocos:
(1) **Onde estou perdendo dinheiro** — use dados de rupturas, share de ruptura, perda diária dos top 5.
(2) **Onde tenho capital parado** — use dados de excesso, produtos mortos, capital parado dos top 5.
(3) **2-3 ações que devo priorizar agora** — baseado nas ações prioritárias e tendências.
Seja direto, use negrito para números e emojis para destaque visual. Use os números reais dos dados.`;

                // Envia para o modelo SEM tools (só análise de texto)
                const { generateText } = await import('ai');
                const { getGeminiModel, fallbackModels } = await import('@/lib/gemini');
                const { systemPrompt } = await import('@/app/actions/systemPrompt');

                for (const modelName of fallbackModels) {
                    try {
                        const result = await generateText({
                            model: getGeminiModel(modelName) as any,
                            system: systemPrompt,
                            messages: [{ role: 'user' as const, content: analysisPrompt }],
                            maxSteps: 1,
                        } as any);

                        if (result?.text?.trim()) {
                            return result.text.trim();
                        }
                    } catch (e: any) {
                        console.warn(`[Chat Action] Dashboard analysis model ${modelName} failed:`, e.message);
                    }
                }

                // Fallback: se o modelo falhar, retorna dados formatados diretamente
                const r = dashboardResult;
                return `## 📊 Raio-X do Estoque\n\n**Financeiro:**\n- Valor em estoque: ${r.resumo_financeiro.valor_estoque_custo}\n- Receita potencial: ${r.resumo_financeiro.receita_potencial}\n- Lucro projetado: ${r.resumo_financeiro.lucro_projetado}\n- Margem média: ${r.resumo_financeiro.margem_media}\n- Total SKUs: ${r.resumo_financeiro.total_skus}\n\n**Saúde:**\n- Ruptura/Crítico: ${r.saude_estoque.itens_ruptura_critico} itens (${r.saude_estoque.share_ruptura})\n- Excesso: ${r.saude_estoque.itens_excesso} itens\n- Saudável: ${r.saude_estoque.share_saudavel}\n\n**Curva ABC:**\n- A: ${r.curva_abc.A.quantidade} itens (${r.curva_abc.A.valor_estoque})\n- B: ${r.curva_abc.B.quantidade} itens (${r.curva_abc.B.valor_estoque})\n- C: ${r.curva_abc.C.quantidade} itens (${r.curva_abc.C.valor_estoque})`;
            } catch (e: any) {
                logger.error("Chat dashboard intent error:", e);
            }
        }

        // Intenção clara: servidor escolhe o filtro e chama a ferramenta direto (sem depender do modelo)
        const intentPromo = /indique|indica|me d[eê]|quero\s+(ver\s+)?(os\s+)?(3\s+)?(produtos?|itens?)|(3\s+)?produtos?\s+para\s+(fazer\s+)?(uma\s+)?promoção|produtos?\s+para\s+promoção|itens?\s+para\s+liquidação|liquidação|colocar\s+em\s+promo/i.test(msg);
        const intentFalta = /o\s+que\s+est[aá]\s+em\s+falta|o\s+que\s+(preciso\s+)?repor|o\s+que\s+comprar|itens?\s+em\s+falta|estoque\s+em\s+falta|o\s+que\s+falta|reporem|em\s+ruptura/i.test(msg);

        if (intentPromo || intentFalta) {
            const filterType = intentPromo ? 'excess_promo' : 'low_stock';
            try {
                const toolResult = await (tools as any).analyzeStock.execute({ filterType });
                if (toolResult?.error) {
                    return `Erro ao consultar estoque: ${toolResult.error}`;
                }
                if (!toolResult?.items?.length) {
                    if (intentPromo) {
                        return 'Nenhum item em **excesso** de estoque encontrado no momento para promoção. Os itens disponíveis estão em nível crítico ou normal. Quer que eu consulte o estoque geral ou itens em falta?';
                    }
                    return toolResult?.message || 'Nenhum item encontrado com os critérios fornecidos.';
                }
                const statusStr = (s: unknown) => (s != null ? String(s) : '');
                let displayItems = intentPromo
                    ? toolResult.items.filter((item: any) => {
                        const s = statusStr(item.status).toLowerCase();
                        return !s.includes('crítico') && !s.includes('ruptura');
                    })
                    : toolResult.items;
                if (intentPromo && displayItems.length === 0) {
                    return 'Nenhum item em **excesso** de estoque encontrado no momento para promoção. Quer que eu consulte o estoque geral?';
                }
                const tableHeader = `| SKU | Produto | Estoque | Preço |\n|:---:|:---|:---|---:|`;
                const tableRows = displayItems.slice(0, 10).map((item: any) =>
                    `| **${item.id}** | ${item.produto} | ${item.quantidade} un ${item.status} | R$ ${item.preco} |`
                ).join('\n');
                const hiddenContext = toolResult.items.map((item: any) =>
                    `[DADOS INTERNOS - NÃO EXIBIR]\n PRODUTO: ${item.produto} (ID: ${item.id})\n Custo: R$ ${item.custo ?? '?'} | Margem: ${item.margem ?? '?'}% | Cobertura: ${item.dias_cobertura ?? '?'} dias`
                ).join('\n\n');
                if (intentPromo) {
                    const topIds = displayItems.slice(0, 3).map((i: any) => i.id).join(',');
                    const campaignUrl = `/marketing/new?productIds=${encodeURIComponent(topIds)}`;
                    return `Estes produtos estão em **excesso de estoque**, ideais para promoção (liberam capital parado):\n\n${tableHeader}\n${tableRows}\n\nPosso usar os **3 primeiros** da lista para a campanha, ou você prefere escolher outros?\n\n• **[Usar os 3 sugeridos](${campaignUrl})** — redireciona à página de campanhas e inicia com eles.\n• **Outros da lista acima** — diga os SKUs ou nomes (ex.: "quero o 4721 e o 15231").\n• **Montar sua lista** — peça para eu listar mais opções do estoque ou indique produtos específicos.\n\nComo prefere?\n\n<!--\n${hiddenContext}\n-->`;
                }
                return `Estes itens estão em falta ou com estoque crítico:\n\n${tableHeader}\n${tableRows}\n\n<!--\n${hiddenContext}\n-->`;
            } catch (e: any) {
                logger.error("Chat intent direct tool call:", e);
            }
            // Se a chamada direta falhar, segue para o modelo
        }

        let lastError;
        let finalResult;
        const errorLog: string[] = [];

        console.log("[Chat Action] Fallback Models Loaded:", fallbackModels);
        console.log("[Chat Action] API Key Check:", !!process.env.GOOGLE_GENERATIVE_AI_API_KEY || !!process.env.GOOGLE_API_KEY);
        console.log(`[Chat Action]Histórico recebido: ${conversationHistory.length} mensagens`);

        for (const modelName of fallbackModels) {
            try {
                console.log(`[Chat Action] Tentando modelo: ${modelName} `);

                // MEMÓRIA: Usa histórico passado + mensagem atual
                // Filtra mensagens de boas-vindas/sistema e limita a últimas 10
                const filteredHistory = conversationHistory
                    .filter(m => {
                        if (!m.content || typeof m.content !== 'string') return false;
                        if (m.content.includes('Conversa limpa!')) return false;
                        if (m.content.includes('Como posso ajudar')) return false;
                        return m.content.trim().length > 0;
                    })
                    .slice(-10); // Apenas últimas 10 mensagens

                const messagesWithHistory = [
                    ...filteredHistory.map(m => ({
                        role: m.role as 'user' | 'assistant',
                        content: m.content
                    })),
                    { role: 'user' as const, content: message }
                ];

                console.log(`[Chat Action] Enviando ${messagesWithHistory.length} mensagens para o modelo`);

                const isDashboardAnalysis = typeof message === 'string' && message.includes('Analise os dados do DASHBOARD') && message.includes('não chame ferramentas');
                const toolsToUse = isDashboardAnalysis ? {} : (tools as any);

                const result = await generateText({
                    model: getGeminiModel(modelName) as any,
                    system: systemPrompt,
                    messages: messagesWithHistory,
                    tools: toolsToUse,
                    maxSteps: isDashboardAnalysis ? 1 : 10,
                } as any);

                if (result.text && result.text.length > 0) {
                    finalResult = result.text;
                    break; // Success
                }

                // Fallback: Se não gerou texto mas usou ferramentas, tentar recuperar o resultado da tool
                if (result.finishReason === 'tool-calls' && result.steps && result.steps.length > 0) {
                    console.warn(`[Chat Action] Modelo ${modelName} parou em 'tool-calls' sem texto.Tentando recuperar último resultado de tool.`);

                    // Procurar no histórico de passos por resultados de ferramentas
                    for (let i = result.steps.length - 1; i >= 0; i--) {
                        const step = result.steps[i];
                        // @ts-ignore
                        if (step.toolResults && step.toolResults.length > 0) {
                            const toolResultList = [...step.toolResults].reverse() as any[];

                            for (const toolResObj of toolResultList) {
                                const toolOutput = toolResObj?.result ?? toolResObj?.output ?? toolResObj;

                                console.log(`[Chat Action] Resultado recuperado do step ${i}: `, JSON.stringify(toolOutput));

                                if (!toolOutput) continue;

                                // Tentar formatar melhor se for o formato conhecido count/items
                                if (toolOutput.items && Array.isArray(toolOutput.items)) {
                                    const filterType = toolOutput.filterType as string | undefined;
                                    const userAskedForPromo = /promoção|liquidação|fazer uma promo|produtos para promo|itens para promo|colocar em promo/i.test(message);
                                    const treatAsPromo = filterType === 'excess_promo' || userAskedForPromo;

                                    const statusStr = (s: unknown) => (s != null ? String(s) : '');
                                    let displayItems = toolOutput.items;
                                    if (treatAsPromo) {
                                        displayItems = toolOutput.items.filter((item: any) => {
                                            const s = statusStr(item.status).toLowerCase();
                                            return !s.includes('crítico') && !s.includes('ruptura');
                                        });
                                        if (displayItems.length === 0 && userAskedForPromo) {
                                            try {
                                                const excessResult = await (tools as any).analyzeStock.execute({ filterType: 'excess_promo' });
                                                if (excessResult?.items?.length > 0) {
                                                    displayItems = excessResult.items;
                                                } else {
                                                    finalResult = 'Nenhum item em **excesso** de estoque encontrado no momento para promoção. Os itens disponíveis estão em nível crítico ou normal. Quer que eu consulte o estoque geral ou itens em falta?';
                                                    break;
                                                }
                                            } catch (_) {
                                                finalResult = 'Nenhum item em **excesso** de estoque encontrado no momento para promoção. Quer que eu consulte o estoque geral?';
                                                break;
                                            }
                                        } else if (displayItems.length === 0) {
                                            finalResult = 'Nenhum item em **excesso** de estoque encontrado no momento para promoção.';
                                            break;
                                        }
                                    }
                                    const tableHeader = `| SKU | Produto | Estoque | Preço |\n|:---:|:---|:---|---:|`;
                                    const tableRows = displayItems.slice(0, 10).map((item: any) =>
                                        `| **${item.id}** | ${item.produto} | ${item.quantidade} un ${item.status} | R$ ${item.preco} |`
                                    ).join('\n');

                                    let prefix = 'Dados encontrados:\n\n';
                                    let suffix = '';
                                    if (treatAsPromo) {
                                        prefix = 'Estes produtos estão em **excesso de estoque**, ideais para promoção (liberam capital parado):\n\n';
                                        const topIds = displayItems.slice(0, 3).map((i: any) => i.id).join(',');
                                        const campaignUrl = `/marketing/new?productIds=${encodeURIComponent(topIds)}`;
                                        suffix = `\n\nPosso usar os **3 primeiros** da lista para a campanha, ou você prefere escolher outros?\n\n• **Usar os 3 sugeridos** — [clique aqui](${campaignUrl}) para ir à página de campanhas com eles.\n• **Outros da lista** — diga os SKUs ou nomes.\n• **Montar sua lista** — peça mais opções do estoque ou indique produtos específicos.\n\nComo prefere?`;
                                    } else if (filterType === 'low_stock') {
                                        prefix = 'Estes itens estão em falta ou com estoque crítico:\n\n';
                                    }

                                    // Contexto Oculto Rico para a IA (Dados Financeiros e Logísticos)
                                    const hiddenContext = toolOutput.items.map((item: any) =>
                                        `[DADOS INTERNOS DO SISTEMA - NÃO EXIBIR NA TABELA, USAR APENAS PARA RESPOSTAS]
                                         PRODUTO: ${item.produto} (ID: ${item.id})
                                         - Custo: R$ ${item.custo ?? '?'} | Margem: ${item.margem ?? '?'}% | Lucro 60d: R$ ${item.lucro_60d ?? '?'}
                                         - Giro Mensal: ${item.giro ?? '?'} | Cobertura: ${item.dias_cobertura ?? '?'} dias | Média/Dia: ${item.media_venda ?? '?'}
                                         - Sugestão Compra: ${item.sugestao_compra ?? '?'} | Tendência: ${item.tendencia ?? '?'}
                                         - Última Venda: ${item.ultimo_venda ?? '?'} | Valor Estoque Total: R$ ${item.valor_estoque ?? '?'}`
                                    ).join('\n\n');

                                    finalResult = `${prefix}${tableHeader}\n${tableRows}${suffix}\n\n<!--\n>>> CONTEXTO ESTRATÉGICO PARA O AGENTE <<<\n${hiddenContext}\n-->`;
                                    break;
                                }
                                if (isPurchaseNeedsToolOutput(toolOutput)) {
                                    finalResult = formatPurchaseNeedsForUser(toolOutput);
                                    break;
                                }
                                if (typeof toolOutput.error === 'string' && toolOutput.error.length > 0) {
                                    finalResult = `Não foi possível concluir: ${toolOutput.error}`;
                                    break;
                                }
                                if (toolOutput.message) {
                                    finalResult = toolOutput.message;
                                    break;
                                }
                                finalResult = `Dados encontrados: ${JSON.stringify(toolOutput)}`;
                                break;
                            }
                        }
                    }

                    if (!finalResult) {
                        finalResult = "A ferramenta foi executada, mas não consegui processar o resultado automaticamente. Tente reformular a pergunta.";
                    }
                    break;
                }

                throw new Error(`Modelo retornou resposta vazia.FinishReason: ${result.finishReason} `);
            } catch (error: any) {
                const errorMsg = `[${modelName}]: ${error.message || String(error)} `;
                console.warn(`[Chat Action] Erro com modelo ${modelName}: `, error);
                errorLog.push(errorMsg);
                lastError = error;
            }
        }

        if (finalResult) {
            return finalResult;
        }

        const debugInfo = errorLog.length > 0 ? errorLog.join(' | ') : "Nenhum erro capturado, mas sem resultado.";
        throw lastError || new Error(`Falha Geral.Detalhes: ${debugInfo} `);

    } catch (error: any) {
        logger.error("Chat Action Error:", error);
        return `Erro Técnico: ${error.message || String(error)} `;
    }
}
