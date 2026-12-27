import { BrowserFailure, check, query, type Session } from './index.ts';
import { isConsultationNotebookId, parseRequest } from './contracts.ts';
import { parseBrowserHistory } from './core.ts';

export const uuid = '^[0-9a-fA-F]{8}-(?:[0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}$';
export class InvalidInput extends Error {}
export function targetId(value: unknown) {
    const id =
        typeof value === 'string'
            ? value.replace(/^https:\/\/notebook\.google\.com\/notebook\/([a-f0-9-]+)\/?$/i, '$1').toLowerCase()
            : '';
    if (!isConsultationNotebookId(id)) throw new InvalidInput();
    return id;
}

export function allowlist(raw: string | undefined) {
    const ids = raw?.split(',').map((s) => s.trim().toLowerCase());
    return ids?.length && ids.every(isConsultationNotebookId) ? new Set(ids) : new Set<string>();
}

export function record(input: unknown): input is Record<string, unknown> {
    return typeof input === 'object' && input !== null && !Array.isArray(input);
}

export async function run(
    command: 'check' | 'query',
    args: unknown,
    allowed?: ReadonlySet<string>,
    signal?: AbortSignal,
) {
    const fields =
        command === 'check'
            ? ['notebookId', 'history']
            : ['notebookId', 'history', 'question', 'timeoutSeconds', 'responseLength', 'webSearch', 'googleDrive'];
    if (!record(args) || Object.keys(args).some((k) => !fields.includes(k))) throw new InvalidInput();
    const id = targetId(args.notebookId);
    if (allowed && !allowed.has(id)) return { status: 'error', category: 'notebook_not_allowed', before_submit: true };
    if (args.history !== undefined && args.history !== 'fresh' && args.history !== 'continue') throw new InvalidInput();
    const history = parseBrowserHistory(args.history);
    const session: Session = { history, clearHistoryOnFresh: history === 'fresh', ...(signal ? { signal } : {}) };
    if (command === 'check') {
        try {
            const { observation, failure, fresh, isolation } = await check(id, session);
            return {
                status: failure ? 'error' : 'ready',
                notebookId: id,
                category: failure,
                fresh_chat: fresh,
                isolation,
                observation,
                query_submitted: false,
            };
        } catch (e) {
            return {
                status: 'error',
                category: e instanceof BrowserFailure ? e.category : 'browser_ui',
                before_submit: true,
            };
        }
    }
    let request;
    try {
        request = parseRequest({ ...args, notebookId: id });
    } catch {
        throw new InvalidInput();
    }
    const result = await query(request, session);
    return { ...result, notebookId: id };
}
