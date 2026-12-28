import type { LengthChange } from './settings.ts';
import { browserReadiness } from './readiness.ts';
import os from 'node:os';
import path from 'node:path';
import { browserChat, browserPage, checkBrowserNotebook, listBrowserSources, openBrowser, recoverBrowserTurn, type HistoryClearState, type Page } from './ui.ts';
import { BrowserFailure, parseBrowserHistory, queryBrowserChat, type BrowserHistoryPolicy } from './core.ts';
import {
    CONSULTATION_MAX_TRANSPORT_BYTES,
    fingerprint,
    isConsultationNotebookId,
    parseRequest,
    parseSourceOptions,
    validId,
    type ConsultationRequest,
    type SourceOptions,
} from './contracts.ts';
export { BrowserFailure } from './core.ts';
export type { ConsultationRequest, BrowserSourcePlan, ResponseLength } from './contracts.ts';
export type { SourceEntry } from './sources.ts';

export const apiVersion = 1;

export interface Session extends SourceOptions {
    /** Operator-owned directory, separate from the default Chrome profile. */
    home?: string;
    signal?: AbortSignal;
    headless?: boolean;
    history?: BrowserHistoryPolicy;
    /** Destructive. CLI and MCP opt in for fresh. Linked plans always require their host callback. */
    clearHistoryOnFresh?: boolean;
}

function sourceChoice(session: Session, linked: boolean) {
    try {
        const choice = parseSourceOptions(session);
        if (!choice || !linked) return choice;
    } catch {
        // Do not expose selector values in errors.
    }
    throw new BrowserFailure('browser_sources');
}

export function defaultHome(): string {
    return process.env.NOTEBOOKLM_BROWSER_HOME ?? path.join(os.homedir(), '.notebooklm-browser-mcp-cli');
}

function target(id: string) {
    if (!isConsultationNotebookId(id)) throw new BrowserFailure('browser_target');
    return 'https://notebook.google.com/notebook/' + id;
}

async function withPage<T>(session: Session, use: (page: Page) => Promise<T>) {
    session.signal?.throwIfAborted();
    const context = await openBrowser(session.headless ?? true, session.home ?? defaultHome());
    let closing: Promise<void> | undefined;
    const close = () => (closing ??= context.close());
    const cancel = () => {
        void close().catch(() => undefined);
    };
    session.signal?.addEventListener('abort', cancel, { once: true });
    try {
        session.signal?.throwIfAborted();
        return await use(await browserPage(context));
    } finally {
        session.signal?.removeEventListener('abort', cancel);
        await close();
    }
}

/** Only the operator interacts with the Google sign-in page. */
export async function login(wait: () => Promise<void>, session: Session = {}) {
    await withPage({ ...session, headless: false }, async (page) => {
        await page.goto('https://notebook.google.com/', { waitUntil: 'domcontentloaded', timeout: 30000 });
        await wait();
    });
}

export async function listSources(id: string, session: Session = {}) {
    target(id);
    return withPage(session, (page) => listBrowserSources(page, id));
}

export async function inspect(
    id: string,
    session: Session = {},
    expectedSources?: string[],
    expectedQuestion?: string,
) {
    target(id);
    const policy = parseBrowserHistory(session.history);
    if (
        expectedSources &&
        (!expectedSources.length ||
            !expectedSources.every(validId) ||
            new Set(expectedSources).size !== expectedSources.length)
    )
        throw new BrowserFailure('browser_sources');
    const choice = sourceChoice(session, expectedSources !== undefined);
    return withPage(session, (page) => checkBrowserNotebook(page, id, policy, expectedQuestion, expectedSources, choice));
}

export async function recover(
    id: string,
    question: string,
    code: string,
    locate: () => Promise<void>,
    confirm: () => Promise<boolean>,
    session: Session = {},
) {
    const url = target(id);
    if (!question.trim()) throw new BrowserFailure('browser_turn_question');
    return withPage({ ...session, headless: false }, async (page) => {
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
        await locate();
        return recoverBrowserTurn(page, id, question, code, confirm);
    });
}

/** The embedding host retains ownership of its journal. Only linked plans can present a live authorization callback. */
export async function query(input: ConsultationRequest, session: Session = {}, allowClear?: () => boolean) {
    let attempted = false;
    let historyClear: HistoryClearState | undefined;
    let length: LengthChange | undefined;
    let restoration: string | undefined;
    try {
        const request = parseRequest(input);
        const history = parseBrowserHistory(session.history);
        const choice = sourceChoice(session, !!request.sourcePlan);
        if (request.sourcePlan && history !== 'fresh') throw new BrowserFailure('browser_fresh_chat');
        const start = performance.now();
        let opened = start;
        let captured = start;
        let restored = start;
        const { result, plan } = await withPage(session, async (page) => {
            opened = performance.now();
            const automatic = !request.sourcePlan && history === 'fresh' && session.clearHistoryOnFresh === true;
            const chat = browserChat(page, request, history, request.sourcePlan ? allowClear : undefined,
                automatic ? state => {
                    session.signal?.throwIfAborted();
                    historyClear = state;
                } : undefined,
                (change) => {
                    session.signal?.throwIfAborted();
                    length = change;
                }, choice);
            try {
                const result = await queryBrowserChat(chat, request.timeoutSeconds * 1000, undefined, () => {
                    session.signal?.throwIfAborted();
                    attempted = true;
                });
                return { result, plan: chat.resolvedPlan };
            } finally {
                captured = performance.now();
                restoration = await chat.restoreSources?.();
                restored = performance.now();
            }
        });
        const closed = performance.now();
        const selection = plan && restoration ? {
            verified: true as const,
            ...(choice ? { mode: choice.sourceMode, selected_ids: plan.selected } : {}),
            selected_sha256: fingerprint(plan.selected.filter((id) => !plan.temporary.includes(id)).sort()),
            temporary_count: plan.temporary.length,
            temporary_sha256: fingerprint([...plan.temporary].sort()),
            restoration,
        } : undefined;
        if (restoration === 'CHECK_REQUIRED') result.partial = true;
        const reply = {
            ...result,
            browser_capture: {
                ...result.browser_capture,
                ...(selection ? { source_selection: selection } : {}),
                timing_ms: {
                    ...result.browser_capture.timing_ms,
                    open_browser: Math.round(opened - start),
                    restore_sources: Math.round(restored - captured),
                    close_browser: Math.round(closed - restored),
                    query_total: Math.round(closed - start),
                },
                ...(length ? { response_length: length } : {}),
                external_sources: {
                    web_search: request.webSearch === true,
                    google_drive: request.googleDrive === true,
                    state: 'verified' as const,
                },
            },
            status: 'success' as const,
        };
        if (Buffer.byteLength(JSON.stringify(reply)) >= CONSULTATION_MAX_TRANSPORT_BYTES - 4096)
            throw new BrowserFailure('browser_limit');
        return reply;
    } catch (error) {
        if (error instanceof BrowserFailure && error.category === 'browser_response_length' && length?.state === 'verified')
            length = { ...length, state: 'unverified' };
        return {
            status: 'error' as const,
            category: error instanceof BrowserFailure ? error.category : 'browser_ui',
            ...(!attempted ? { before_submit: true } : {}),
            ...(historyClear ? { history_clear: historyClear } : {}),
            ...(length ? { response_length: length } : {}),
            ...(restoration === 'CHECK_REQUIRED' || (error instanceof BrowserFailure && error.category === 'browser_sources_restore')
                ? { check_sources: true } : {}),
        };
    }
}

/** Read only. The host may confirm whether a prepared request could use a protected history operation. */
export async function check(id: string, session: Session = {}, sources?: string[], allowClear?: () => boolean) {
    const observation = await inspect(id, session, sources);
    const readiness = browserReadiness(
        observation,
        parseBrowserHistory(session.history),
        sources !== undefined,
        allowClear,
        session.clearHistoryOnFresh === true,
    );
    return { observation, ...readiness };
}
