import { sendMessage } from '@/app/actions/chat';

export const maxDuration = 60;

export async function POST(req: Request) {
    try {
        const body = await req.json().catch(() => null);
        const messages = body?.messages;

        if (!Array.isArray(messages) || messages.length === 0) {
            return new Response('Corpo inválido: envie { messages: [{ role, content }, ...] }', { status: 400 });
        }

        const last = messages[messages.length - 1];
        const content = typeof last?.content === 'string' ? last.content : '';
        if (!content.trim()) {
            return new Response('Última mensagem sem conteúdo.', { status: 400 });
        }

        const history = messages
            .slice(0, -1)
            .filter((m: { role?: string }) => m.role === 'user' || m.role === 'assistant')
            .map((m: { role: string; content?: string }) => ({
                role: m.role as 'user' | 'assistant',
                content: typeof m.content === 'string' ? m.content : ''
            }));

        const reply = await sendMessage(content.trim(), history);
        return new Response(reply, {
            status: 200,
            headers: { 'Content-Type': 'text/plain; charset=utf-8' }
        });
    } catch (error) {
        console.error('Chat API Error:', error);
        return new Response('Erro interno no processamento do chat.', { status: 500 });
    }
}
