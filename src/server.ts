import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { InvalidInput, run, uuid } from './command.ts';

const common = {
    notebookId: z.string().regex(new RegExp(uuid)).describe('UUID de um notebook autorizado pelo operador.'),
    history: z
        .enum(['fresh', 'continue'])
        .default('fresh')
        .describe('Use continue apenas quando o usuário autorizar o contexto da conversa existente.'),
};

const reply = (body: Record<string, unknown>): CallToolResult => ({
    content: [{ type: 'text', text: JSON.stringify(body) }],
    structuredContent: body,
    isError: body.status === 'error',
});

type Invoke = (
    cmd: 'query' | 'check',
    args: unknown,
    allowed: ReadonlySet<string>,
    signal: AbortSignal,
) => Promise<Record<string, unknown>>;

export function server(allowed: ReadonlySet<string>, invoke: Invoke = run) {
    const mcp = new McpServer({ name: 'notebooklm-browser-mcp-cli', version: '0.1.0' });
    let active: AbortController | undefined;
    mcp.server.onclose = () => active?.abort();
    async function call(cmd: 'check' | 'query', args: unknown, signal: AbortSignal) {
        if (active) return reply({ status: 'error', category: 'browser_busy', before_submit: true });
        const controller = new AbortController();
        active = controller;
        try {
            return reply(await invoke(cmd, args, allowed, AbortSignal.any([signal, controller.signal])));
        } catch (e) {
            return reply({ status: 'error', category: e instanceof InvalidInput ? 'invalid_arguments' : 'browser_ui' });
        } finally {
            active = undefined;
        }
    }

    mcp.registerTool(
        'notebook_check',
        {
            description: 'Verifica o notebook, o histórico, as fontes e a prontidão da interface sem enviar pergunta.',
            inputSchema: z.strictObject(common),
            annotations: { readOnlyHint: true, openWorldHint: true },
        },
        (input, extra) => call('check', input, extra.signal),
    );

    mcp.registerTool(
        'notebook_query',
        {
            description:
                'Envia uma pergunta no Chrome. Retorna texto renderizado, marcadores de citações e limitações. Não repita após um resultado incerto.',
            inputSchema: z.strictObject({
                ...common,
                question: z.string().min(1).max(3500),
                timeoutSeconds: z.number().int().min(30).max(600).default(300),
            }),
            annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
        },
        (input, extra) => call('query', input, extra.signal),
    );
    return mcp;
}
