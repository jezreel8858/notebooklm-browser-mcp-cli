import { connectedApps } from './connected-apps.ts';
import { chatControl, notebookSettings, syncResponseLength, visibleDialogs, type TrackLength } from './settings.ts';
import { resolveSourcePlan, sourceControls, sourceIdentityCheck, sourceInventory } from './sources.ts';
import { sourceGroups, sourceRows, type GroupMaster } from './groups.ts';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { setTimeout as delay } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import { CONSULTATION_MAX_TRANSPORT_BYTES, type ConsultationRequest, type SourceChoice } from './contracts.ts';
import { acquireLock, browserEnvironment, hasErrorCode } from './runtime.ts';

import {
    BrowserFailure,
    isComposerIdle,
    verifyBrowserSources,
    waitForBrowserSources,
    waitForBrowserHistory,
    sameTurnCounts,
    correlateBrowserTranscript,
    compareBrowserQuestion,
    matchesBrowserInput,
    selectBrowserAnswer,
    isComposerGenerating,
    summarizeBrowserTranscript,
    type BrowserChat,
    type BrowserCheckboxState,
    type BrowserHistoryPolicy,
    type BrowserHistoryObservation,
    type BrowserSnapshot,
    type BrowserTranscriptTurn,
    type ComposerState,
    type PreparationStep,
    type NavigationTimes,
    type HistorySamples,
} from './core.ts';

import { citationLimitations, inspectCitations, type CitationReport } from './citations.ts';
import { copyResponseInPage, type CopyResult } from './copy.ts';
import { browserChatDom, inspectBrowserAnswer, inspectBrowserTranscript, inspectChatLayout } from './dom.ts';

// The adapter depends on a small subset of the Playwright public API.
// These are the only operations used from its public API.
interface Locator extends GroupMaster {
    count(): Promise<number>;
    filter(options: { hasNot: Locator } | { hasText: RegExp } | { has: Locator }): Locator;
    press(key: string, options: { timeout: number }): Promise<void>;
    getByRole(role: 'button' | 'menuitem', options: { name: RegExp }): Locator;
    nth(index: number): Locator;
    locator(selector: string): Locator;
    hover(options: { timeout: number; position?: { x: number; y: number } }): Promise<void>;
    click(options: { timeout: number }): Promise<void>;
    fill(value: string, options: { timeout: number }): Promise<void>;
    inputValue(options: { timeout: number }): Promise<string>;
    isChecked(options: { timeout: number }): Promise<boolean>;
    isEnabled(options: { timeout: number }): Promise<boolean>;
    isVisible(): Promise<boolean>;
    waitFor(options: { state: 'visible' | 'hidden'; timeout: number }): Promise<void>;
    evaluate<T>(fn: (element: HTMLElement) => T): Promise<T>;
    evaluate<T, A>(fn: (element: HTMLElement, arg: A) => T, arg: A, options?: { timeout: number }): Promise<T>;
    evaluateAll<T>(fn: (elements: HTMLElement[]) => T): Promise<T>;
    evaluateAll<T, A>(fn: (elements: HTMLElement[], arg: A) => T, arg: A): Promise<T>;
}

export interface Page {
    context?(): Pick<BrowserContext, 'newPage'>;
    mouse?: { move(x: number, y: number): Promise<void> };
    waitForFunction?(
        fn: (selector: string) => boolean, selector: string, options: { polling: number; timeout: number },
    ): Promise<{ dispose(): Promise<void> }>;
    waitForLoadState?(state: 'domcontentloaded', options: { timeout: number }): Promise<void>;
    goto(url: string, options: { waitUntil: 'domcontentloaded' | 'commit'; timeout: number }): Promise<unknown>;
    url(): string;
    locator(selector: string): Locator;
    getByRole(role: 'button' | 'checkbox' | 'menuitem', options: { name: RegExp; includeHidden?: boolean }): Locator;
}

interface BrowserContext {
    pages(): Page[];
    newPage(): Promise<Page>;
    close(): Promise<void>;
}

interface Playwright {
    chromium: {
        launchPersistentContext(
            directory: string,
            options: {
                channel: 'chrome';
                headless: boolean;
                chromiumSandbox: true;
                acceptDownloads: false;
                timeout: number;
                viewport: { width: number; height: number };
                env: NodeJS.ProcessEnv;
            },
        ): Promise<BrowserContext>;
    };
}

// Candidate selectors from the public UI and the May 2026 selector registry referenced in the plan.
// Never use a generic textarea, send button, or last answer from another chat as a fallback.
const ui = {
    question: 'textarea.query-box-input',
    answers: browserChatDom.answer,
    userTurns: browserChatDom.user,
    sources: sourceRows,
    sourceTotal: '.cover-subtitle-source-count',
    newChat: /^(new chat|new conversation|start (?:a )?new (?:chat|conversation)|nova conversa|novo chat|iniciar (?:uma )?nova conversa|iniciar (?:um )?novo chat)$/i,
    history: /^(chat history|conversation history|histórico de chat|histórico de conversas|histórico da conversa)$/i,
    notebookSettings,
    historyItem:
        /^(?:Excluir histórico de conversas?(?:\s*O histórico de conversas é particular\.)?|Delete (?:chat|conversation) history(?:\s*(?:Your )?(?:chat|conversation) history is private\.)?)$/i,
    dialog: visibleDialogs,
    historyTitle:
        /^(?:Excluir (?:o )?histórico (?:de|da) conversas?(?: deste notebook)?|Delete (?:your )?(?:chat|conversation) history)\??$/i,
    confirmClear: /^(?:Excluir|Excluir histórico(?: de conversas?)?|Delete|Delete (?:chat |conversation )?history)$/i,
    allSources: /^(select all|selecionar tudo|selecionar todas as fontes)$/i,
};

const actionTimeout = 15000;

function profileDirectory(home: string): string {
    if (!path.isAbsolute(home) || path.parse(home).root === home) throw new BrowserFailure('browser_start');
    const profile = path.join(home, 'profile');
    for (const dir of [home, profile]) {
        fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
        const stat = fs.lstatSync(dir);
        if (!stat.isDirectory() || stat.isSymbolicLink()) throw new BrowserFailure('browser_start');
    }
    return profile;
}

function processAlive(pid: number): boolean {
    try {
        process.kill(pid, 0);
        return true;
    } catch (error) {
        return !hasErrorCode(error, 'ESRCH');
    }
}

export async function openBrowser(headless: boolean, home: string): Promise<BrowserContext> {
    let release: (() => void) | undefined;
    try {
        const require = createRequire(import.meta.url);
        const playwright = require('playwright') as Playwright;
        const directory = profileDirectory(home);
        try {
            release = acquireLock(path.join(path.dirname(directory), 'profile.lock'), processAlive);
        } catch {
            throw new BrowserFailure('browser_busy');
        }
        const context = await playwright.chromium.launchPersistentContext(directory, {
            channel: 'chrome',
            headless,
            chromiumSandbox: true,
            acceptDownloads: false,
            timeout: 30000,
            viewport: { width: 1600, height: 900 },
            env: browserEnvironment(),
        });
        return {
            pages: () => context.pages(),
            newPage: () => context.newPage(),
            close: async () => {
                await context.close();
                release?.();
            },
        };
    } catch (error) {
        release?.();
        if (error instanceof BrowserFailure) throw error;
        throw new BrowserFailure('browser_start');
    }
}

export async function browserPage(context: BrowserContext): Promise<Page> {
    return context.pages()[0] ?? (await context.newPage());
}

export function isNotebookTarget(url: string, notebookId: string): boolean {
    try {
        const parsed = new URL(url);
        return (
            parsed.protocol === 'https:' &&
            !parsed.username &&
            !parsed.password &&
            !parsed.port &&
            ['notebook.google.com', 'notebooklm.google.com'].includes(parsed.hostname) &&
            parsed.pathname.replace(/\/$/, '').toLowerCase() === '/notebook/' + notebookId.toLowerCase()
        );
    } catch {
        return false;
    }
}

function checkTarget(page: Page, notebookId: string): void {
    const url = page.url();
    if (url.startsWith('https://accounts.google.com/')) throw new BrowserFailure('browser_auth');
    if (!isNotebookTarget(url, notebookId)) throw new BrowserFailure('browser_target');
}

async function uniqueVisible(locator: Locator): Promise<void> {
    await locator.waitFor({ state: 'visible', timeout: actionTimeout });
    if ((await locator.count()) !== 1) throw new BrowserFailure('browser_ui');
}

// Measure the new document at commit. A visible textarea alone never
// authorizes reading the conversation, deleting history or submitting.
async function navigateNotebook(
    page: Page, question: Locator, notebookId: string, times: NavigationTimes, visit: 'open' | 'reload',
) {
    const start = performance.now();
    const elapsed = () => Math.round(performance.now() - start);
    const url = 'https://notebook.google.com/notebook/' + notebookId;
    const early = page.waitForLoadState && page.waitForFunction;
    const response = await page.goto(url, { waitUntil: early ? 'commit' : 'domcontentloaded', timeout: 30000 });
    checkTarget(page, notebookId);
    // A same-document navigation cannot prove that the cleared history persisted.
    if (early && response === null) throw new BrowserFailure(visit === 'reload' ? 'browser_fresh_chat' : 'browser_ui');
    const commit = elapsed();
    let loaded = commit;
    let ready = false;
    if (page.waitForLoadState && page.waitForFunction) {
        // Avoid polling during parsing and skip it entirely for an already visible field.
        await page.waitForLoadState('domcontentloaded', { timeout: Math.max(1, 30000 - commit) });
        checkTarget(page, notebookId);
        loaded = elapsed();
        // One snapshot for the common case. Keep the slow path for hydration,
        // including a strict re-resolution after polling or a layout change.
        ready = await question.evaluateAll(nodes => {
            if (nodes.length > 1) return false;
            const field = nodes[0];
            if (!(field instanceof HTMLTextAreaElement) || !field.isConnected ||
                getComputedStyle(field).visibility !== 'visible' || !field.checkVisibility()) return false;
            const box = field.getBoundingClientRect();
            return box.width > 0 && box.height > 0;
        });
        if (!ready) {
            const handle = await page.waitForFunction(selector => {
                const nodes = document.querySelectorAll(selector);
                return nodes.length > 1 || Boolean(nodes[0]?.getClientRects().length);
            }, ui.question, { polling: 25, timeout: actionTimeout });
            await handle.dispose();
        }
    }
    checkTarget(page, notebookId);
    if (!ready) await uniqueVisible(question);
    checkTarget(page, notebookId);
    const total = elapsed();
    if (early) times[visit] = { commit, dom: loaded - commit, composer: total - loaded, total };
}

// No polling of the transcript or transfer of its text while waiting for hydration.
async function turnChange(page: Page, ms: number, state: BrowserHistoryObservation): Promise<boolean> {
    return page.locator('body').evaluateAll(([body], args) => new Promise<boolean>(resolve => {
        if (!body) return resolve(true);
        const finish = (present: boolean) => {
            clearTimeout(timer);
            observer.disconnect();
            resolve(present);
        };
        const check = () => {
            if (body.querySelectorAll(args.user).length !== args.users ||
                body.querySelectorAll(args.answer).length !== args.answers) finish(true);
        };
        const observer = new MutationObserver(check);
        const timer = setTimeout(() => finish(false), args.ms);
        observer.observe(body, { childList: true, subtree: true });
        check();
    }), { user: browserChatDom.user, answer: browserChatDom.answer, users: state.userTurns, answers: state.answers, ms });
}

async function selectFreshChat(page: Page, notebook: string, question: Locator, baseline: BrowserHistoryObservation) {
    const verify = async () => {
        checkTarget(page, notebook);
        const current = await observeHistory(question);
        if (current.draftPresent) throw new BrowserFailure('browser_draft_present');
        if (!sameTurnCounts(current, baseline)) throw new BrowserFailure('browser_history_changed');
        if ((await page.locator(ui.dialog).count()) || !(await composerIdle(question)))
            throw new BrowserFailure('browser_fresh_chat');
        checkTarget(page, notebook);
    };
    let start = page.getByRole('button', { name: ui.newChat });
    let inMenu = false;
    if ((await start.count()) === 0) {
        const history = page.getByRole('button', { name: ui.history });
        if ((await history.count()) === 0) return false;
        if (!(await chatControl(history)) || await page.locator('[role="menu"]:visible, .mat-mdc-menu-content:visible').count())
            throw new BrowserFailure('browser_fresh_chat');
        await verify();
        await history.click({ timeout: actionTimeout });
        inMenu = true;
        const until = performance.now() + 2500;
        do {
            const items = page.getByRole('menuitem', { name: ui.newChat });
            const buttons = page.getByRole('button', { name: ui.newChat });
            const a = await items.count(), b = await buttons.count();
            if (a + b > 1) throw new BrowserFailure('browser_fresh_chat');
            if (a + b === 1) { start = a ? items : buttons; break; }
            await delay(100);
        } while (performance.now() < until);
    }
    await verify();
    if (!(await chatControl(start, inMenu))) throw new BrowserFailure('browser_fresh_chat');
    checkTarget(page, notebook);
    await start.click({ timeout: actionTimeout });
    return true;
}

/** Only a prepared, notebook-scoped capability can reach the destructive path.
 * An unfamiliar menu, dialog or postcondition always falls back to the operator. */
export type HistoryClearState = 'requested' | 'confirming' | 'cleared' | 'verified_empty';
type TrackClear = (state: HistoryClearState) => void;

// Compare the actual turn bodies too. Equal counts alone cannot identify a replaced conversation.
function historyContent(page: Page) {
    return page.locator(browserChatDom.turns).evaluateAll((nodes, selectors) =>
        nodes.map(node => {
            const body = node.querySelector(selectors.primaryBody) ?? node.querySelector(selectors.legacyBody);
            return (body ?? node).textContent;
        }), browserChatDom);
}

async function clearHistory(
    page: Page,
    question: Locator,
    request: ConsultationRequest,
    baseline: BrowserHistoryObservation,
    allowed?: () => boolean,
    automatic?: TrackClear,
    prechecked?: { bodies: Awaited<ReturnType<typeof historyContent>>; count: number },
    verifyOriginal?: () => Promise<void>,
) {
    const { notebookId, sourcePlan } = request;
    const fail = () => new BrowserFailure('browser_fresh_chat');
    if ((sourcePlan ? !allowed || automatic : !automatic) ||
        baseline.userTurns !== baseline.answers || !baseline.answers) throw fail();
    const before = await historyContent(page);
    if (prechecked && !isDeepStrictEqual(prechecked.bodies, before)) throw new BrowserFailure('browser_history_changed');
    const sourceCount = automatic && !verifyOriginal ? prechecked?.count ?? await selectedSourceCount(page) : undefined;
    const trigger = page.locator(ui.notebookSettings);
    // Material can wrap one inner dialog in a mat-dialog-container with the same role.
    const dialogs = page.locator(ui.dialog);
    const dialog = dialogs.filter({ hasNot: dialogs });
    const inTranscript = (locator: Locator) =>
        locator.evaluate((el, turns) => !!el.closest(turns + ', .source-panel, .single-source-container, ' +
            '[data-source-id], thinking-chain-view, [data-testid="chat-message-text"], .message-text-content'),
            browserChatDom.turns);
    const verify = async () => {
        await verifyOriginal?.();
        // Only independent reads overlap. The transcript and target remain the
        // final checks before each irreversible action.
        const [current, idle, last, selection] = await Promise.all([
            observeHistory(question),
            composerIdle(question),
            inspectAnswer(page.locator(ui.answers).nth(baseline.answers - 1), false),
            sourceCount === undefined ? undefined : observeSources(page),
        ]);
        if (current.draftPresent) throw new BrowserFailure('browser_draft_present');
        if (!sameTurnCounts(baseline, current)) throw new BrowserFailure('browser_history_changed');
        if (!idle || !last.complete) throw fail();
        if (selection && verifyBrowserSources(selection).selected_sources !== sourceCount)
            throw new BrowserFailure('browser_sources');
        if (!isDeepStrictEqual(before, await historyContent(page))) throw new BrowserFailure('browser_history_changed');
        if (allowed && !allowed()) throw new BrowserFailure('browser_history_protected');
        checkTarget(page, notebookId);
    };
    try {
        const [triggers, openDialogs, openMenus] = await Promise.all([
            trigger.count(), dialog.count(), page.locator('.mat-mdc-menu-content:visible').count(),
        ]);
        if (triggers !== 1 || openDialogs || openMenus || await inTranscript(trigger)) throw fail();
        checkTarget(page, notebookId);
        if (sourcePlan && !(await linkedSources(page, notebookId, sourcePlan.available)).identity.matched)
            throw new BrowserFailure('browser_sources');
        const turns = await observeTranscript(page, '');
        if (
            turns.length !== baseline.answers * 2 ||
            turns.some((turn, index) => turn.role !== (index % 2 === 0 ? 'user' : 'answer'))
        )
            throw fail();
        await verify();
        await trigger.click({ timeout: 3000 });
        const item = page.locator('.mat-mdc-menu-content:visible').getByRole('menuitem', { name: ui.historyItem });
        await item.waitFor({ state: 'visible', timeout: 3000 });
        const [menus, items, dialogsOpen, labels] = await Promise.all([
            page.locator('.mat-mdc-menu-content:visible').count(), item.count(),
            dialog.count(), item.locator('.chat-history-menu-item').count(),
        ]);
        if (menus !== 1 || items !== 1 || dialogsOpen || labels !== 1) throw fail();
        const [inside, validIcon] = await Promise.all([
            inTranscript(item),
            !automatic || item.evaluate(el => {
                const icons = el.querySelectorAll('mat-icon');
                return el.tagName === 'BUTTON' && icons.length === 1 && icons[0]?.textContent?.trim() === 'delete';
            }),
        ]);
        if (inside || !validIcon) throw fail();
        await verify();
        automatic?.('requested');
        await item.click({ timeout: 3000 });
        // Accept an immediate clear or a single history-specific dialog. No generic page-wide delete.
        const deadline = performance.now() + 12000;
        let confirmed = false;
        while (performance.now() < deadline) {
            checkTarget(page, notebookId);
            const count = await dialogs.count();
            if (!count) {
                const layout = await readChatLayout(page);
                if (knownLayout(layout) && !layout.user_turns && !layout.answers) {
                    automatic?.('cleared');
                    return { sourceCount, confirmed };
                }
            } else if (!confirmed) {
                if ((await dialog.count()) !== 1 || (await inTranscript(dialog))) throw fail();
                if (count !== 1 && !(await dialogs.evaluateAll(nodes => {
                    const outer = nodes[0], inner = nodes[1];
                    if (nodes.length !== 2 || outer?.tagName !== 'MAT-DIALOG-CONTAINER' ||
                        !inner || !outer.contains(inner) || inner.getAttribute('role') !== 'dialog') return false;
                    return outer.innerText.trim() === inner.innerText.trim() &&
                        outer.querySelectorAll('button').length === inner.querySelectorAll('button').length;
                }))) throw fail();
                await verify();
                const title = await dialog.evaluate((el) =>
                    (
                        el.querySelector('[mat-dialog-title],.mat-mdc-dialog-title,h1,h2,h3,[role="heading"]')
                            ?.textContent ??
                        el.getAttribute('aria-label') ??
                        ''
                    )
                        .trim()
                        .replace(/\s+/g, ' '),
                );
                const confirm = dialog.getByRole('button', { name: ui.confirmClear });
                if (!ui.historyTitle.test(title) || (await confirm.count()) !== 1) throw fail();
                const [visible, enabled, unsafe] = await Promise.all([
                    confirm.isVisible(), confirm.isEnabled({ timeout: 1500 }),
                    dialog.evaluate(el => /(?:excluir (?:o |este )?(?:notebook|caderno|livro|fonte)|delete (?:the |this )?(?:notebook|source))/i.test(el.innerText)),
                ]);
                if (!visible || !enabled || unsafe) throw fail();
                await verify();
                checkTarget(page, notebookId);
                automatic?.('confirming');
                confirmed = true;
                await confirm.click({ timeout: 3000 });
                continue; // Check immediately. The confirmation is never repeated.
            }
            await delay(100);
        }
        throw fail();
    } catch (error) {
        if (error instanceof BrowserFailure) throw error;
        throw fail();
    }
}

function readChatLayout(page: Page) {
    return page.locator('body').evaluate(inspectChatLayout, browserChatDom);
}

function knownLayout(layout: Awaited<ReturnType<typeof readChatLayout>>): boolean {
    return layout.unclassified_bodies === 0 && layout.ambiguous_turns === 0;
}

async function observeHistory(question: Locator): Promise<BrowserHistoryObservation> {
    const layout = await question.evaluateAll(inspectChatLayout, browserChatDom)
        .catch(() => { throw new BrowserFailure('browser_ui'); });
    if (layout.draft_present === undefined) throw new BrowserFailure('browser_ui');
    return {
        userTurns: layout.user_turns,
        answers: layout.answers,
        draftPresent: layout.draft_present,
        layoutKnown: knownLayout(layout),
    };
}

async function observeTranscriptDetails(page: Page, question: string, diagnostics = false) {
    const observed = await page.locator(browserChatDom.turns).evaluateAll(inspectBrowserTranscript, {
        selectors: browserChatDom,
        question,
        diagnostics,
    });
    return {
        turns: observed.turns,
        latestQuestionComparison: diagnostics ? compareBrowserQuestion(question, observed.latestCandidates) : null,
        latestQuestionStructure: observed.latestQuestionStructure,
    };
}

async function observeTranscript(page: Page, question: string): Promise<BrowserTranscriptTurn[]> {
    return (await observeTranscriptDetails(page, question)).turns;
}

async function stableHistory(
    page: Page, question: Locator, expectTurns = false,
    phase: 'initial' | 'continue' | 'after_clear' = 'initial',
    duringStability?: (state: BrowserHistoryObservation) => Promise<void>,
    watchArrival = false,
    metric?: { target: HistorySamples; key: keyof HistorySamples },
) {
    const start = performance.now();
    let samples = 0, readMs = 0, probeMs = 0;
    const read = async () => {
        const before = performance.now();
        const state = await observeHistory(question);
        readMs += performance.now() - before;
        samples++;
        if (expectTurns && state.userTurns === 0 && state.answers === 0) {
            return { ...state, layoutKnown: false };
        }
        return state;
    };
    const probe = duringStability && (async (state: BrowserHistoryObservation) => {
        const before = performance.now();
        await duringStability(state);
        probeMs += performance.now() - before;
    });
    const result = await waitForBrowserHistory(read, 12000, undefined, phase, probe,
        watchArrival ? (ms, state) => turnChange(page, ms, state) : undefined);
    if (metric) {
        metric.target[metric.key] = { samples, read_ms: Math.round(readMs), probe_ms: Math.round(probeMs),
            total_ms: Math.round(performance.now() - start) };
    }
    return result;
}

async function historyBaseline(
    page: Page,
    question: Locator,
    historyPolicy: BrowserHistoryPolicy,
    request: ConsultationRequest,
    mark: (step: PreparationStep) => void,
    navigation: NavigationTimes,
    historySamples: HistorySamples,
    allowed?: () => boolean,
    automatic?: TrackClear,
    trackLength?: TrackLength,
    verifyOriginal?: () => Promise<void>,
) {
    let cleared = false;
    let removal: { clearedUserTurns: number; clearedAnswers: number; confirmationObserved: boolean;
        emptyAfterReload: boolean } | undefined;
    let priorSourceCount: number | undefined;
    let route = historyPolicy === 'continue' ? 'continue' : 'empty';
    const guard = () => checkTarget(page, request.notebookId);
    let checked: { bodies: Awaited<ReturnType<typeof historyContent>>; count: number } | undefined;
    let reloadedSources: number | undefined;
    // Only the standalone destructive path can benefit. Never change settings, sources,
    // the transcript or the prompt until all three history observations have settled.
    const probe = async (state: BrowserHistoryObservation) => {
        if (!automatic || verifyOriginal || request.responseLength || checked || !state.answers || state.answers !== state.userTurns) return;
        guard();
        const [idle, last, bodies] = await Promise.all([
            composerIdle(question), inspectAnswer(page.locator(ui.answers).nth(state.answers - 1), false),
            historyContent(page),
        ]);
        if (!idle || !last.complete) return;
        // No changes in probe mode. Join both operations even on failure so
        // no pending menu interaction can race a later action or cleanup.
        const [apps, sources] = await Promise.allSettled([
            connectedApps(page, request, 'probe', guard), selectedSourceCount(page),
        ]);
        if (apps.status === 'rejected') throw apps.reason;
        if (sources.status === 'rejected') throw sources.reason;
        guard();
        checked = { bodies, count: sources.value };
    };
    let baseline = await stableHistory(page, question, false, historyPolicy === 'continue' ? 'continue' : 'initial',
        probe, !!automatic, { target: historySamples, key: 'baseline' });
    mark('baseline');
    if (!baseline) {
        if (!knownLayout(await readChatLayout(page))) throw new BrowserFailure('browser_chat_layout');
        throw new BrowserFailure('browser_history_unstable');
    }
    if (baseline.draftPresent) throw new BrowserFailure('browser_draft_present');
    const needsFresh = historyPolicy === 'fresh' && (baseline.userTurns !== 0 || baseline.answers !== 0);
    if ((needsFresh || request.responseLength) && (baseline.userTurns !== baseline.answers ||
        (baseline.answers > 0 && !(await inspectAnswer(page.locator(ui.answers).nth(baseline.answers - 1), false)).complete)))
        throw new BrowserFailure('browser_history_unstable');
    // Validate and save the preference before any destructive fresh action.
    if (checked && !needsFresh) throw new BrowserFailure('browser_history_changed');
    if (needsFresh || request.responseLength) {
        if (!(await composerIdle(question))) throw new BrowserFailure('browser_history_unstable');
        if (!checked) await connectedApps(page, request, 'probe', guard);
    }
    if (request.responseLength) {
        if (verifyOriginal) {
            await verifyOriginal();
        } else if (request.sourcePlan) {
            const inventory = await linkedSources(page, request.notebookId, request.sourcePlan.available);
            if (!inventory.identity.matched) throw new BrowserFailure('browser_sources');
        } else {
            priorSourceCount = await selectedSourceCount(page);
        }
        const before = await historyContent(page);
        await syncResponseLength(page, request.responseLength, guard, trackLength);
        await verifyOriginal?.();
        const after = await observeHistory(question);
        if (after.draftPresent) throw new BrowserFailure('browser_draft_present');
        if (!sameTurnCounts(baseline, after) || !isDeepStrictEqual(before, await historyContent(page)))
            throw new BrowserFailure('browser_history_changed');
        if (priorSourceCount !== undefined && verifyBrowserSources(await observeSources(page)).selected_sources !== priorSourceCount)
            throw new BrowserFailure('browser_sources');
    }
    mark('preferences');
    if (needsFresh) {
        route = 'new_chat';
        if (automatic || !(await selectFreshChat(page, request.notebookId, question, baseline))) {
            route = automatic ? 'clear_history' : 'authorized_clear';
            const result = await clearHistory(page, question, request, baseline, allowed, automatic, checked, verifyOriginal);
            mark('clear_history');
            if (automatic) {
                priorSourceCount = result.sourceCount;
                removal = { clearedUserTurns: baseline.userTurns, clearedAnswers: baseline.answers,
                    confirmationObserved: result.confirmed, emptyAfterReload: false };
                // Wait for persistence, then reopen the same target exactly once. Never retry a deletion.
                const empty = await stableHistory(page, question, false, 'after_clear', undefined, false,
                    { target: historySamples, key: 'wait_empty' });
                checkTarget(page, request.notebookId);
                if (!empty || empty.userTurns || empty.answers || empty.draftPresent || await page.locator(ui.dialog).count())
                    throw new BrowserFailure('browser_fresh_chat');
                mark('wait_empty');
                await navigateNotebook(page, question, request.notebookId, navigation, 'reload');
            }
            cleared = true;
        }
        if (!removal) {
            await uniqueVisible(question);
            guard();
        }
        mark('reload');
        baseline = await stableHistory(page, question, false, 'initial', async state => {
            if (removal && !verifyOriginal && !request.responseLength && !state.userTurns && !state.answers && !reloadedSources) {
                guard();
                reloadedSources = await selectedSourceCount(page);
            }
        }, false, { target: historySamples, key: 'verify_empty' });
        if (!baseline) throw new BrowserFailure('browser_history_unstable');
        if (baseline.draftPresent) throw new BrowserFailure('browser_draft_present');
        if (baseline.userTurns !== 0 || baseline.answers !== 0) throw new BrowserFailure('browser_fresh_chat');
    }
    checkTarget(page, request.notebookId);
    if (historyPolicy === 'fresh' && (await page.locator(ui.dialog).count())) throw new BrowserFailure('browser_fresh_chat');
    if (removal) {
        removal.emptyAfterReload = true;
        automatic?.('verified_empty');
    }
    mark('verify_empty');
    // Fresh may have navigated to a new chat or reloaded the notebook.
    if (request.responseLength && needsFresh)
        await syncResponseLength(page, request.responseLength, guard, trackLength, true);
    mark('verify_length');
    return { baseline, cleared, route, removal, priorSourceCount, reloadedSources };
}

/** Serialized by Playwright: keep this callback independent of Node and other functions. */
function observeCheckboxes(elements: HTMLElement[]): BrowserCheckboxState[] {
    return elements.map((element) => {
        const native = element.matches('input[type="checkbox"]')
            ? (element as HTMLInputElement)
            : element.querySelector<HTMLInputElement>('input[type="checkbox"]');
        if (native) return native.indeterminate ? 'mixed' : native.checked ? 'checked' : 'unchecked';
        const role = element.matches('[role="checkbox"]') ? element : element.querySelector('[role="checkbox"]');
        const state = role?.getAttribute('aria-checked');
        if (state === 'mixed') return 'mixed';
        if (state === 'true') return 'checked';
        if (state === 'false') return 'unchecked';
        return 'unknown';
    });
}

async function observeSources(page: Page) {
    // includeHidden handles a collapsed panel whose actual checkbox remains mounted.
    const master = page.getByRole('checkbox', { name: ui.allSources, includeHidden: true });
    const readNotebookCount = (elements: HTMLElement[]) => {
        const values = new Set<number>();
        for (const element of elements) {
            const match = /^\s*(\d+)\s+(?:fontes?|sources?)\s*$/i.exec(element.textContent ?? '');
            if (match) values.add(Number(match[1]));
        }
        return values.size === 1 ? ([...values][0] ?? null) : null;
    };
    // The actual UI shows e.g. "43 fontes" beside the send control. Search only
    // the composer, never answer prose, source names or arbitrary page content.
    const readComposerCount = (input: HTMLElement, turnSelector: string) => {
        let parent = input.parentElement;
        for (let depth = 0; parent && parent !== document.body && depth < 8; depth++, parent = parent.parentElement) {
            if (parent.querySelector(turnSelector)) break;
            if (parent.querySelectorAll('button.submit-button').length !== 1) continue;
            const values = new Set<number>();
            for (const element of parent.querySelectorAll<HTMLElement>('span, div, button, mat-label')) {
                if (
                    !element.getClientRects().length ||
                    element.closest('.cover-subtitle-source-count') ||
                    element.querySelector('.cover-subtitle-source-count')
                )
                    continue;
                const match = /^\s*(\d+)\s+(?:fontes?|sources?)\s*$/i.exec(element.innerText);
                if (match) values.add(Number(match[1]));
            }
            if (values.size) return values.size === 1 ? ([...values][0] ?? null) : null;
        }
        return null;
    };
    const [masters, rows, notebookCount, composerCount] = await Promise.all([
        master.evaluateAll(observeCheckboxes),
        page.locator(ui.sources).evaluateAll(observeCheckboxes),
        page.locator(ui.sourceTotal).evaluateAll(readNotebookCount),
        page.locator(ui.question).evaluate(readComposerCount, browserChatDom.turns),
    ]);
    return {
        master_matches: masters.length,
        master_state: masters.length === 1 ? (masters[0] ?? 'unknown') : ('unknown' as const),
        rows_checked: rows.filter((state) => state === 'checked').length,
        rows_unchecked: rows.filter((state) => state === 'unchecked').length,
        rows_mixed: rows.filter((state) => state === 'mixed').length,
        rows_unknown: rows.filter((state) => state === 'unknown').length,
        composer_count: composerCount,
        notebook_count: notebookCount,
    };
}

function sourceSelection(page: Page) {
    return waitForBrowserSources(() => observeSources(page), 12000);
}

function notebookGroups(page: Page, notebookId: string) {
    return sourceGroups(page.getByRole('checkbox', { name: ui.allSources, includeHidden: true }), () =>
        checkTarget(page, notebookId),
    );
}

function readInventory(page: Page, notebookId: string) {
    return sourceInventory(
        page.locator(ui.sources), () => observeSources(page), notebookGroups(page, notebookId),
        () => checkTarget(page, notebookId),
    );
}

export async function listBrowserSources(page: Page, notebookId: string) {
    await navigateNotebook(page, page.locator(ui.question), notebookId, {}, 'open');
    return (await readInventory(page, notebookId)).sources;
}

async function resolveSources(page: Page, notebookId: string, choice: SourceChoice) {
    const { sources, observed, disabled } = await readInventory(page, notebookId);
    const plan = resolveSourcePlan(sources, choice);
    const original = sources.filter(source => source.selected).map(source => source.id);
    const checkEnabled = (ids: string[]) => {
        if (ids.some(id => original.includes(id) !== plan.selected.includes(id)))
            throw new BrowserFailure('browser_sources_disabled');
    };
    checkEnabled(disabled);
    const snapshot = new Map(sources.map(source => [source.id, source]));
    const verifySnapshot = (entries: typeof sources) => {
        if (entries.length !== snapshot.size ||
            entries.some(source => !isDeepStrictEqual(source, snapshot.get(source.id))))
            throw new BrowserFailure('browser_sources_changed');
    };
    const verifyOriginal = async () => {
        const current = await readInventory(page, notebookId);
        checkEnabled(current.disabled);
        verifySnapshot(current.sources);
    };
    const verifyPersisted = async () => {
        // The original tab can show the restored checkboxes before NotebookLM saves them.
        // Keep it alive while an independent document reads the notebook in the same profile.
        checkTarget(page, notebookId);
        if (!page.context) throw new BrowserFailure('browser_sources_restore');
        const entries = await listBrowserSources(await page.context().newPage(), notebookId);
        checkTarget(page, notebookId);
        verifySnapshot(entries);
    };
    return { plan, original, observed, verifyOriginal, verifyPersisted };
}

async function linkedSources(page: Page, notebookId: string, expected: string[]) {
    const groups = notebookGroups(page, notebookId);
    let identity, selection, restored;
    try {
        identity = await sourceIdentityCheck(page.locator(ui.sources), expected, 12000, groups);
        selection = verifyBrowserSources(await observeSources(page));
    } finally {
        restored = await groups.restore();
    }
    identity.groups_opened = restored.opened;
    if (!restored.ok) {
        identity.matched = false;
        identity.reason = 'group_restore_failed';
    }
    return { identity, selection };
}

async function selectedSourceCount(page: Page): Promise<number> {
    const selection = await sourceSelection(page);
    if (selection.selected_sources === null) throw new BrowserFailure('browser_sources');
    return selection.selected_sources;
}

interface ComposerObservation {
    state: ComposerState;
    depth: number | null;
    index: number | null;
    candidate_count: number;
    controls: Array<{
        submit_class: boolean;
        submit_type: boolean;
        send_label: boolean;
        send_icon: boolean;
        stop_label: boolean;
        stop_icon: boolean;
        disabled: boolean;
    }>;
}

/** Find the nearest composer scope. Never search or click controls in the chat transcript. */
async function observeComposer(question: Locator): Promise<ComposerObservation> {
    const inspect = (element: HTMLElement, turnSelector: string): ComposerObservation => {
        const field = element as HTMLTextAreaElement;
        const inputReady = !field.disabled && !field.readOnly && field.getAttribute('aria-busy') !== 'true';
        const empty = field.value === '';
        const visible = (button: HTMLElement) => {
            const style = getComputedStyle(button);
            return button.getClientRects().length > 0 && style.visibility !== 'hidden' && style.display !== 'none';
        };
        const describe = (button: HTMLButtonElement, index: number) => {
            const label =
                button.getAttribute('aria-label') ??
                button.getAttribute('title') ??
                button.getAttribute('mattooltip') ??
                '';
            const material = button.querySelector('mat-icon');
            const svg = button.querySelector('svg');
            const icon = (
                material?.getAttribute('data-mat-icon-name') ??
                material?.getAttribute('svgicon') ??
                material?.textContent?.trim() ??
                svg?.getAttribute('data-icon') ??
                svg?.getAttribute('aria-label') ??
                ''
            ).trim();
            return {
                index,
                label,
                icon,
                visible: visible(button),
                submit_class: button.classList.contains('submit-button'),
                submit_type: button.getAttribute('type') === 'submit',
                send_label: /^(send|enviar)(?:\s|$)/i.test(label),
                send_icon: /^(arrow_upward|arrow_upward_alt|send|arrow_up|lucide-arrow-up)$/i.test(icon),
                stop_label: /^(stop|parar|interromper|cancelar)(?:\s|$)/i.test(label),
                stop_icon: /^(stop|stop_circle|square|cancel)$/i.test(icon),
                disabled: button.disabled || button.getAttribute('aria-disabled') === 'true',
            };
        };
        const observation: ComposerObservation = {
            state: {
                inputReady,
                placeholder: field.placeholder,
                inputEmpty: empty,
                buttonVisible: false,
                buttonLabel: '',
                icon: '',
                stopVisible: false,
            },
            depth: null,
            index: null,
            candidate_count: 0,
            controls: [],
        };
        let parent = field.parentElement;
        for (let depth = 1; parent && depth <= 10; depth++, parent = parent.parentElement) {
            if (parent.querySelector(turnSelector)) break;
            if (parent.querySelectorAll('textarea').length !== 1) break;
            const buttons = Array.from(parent.querySelectorAll<HTMLButtonElement>('button'), describe).filter(
                (item) => item.visible,
            );
            observation.controls = buttons.map((item) => ({
                submit_class: item.submit_class,
                submit_type: item.submit_type,
                send_label: item.send_label,
                send_icon: item.send_icon,
                stop_label: item.stop_label,
                stop_icon: item.stop_icon,
                disabled: item.disabled,
            }));
            const candidates = buttons.filter(
                (item) =>
                    item.submit_class ||
                    item.submit_type ||
                    item.send_label ||
                    item.send_icon ||
                    item.stop_label ||
                    item.stop_icon,
            );
            observation.candidate_count = candidates.length;
            observation.state.stopVisible = buttons.some((item) => item.stop_label || item.stop_icon);
            if (!candidates.length) continue;
            if (candidates.length !== 1) return observation;
            const candidate = candidates[0];
            if (!candidate) return observation;
            observation.depth = depth;
            observation.index = candidate.index;
            observation.state = {
                ...observation.state,
                buttonVisible: true,
                buttonLabel: candidate.label,
                icon: candidate.icon,
                buttonDisabled: candidate.disabled,
                submitControl: candidate.submit_class || candidate.submit_type,
            };
            return observation;
        }
        return observation;
    };
    return question.evaluate(inspect, browserChatDom.turns);
}

function composerDiagnostics(observation: ComposerObservation) {
    const { state } = observation;
    return {
        idle: state.inputEmpty === true && isComposerIdle(state),
        input_ready: state.inputReady,
        idle_placeholder: /^(faça uma pergunta|pergunte|ask a question|ask anything|ask or create)/i.test(
            state.placeholder,
        ),
        input_empty: state.inputEmpty,
        button_visible: state.buttonVisible,
        button_disabled: state.buttonDisabled ?? null,
        stop_visible: state.stopVisible,
        candidate_count: observation.candidate_count,
        scope_depth: observation.depth,
        controls: observation.controls,
    };
}

async function composerIdle(question: Locator): Promise<boolean> {
    const { state } = await observeComposer(question);
    return state.inputEmpty === true && isComposerIdle(state);
}

async function clickSend(
    question: Locator,
    page: Page,
    notebookId: string,
    verifyBeforeClick: () => Promise<void>,
): Promise<void> {
    const observation = await observeComposer(question);
    const { state, depth, index } = observation;
    if (!isComposerIdle(state) || state.inputEmpty || state.buttonDisabled || depth === null || index === null) {
        throw new BrowserFailure('browser_ui');
    }
    let scope = question;
    for (let i = 0; i < depth; i++) scope = scope.locator('xpath=..');
    const send = scope.locator('button').nth(index);
    // Recheck the live candidate before using its scoped locator.
    const confirmed = await observeComposer(question);
    if (
        confirmed.depth !== depth ||
        confirmed.index !== index ||
        confirmed.state.inputEmpty ||
        confirmed.state.buttonDisabled ||
        !isComposerIdle(confirmed.state) ||
        !(await send.isEnabled({ timeout: actionTimeout }))
    ) {
        throw new BrowserFailure('browser_ui');
    }
    await verifyBeforeClick();
    checkTarget(page, notebookId);
    await send.click({ timeout: actionTimeout });
}

/** The same DOM observation serves read-only diagnostics and final-answer capture. */
function inspectAnswer(answer: Locator, capture: boolean) {
    return answer.evaluate(inspectBrowserAnswer, { selectors: browserChatDom, capture });
}

type FinalTurn = {
    turns: BrowserTranscriptTurn[];
    snapshot: Awaited<ReturnType<typeof inspectAnswer>>;
};

async function copyFinalTurn(
    page: Page,
    notebookId: string,
    question: string,
    turn: FinalTurn,
    remainingMs: number,
): Promise<CopyResult & { mapping: CitationReport }> {
    const started = performance.now();
    const { latestAnswerIndex, latestUserMatches } = summarizeBrowserTranscript(turn.turns);
    if (latestAnswerIndex === null || !latestUserMatches || !turn.snapshot.complete)
        throw new BrowserFailure('browser_turn_correlation');
    const answer = page.locator(ui.answers).nth(latestAnswerIndex);
    const verify = async (before: boolean) => {
        checkTarget(page, notebookId);
        if (!isDeepStrictEqual(await observeTranscript(page, question), turn.turns))
            throw new BrowserFailure('browser_history_changed');
        const current = await inspectAnswer(answer, true);
        // A transient copied/checkmark icon can replace the button after a successful click.
        if (!before && !current.busy) {
            current.copy_control = turn.snapshot.copy_control;
            current.complete = turn.snapshot.complete;
        }
        if (!isDeepStrictEqual(current, turn.snapshot)) throw new BrowserFailure('browser_history_changed');
        checkTarget(page, notebookId);
    };
    await verify(true);
    const timeout = Math.min(3000, remainingMs - (performance.now() - started));
    if (timeout <= 0) throw new BrowserFailure('browser_timeout');
    const result = await answer.evaluate(copyResponseInPage, {
        selectors: browserChatDom,
        timeout,
        maxBytes: CONSULTATION_MAX_TRANSPORT_BYTES,
    });
    await verify(false);
    const budget = remainingMs - (performance.now() - started) - 800;
    const mapping = await inspectCitations(page, latestAnswerIndex, turn.snapshot.references, budget);
    if (turn.snapshot.references.length) await verify(false);
    return { ...result, mapping };
}

/** Read only the unique, complete final pair. Content alone cannot attribute an old turn. */
async function historicalTurn(page: Page, notebookId: string, expectedQuestion: string) {
    const composer = page.locator(ui.question);
    await uniqueVisible(composer);
    const capture = async () => {
        checkTarget(page, notebookId);
        if (!knownLayout(await readChatLayout(page)) || !(await composerIdle(composer)))
            throw new BrowserFailure('browser_history_unstable');
        const turns = await observeTranscript(page, expectedQuestion);
        const { matchingUsers, latestUserMatches, latestAnswerIndex, userTurns } = summarizeBrowserTranscript(turns);
        if (matchingUsers !== 1 || !latestUserMatches || latestAnswerIndex === null)
            throw new BrowserFailure('browser_turn_correlation');
        const candidate = page.locator(ui.answers).nth(latestAnswerIndex);
        if (
            !(await page
                .locator(ui.userTurns)
                .nth(userTurns - 1)
                .isVisible()) ||
            !(await candidate.isVisible())
        )
            throw new BrowserFailure('browser_turn_correlation');
        const snapshot = await inspectAnswer(candidate, true);
        checkTarget(page, notebookId);
        if (
            !snapshot.complete ||
            JSON.stringify(await observeTranscript(page, expectedQuestion)) !== JSON.stringify(turns)
        )
            throw new BrowserFailure('browser_history_unstable');
        if (Buffer.byteLength(JSON.stringify(snapshot)) > CONSULTATION_MAX_TRANSPORT_BYTES)
            throw new BrowserFailure('browser_limit');
        return { turns, snapshot };
    };
    const first = await capture();
    for (let i = 0; i < 2; i++) {
        await delay(500);
        if (JSON.stringify(first) !== JSON.stringify(await capture()))
            throw new BrowserFailure('browser_history_unstable');
    }
    return first;
}

export async function recoverBrowserTurn(
    page: Page,
    target: string,
    question: string,
    originalCode: string,
    confirm: () => Promise<boolean>,
) {
    const candidate = await historicalTurn(page, target, question);
    if (!(await confirm())) return;
    if (!isDeepStrictEqual(candidate, await historicalTurn(page, target, question)))
        throw new BrowserFailure('browser_history_changed');
    const copy = await copyFinalTurn(page, target, question, candidate, actionTimeout);
    const rendered = selectBrowserAnswer(candidate.snapshot, copy);
    return {
        status: 'success',
        partial: true,
        answer: rendered.answer,
        references: candidate.snapshot.references,
        browser_capture: {
            capture_version: 1,
            capture_integrity: 'LIMITED',
            response_complete: true,
            request_attribution: 'OPERATOR_CONFIRMED',
            original_code: originalCode,
            ...copy.mapping,
            code_blocks: candidate.snapshot.codeBlocks,
            native_markdown: rendered.native,
            format: rendered.format,
            ...('table' in rendered ? { table_repair: rendered.table } : {}),
            limitations: [...rendered.limitations, ...citationLimitations(copy.mapping)],
            unplaced_code_blocks: rendered.unplacedBlocks,
        },
    } as const;
}

/** Read-only check. No fresh-chat click, source changes, prompt, or query. */
export async function checkBrowserNotebook(
    page: Page,
    notebookId: string,
    historyPolicy: BrowserHistoryPolicy,
    expectedQuestion?: string,
    expectedSources?: string[],
    choice?: SourceChoice,
) {
    await page.goto('https://notebook.google.com/notebook/' + notebookId, {
        waitUntil: 'domcontentloaded',
        timeout: 30000,
    });
    checkTarget(page, notebookId);
    const question = page.locator(ui.question);
    await uniqueVisible(question);
    // A linked check needs the inventory, even when the user has only a subset checked.
    const linked = expectedSources ? await linkedSources(page, notebookId, expectedSources) : undefined;
    const identity = linked?.identity;
    const resolved = choice ? await resolveSources(page, notebookId, choice) : undefined;
    const [sourceDiagnostics, settled] = await Promise.all([
        resolved
            ? { ...resolved.observed, selected_sources: resolved.original.length, reason: 'verified_inventory' }
            : linked?.selection ?? sourceSelection(page),
        stableHistory(page, question, expectedQuestion !== undefined),
    ]);
    checkTarget(page, notebookId);
    const newChat = page.getByRole('button', { name: ui.newChat });
    const history = page.getByRole('button', { name: ui.history });
    const chatLayout = await readChatLayout(page);
    const observed = settled ?? (await observeHistory(question));
    const priorUserTurns = observed.userTurns;
    const priorAnswers = observed.answers;
    const previous =
        priorAnswers > 0 ? await inspectAnswer(page.locator(ui.answers).nth(priorAnswers - 1), false) : null;
    const composer = composerDiagnostics(await observeComposer(question));
    const details =
        expectedQuestion === undefined ? null : await observeTranscriptDetails(page, expectedQuestion, true);
    const transcript = details ? summarizeBrowserTranscript(details.turns) : null;
    const matchedAnswer =
        transcript && transcript.latestAnswerIndex !== null
            ? await inspectAnswer(page.locator(ui.answers).nth(transcript.latestAnswerIndex), false)
            : null;
    return {
        notebook_target_verified: true,
        history_policy: historyPolicy,
        prior_user_turns: priorUserTurns,
        prior_answers: priorAnswers,
        history_stable: settled !== null && knownLayout(chatLayout),
        chat_layout: chatLayout,
        chat_layout_known: knownLayout(chatLayout),
        draft_present: observed.draftPresent,
        previous_answer: previous
            ? {
                  body_present: previous.body_present,
                  copy_control: previous.copy_control,
                  complete: previous.complete,
                  final_content_present: previous.final_content_present,
                  thinking_components: previous.thinking_components,
                  code_blocks: previous.code_block_count,
                  mermaid_blocks: previous.mermaid_block_count,
                  citation_markers: previous.citation_marker_count,
              }
            : null,
        composer_idle: composer.idle,
        composer,
        selected_sources: sourceDiagnostics.selected_sources,
        source_selection: sourceDiagnostics,
        ...(resolved && choice ? { source_request: {
            mode: choice.sourceMode, requested_ids: resolved.plan.selected, requested_count: resolved.plan.selected.length,
        } } : {}),
        ...(identity ? { source_identity: identity } : {}),
        fresh_chat_control: await chatControl(newChat),
        clear_history_control: (await page.locator(ui.notebookSettings).count()) === 1,
        history_control: await chatControl(history),
        query_submitted: false,
        ...(transcript
            ? {
                  inspected_turn: {
                      matching_questions: transcript.matchingUsers,
                      latest_question_matches: transcript.latestUserMatches,
                      answers_after_latest_question: transcript.answersAfterLatestUser,
                      answer_body_present: matchedAnswer?.body_present ?? false,
                      answer_complete: matchedAnswer?.complete ?? false,
                      code_blocks: matchedAnswer?.code_block_count ?? 0,
                      mermaid_blocks: matchedAnswer?.mermaid_block_count ?? 0,
                      citation_markers: matchedAnswer?.citation_marker_count ?? 0,
                      request_attribution: 'NOT_VERIFIED',
                      question_structure: details?.latestQuestionStructure ?? null,
                      question_comparison: details?.latestQuestionComparison ?? null,
                  },
              }
            : {}),
    };
}

export function browserChat(
    page: Page,
    request: ConsultationRequest,
    historyPolicy: BrowserHistoryPolicy,
    allowClear?: () => boolean,
    automatic?: TrackClear,
    trackLength?: TrackLength,
    choice?: SourceChoice,
): BrowserChat & { readonly resolvedPlan: ConsultationRequest['sourcePlan'] } {
    if (choice && request.sourcePlan) throw new BrowserFailure('browser_sources');
    if (automatic && (historyPolicy !== 'fresh' || request.sourcePlan)) throw new BrowserFailure('browser_fresh_chat');
    if (request.sourcePlan && historyPolicy !== 'fresh') throw new BrowserFailure('browser_fresh_chat');
    let plan = request.sourcePlan;
    let resolved: Awaited<ReturnType<typeof resolveSources>> | undefined;
    let controls: ReturnType<typeof sourceControls> | undefined;
    const question = page.locator(ui.question);
    let preparedSourceCount = 0;
    let removal: Awaited<ReturnType<typeof historyBaseline>>['removal'];
    let route = '';
    let cleared = false;
    let baseline: BrowserHistoryObservation = { userTurns: 0, answers: 0, draftPresent: false };
    let transcriptBeforeClick: BrowserTranscriptTurn[] = [];
    let finalTurn: FinalTurn | undefined;
    let activeMatchingTurnObserved = false;
    let generatingPlaceholder: string | undefined;
    let divergentSignature = '';
    let divergentObservations = 0;
    const verifyPreparedHistory = async (): Promise<void> => {
        const [layout, input] = await Promise.all([readChatLayout(page), question.inputValue({ timeout: actionTimeout })]);
        if (!knownLayout(layout) || layout.user_turns !== baseline.userTurns || layout.answers !== baseline.answers) {
            throw new BrowserFailure('browser_history_changed');
        }
        if (!matchesBrowserInput(input, request.question)) {
            throw new BrowserFailure('browser_prompt_changed');
        }
    };
    const navigation: NavigationTimes = {};
    const historySamples: HistorySamples = {};
    const preparation: Partial<Record<PreparationStep, number>> = {};
    return {
        preparation,
        navigation,
        historySamples,
        get resolvedPlan() { return plan; },
        ...(plan || choice ? {
            async restoreSources() {
                const status = controls ? await controls.restore() : 'UNCHANGED';
                if (status === 'RESTORED' && resolved) {
                    try {
                        await resolved.verifyPersisted();
                    } catch {
                        // Never reapply a selection or resubmit on a mismatch or a failed read.
                        return 'CHECK_REQUIRED';
                    }
                }
                return status;
            },
        } : {}),
        async prepare() {
            const start = performance.now();
            let boundary = 0;
            const mark = (step: PreparationStep) => {
                const elapsed = Math.round(performance.now() - start);
                preparation[step] = elapsed - boundary;
                boundary = elapsed;
            };
            await navigateNotebook(page, question, request.notebookId, navigation, 'open');
            mark('navigate');
            // Resolve before saving settings or clearing history. A user selector never becomes
            // a linked SDK request and cannot grant permission to clear anything.
            resolved = choice ? await resolveSources(page, request.notebookId, choice) : undefined;
            const prepared = await historyBaseline(page, question, historyPolicy, request, mark, navigation,
                historySamples, allowClear, automatic, trackLength, resolved?.verifyOriginal);
            ({ baseline, cleared, route, removal } = prepared);
            if (resolved) {
                if (cleared) await resolved.verifyOriginal();
                plan = resolved.plan;
            }
            if (plan) controls = sourceControls(
                page.locator(ui.sources), plan, () => checkTarget(page, request.notebookId),
                () => observeSources(page), notebookGroups(page, request.notebookId), resolved?.original,
            );
            if (prepared.reloadedSources !== undefined) {
                preparedSourceCount = prepared.reloadedSources;
                if (verifyBrowserSources(await observeSources(page)).selected_sources !== preparedSourceCount)
                    throw new BrowserFailure('browser_sources');
            } else {
                preparedSourceCount = controls ? await controls.apply() : await selectedSourceCount(page);
            }
            if (prepared.priorSourceCount !== undefined && prepared.priorSourceCount !== preparedSourceCount)
                throw new BrowserFailure('browser_sources');
            checkTarget(page, request.notebookId);
            if (!(await composerIdle(question))) throw new BrowserFailure('browser_ui');
            mark('sources');
            await connectedApps(page, request, 'apply', () => checkTarget(page, request.notebookId));
            mark('apps');
            // Recheck immediately before filling; hydration must not silently change the anchor.
            const beforeFill = await observeHistory(question);
            if (beforeFill.draftPresent) throw new BrowserFailure('browser_draft_present');
            if (!sameTurnCounts(baseline, beforeFill)) throw new BrowserFailure('browser_history_changed');
            await question.fill(request.question, { timeout: actionTimeout });
            await verifyPreparedHistory();
            mark('fill');
            return preparedSourceCount;
        },
        async submit(beforeClick) {
            checkTarget(page, request.notebookId);
            if (!controls && (await selectedSourceCount(page)) !== preparedSourceCount)
                throw new BrowserFailure('browser_sources');
            await verifyPreparedHistory();
            checkTarget(page, request.notebookId);
            await connectedApps(page, request, 'verify', () => checkTarget(page, request.notebookId));
            await clickSend(question, page, request.notebookId, async () => {
                await verifyPreparedHistory();
                transcriptBeforeClick = await observeTranscript(page, request.question);
                const observed = summarizeBrowserTranscript(transcriptBeforeClick);
                if (observed.userTurns !== baseline.userTurns || observed.answers !== baseline.answers) {
                    throw new BrowserFailure('browser_history_changed');
                }
                if (controls) await controls.verify();
                await verifyPreparedHistory();
                checkTarget(page, request.notebookId);
                beforeClick?.();
            });
        },
        async copy(remainingMs) {
            if (!finalTurn) throw new BrowserFailure('browser_turn_correlation');
            const turn = finalTurn;
            finalTurn = undefined;
            return copyFinalTurn(page, request.notebookId, request.question, turn, remainingMs);
        },
        async waitForChange(timeoutMs) {
            // Wake on a generation signal changing, never infer success from a mutation.
            // Keep the bounded fallback for redraws, unchanged placeholders and slow turns.
            if (generatingPlaceholder === undefined) return delay(timeoutMs);
            await question.evaluate((input, args) => new Promise<void>(resolve => {
                if ((input as HTMLTextAreaElement).placeholder !== args.placeholder) return resolve();
                const finish = () => {
                    observer.disconnect();
                    clearTimeout(timer);
                    resolve();
                };
                const observer = new MutationObserver(finish);
                const timer = setTimeout(finish, args.timeoutMs);
                observer.observe(input, {
                    attributes: true, attributeFilter: ['placeholder', 'aria-busy', 'disabled', 'readonly'],
                });
            }), { placeholder: generatingPlaceholder, timeoutMs });
        },
        async snapshot(): Promise<BrowserSnapshot | null> {
            finalTurn = undefined;
            generatingPlaceholder = undefined;
            checkTarget(page, request.notebookId);
            const { state } = await observeComposer(question);
            if (isComposerGenerating(state)) {
                generatingPlaceholder = state.placeholder;
                divergentSignature = '';
                divergentObservations = 0;
                if (activeMatchingTurnObserved) return null;
            }
            if (!knownLayout(await readChatLayout(page))) return null;
            const transcript = await observeTranscript(page, request.question);
            const current = summarizeBrowserTranscript(transcript);
            const prior = summarizeBrowserTranscript(transcriptBeforeClick);
            const answers = page.locator(ui.answers);
            if (isComposerGenerating(state)) {
                // Hydration/reordering requires positive evidence of this question during generation.
                if (current.latestUserMatches && current.matchingUsers === prior.matchingUsers + 1) {
                    const candidate = current.latestAnswerIndex;
                    if (
                        current.answersAfterLatestUser === 0 ||
                        (candidate !== null && !(await inspectAnswer(answers.nth(candidate), false)).complete)
                    ) {
                        activeMatchingTurnObserved = true;
                    }
                }
                return null;
            }
            if (state.inputEmpty !== true || !isComposerIdle(state)) return null;
            const correlation = correlateBrowserTranscript(
                transcriptBeforeClick,
                transcript,
                activeMatchingTurnObserved,
            );
            if (correlation.answerIndex === null) {
                // Do not immediately fail a transient redraw.
                const signature = JSON.stringify(transcript);
                if (current.answers > 0 && signature !== JSON.stringify(transcriptBeforeClick)) {
                    divergentObservations = signature === divergentSignature ? divergentObservations + 1 : 1;
                    divergentSignature = signature;
                    if (divergentObservations >= 3) {
                        if (correlation.reason === 'question') throw new BrowserFailure('browser_turn_question');
                        if (correlation.reason === 'order') throw new BrowserFailure('browser_turn_order');
                        throw new BrowserFailure('browser_turn_newness');
                    }
                }
                return null;
            }
            divergentSignature = '';
            divergentObservations = 0;
            const snapshot = await inspectAnswer(answers.nth(correlation.answerIndex), true);
            const afterCapture = await observeTranscript(page, request.question);
            if (JSON.stringify(afterCapture) !== JSON.stringify(transcript)) return null;
            if (snapshot.complete) finalTurn = { turns: transcript, snapshot };
            return {
                answer: snapshot.answer,
                codeBlocks: snapshot.codeBlocks,
                codeDisplayTexts: snapshot.codeDisplayTexts,
                ...(snapshot.tableCells ? { tableCells: snapshot.tableCells } : {}),
                ...(snapshot.withoutCitations !== undefined ? { withoutCitations: snapshot.withoutCitations } : {}),
                references: snapshot.references,
                complete: snapshot.complete,
                history: {
                    policy: historyPolicy,
                    route,
                    ...(cleared ? { cleared: true } : {}),
                    ...removal,
                    previousUserTurns: baseline.userTurns,
                    previousAnswers: baseline.answers,
                },
            };
        },
    };
}
