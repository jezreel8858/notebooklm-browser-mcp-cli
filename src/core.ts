import { setTimeout as delay } from 'node:timers/promises';
import { CONSULTATION_MAX_TRANSPORT_BYTES, diagramType } from './contracts.ts';

import { citationLimitations, citationReport, type CitationReport } from './citations.ts';
import type { CopyResult } from './copy.ts';
import { compareMarkdown, reconcileTable, type CopyStatus } from './markdown.ts';

export type BrowserFailureCode =
    | 'browser_start'
    | 'browser_busy'
    | 'browser_auth'
    | 'browser_target'
    | 'browser_response_length'
    | 'browser_external_sources'
    | 'browser_fresh_chat'
    | 'browser_history_protected'
    | 'browser_history_unstable'
    | 'browser_draft_present'
    | 'browser_history_changed'
    | 'browser_prompt_changed'
    | 'browser_turn_correlation'
    | 'browser_turn_question'
    | 'browser_turn_order'
    | 'browser_turn_newness'
    | 'browser_chat_layout'
    | 'browser_sources'
    | 'browser_sources_ids'
    | 'browser_sources_master'
    | 'browser_sources_composer'
    | 'browser_sources_total'
    | 'browser_source_not_found'
    | 'browser_source_ambiguous'
    | 'browser_source_duplicate'
    | 'browser_sources_empty'
    | 'browser_sources_disabled'
    | 'browser_sources_changed'
    | 'browser_sources_restore'
    | 'browser_ui'
    | 'browser_timeout'
    | 'browser_limit';

export class BrowserFailure extends Error {
    readonly category: BrowserFailureCode;

    constructor(category: BrowserFailureCode) {
        super(category);
        this.category = category;
    }
}

export interface BrowserSnapshot {
    answer: string;
    codeBlocks: string[];
    codeDisplayTexts?: string[];
    withoutCitations?: string;
    tableCells?: Array<Array<Array<{ text: string; plain: string }>>>;
    history?: {
        policy: BrowserHistoryPolicy;
        route?: string;
        previousUserTurns: number;
        previousAnswers: number;
        cleared?: boolean;
        clearedUserTurns?: number;
        clearedAnswers?: number;
        confirmationObserved?: boolean;
        emptyAfterReload?: boolean;
    };
    references: Array<{ text: string; label: string | null }>;
    complete: boolean;
}

export type PreparationStep = 'navigate' | 'baseline' | 'preferences' | 'clear_history' | 'wait_empty' |
    'reload' | 'verify_empty' | 'verify_length' | 'sources' | 'apps' | 'fill';

export type NavigationTimes = Partial<Record<'open' | 'reload', {
    commit: number; dom: number; composer: number; total: number;
}>>;

export type HistorySamples = Partial<Record<'baseline' | 'wait_empty' | 'verify_empty', {
    samples: number; read_ms: number; probe_ms: number; total_ms: number;
}>>;

export interface BrowserChat {
    historySamples?: HistorySamples;
    navigation?: NavigationTimes;
    preparation?: Partial<Record<PreparationStep, number>>;
    restoreSources?: () => Promise<string>;
    prepare(): Promise<number>;
    /** Mark the attempt after the last UI guards, immediately before the irreversible click. */
    submit(beforeClick?: () => void): Promise<void>;
    snapshot(): Promise<BrowserSnapshot | null>;
    waitForChange?(timeoutMs: number): Promise<void>;
    copy?(remainingMs: number): Promise<CopyResult & { mapping?: CitationReport }>;
}

interface BrowserClock {
    now(): number;
    pause(ms: number): Promise<void>;
}

const realClock: BrowserClock = {
    now: () => performance.now(),
    pause: (ms) => delay(ms),
};

export type BrowserCheckboxState = 'checked' | 'unchecked' | 'mixed' | 'unknown';

export interface BrowserSourceObservation {
    master_matches: number;
    master_state: BrowserCheckboxState;
    rows_checked: number;
    rows_unchecked: number;
    rows_mixed: number;
    rows_unknown: number;
    composer_count: number | null;
    notebook_count: number | null;
}

export function verifyBrowserSources(observation: BrowserSourceObservation) {
    const {
        master_matches,
        master_state,
        rows_checked,
        rows_unchecked,
        rows_mixed,
        rows_unknown,
        composer_count,
        notebook_count,
    } = observation;
    const rows = rows_checked + rows_unchecked + rows_mixed + rows_unknown;
    const rejected = (reason: string) => ({ ...observation, selected_sources: null, reason });
    const accepted = (count: number, reason: string) => ({ ...observation, selected_sources: count, reason });
    if (master_matches > 1) return rejected('ambiguous_master');
    if (master_state === 'mixed' || master_state === 'unchecked' || rows_unchecked || rows_mixed) {
        return rejected('not_all_selected');
    }
    if (composer_count === 0 || notebook_count === 0) return rejected('empty_selection');
    if (
        (composer_count !== null && notebook_count !== null && composer_count !== notebook_count) ||
        (composer_count !== null && rows > composer_count) ||
        (notebook_count !== null && rows > notebook_count)
    ) {
        return rejected('count_mismatch');
    }
    // The composer reports selected sources. The independent notebook total or checked
    // master can establish all-selected even when source rows are collapsed or virtualized.
    if (composer_count !== null && composer_count > 0) {
        if (notebook_count === composer_count) return accepted(composer_count, 'selected_matches_total');
        if (master_matches === 1 && master_state === 'checked') return accepted(composer_count, 'master_and_composer');
    }
    if (master_matches === 1 && master_state === 'checked' && notebook_count !== null && notebook_count > 0) {
        return accepted(notebook_count, 'master_and_total');
    }
    if (rows_checked > 0 && rows_checked === rows) {
        if (notebook_count === rows) return accepted(rows, 'rows_match_total');
        if (notebook_count === null && master_matches === 1 && master_state === 'checked') {
            return accepted(rows, 'master_and_rows');
        }
    }
    return rejected('insufficient_evidence');
}

/** Bound readiness observation; never click a source control or retry the actual query. */
export async function waitForBrowserSources(
    read: () => Promise<BrowserSourceObservation>,
    timeoutMs: number,
    clock: BrowserClock = realClock,
) {
    const deadline = clock.now() + timeoutMs;
    let latest = verifyBrowserSources(await read());
    let previous = latest.selected_sources === null ? '' : JSON.stringify(latest);
    while (clock.now() < deadline) {
        // Two equal observations remain mandatory, even when the UI is already hydrated.
        await clock.pause(Math.min(previous ? 150 : 250, deadline - clock.now()));
        if (clock.now() >= deadline) break;
        latest = verifyBrowserSources(await read());
        const signature = latest.selected_sources === null ? '' : JSON.stringify(latest);
        if (signature && signature === previous && clock.now() < deadline) return latest;
        previous = signature;
    }
    return latest.selected_sources === null
        ? latest
        : { ...latest, selected_sources: null, reason: 'unstable_selection' };
}

export type BrowserHistoryPolicy = 'fresh' | 'continue';

export interface BrowserHistoryObservation {
    userTurns: number;
    answers: number;
    draftPresent: boolean;
    layoutKnown?: boolean;
}

export function sameTurnCounts(left: BrowserHistoryObservation, right: BrowserHistoryObservation): boolean {
    return (
        left.layoutKnown !== false &&
        right.layoutKnown !== false &&
        left.userTurns === right.userTurns &&
        left.answers === right.answers
    );
}

/** Counts must settle before we anchor a new query; no history content is returned. */
export async function waitForBrowserHistory(
    read: () => Promise<BrowserHistoryObservation>,
    timeoutMs: number,
    clock: BrowserClock = realClock,
    phase: 'initial' | 'continue' | 'after_clear' = 'initial',
    duringStability?: (state: BrowserHistoryObservation) => Promise<void>,
    waitForTurnChange?: (ms: number, state: BrowserHistoryObservation) => Promise<boolean>,
): Promise<BrowserHistoryObservation | null> {
    const deadline = clock.now() + timeoutMs;
    let previous: BrowserHistoryObservation | null = null;
    let stable = 0;
    while (clock.now() < deadline) {
        const state = await read();
        if (clock.now() >= deadline) break;
        if (previous && sameTurnCounts(previous, state) && previous.draftPresent === state.draftPresent) stable++;
        else stable = 1;
        if (stable >= 3 && state.layoutKnown !== false) return state;
        previous = state;
        // Preserve the original two-second horizon for destructive operations and
        // apparently empty pages. A confirmed clear is checked again after reload.
        const quick = phase === 'after_clear' ||
            (phase === 'continue' && state.userTurns > 0 && state.userTurns === state.answers);
        // Spend only idle time on preparation. Never shorten the interval between two samples
        // or leave background work running when we abort the operation.
        const next = Math.min(deadline, clock.now() + (quick ? 250 : 1000));
        if (phase === 'initial' && stable === 2 && !state.draftPresent && duringStability) {
            await duringStability(state);
        }
        // An initially empty notebook may still be hydrating. A new turn starts
        // a full observation window, never an early third vote for stability.
        const hydrating = !state.userTurns || state.userTurns !== state.answers;
        if (waitForTurnChange && phase === 'initial' && state.layoutKnown !== false &&
            !state.draftPresent && hydrating && next > clock.now() &&
            await waitForTurnChange(next - clock.now(), state)) {
            previous = null;
            stable = 0;
            continue;
        }
        const remaining = next - clock.now();
        if (remaining > 0) await clock.pause(remaining);
    }
    return null;
}

export function classifyNewTurn(baseline: BrowserHistoryObservation, current: BrowserHistoryObservation) {
    const users = current.userTurns - baseline.userTurns;
    const answers = current.answers - baseline.answers;
    if (users < 0 || users > 1 || answers < 0 || answers > 1) return 'divergent';
    return users === 1 && answers === 1 ? 'appended' : 'pending';
}

// A textarea exposes LF for both CRLF and CR. Every other character must match before the click.
export function matchesBrowserInput(value: string, question: string): boolean {
    return value === question.replace(/\r\n?/g, '\n');
}

export interface BrowserQuestionCandidate {
    kind: string;
    text: string;
}

/** Compare the whole question. Diagnostic output contains lengths/flags, never text. */
export function compareBrowserQuestion(expected: string, candidates: readonly BrowserQuestionCandidate[]) {
    const normalize = (value: string): string => value.normalize('NFC').replace(/\s+/g, ' ').trim();
    const wanted = normalize(expected);
    const comparisons = candidates.map(({ kind, text }) => {
        const observed = normalize(text);
        let prefix = 0;
        let suffix = 0;
        const shorter = Math.min(wanted.length, observed.length);
        while (prefix < shorter && wanted[prefix] === observed[prefix]) prefix++;
        while (suffix < shorter && wanted[wanted.length - 1 - suffix] === observed[observed.length - 1 - suffix]) {
            suffix++;
        }
        return {
            kind,
            chars: text.length,
            normalized_chars: observed.length,
            exact_match: text === expected,
            normalized_match: observed === wanted,
            common_prefix_chars: prefix,
            common_suffix_chars: suffix,
            prefix_only: observed.length < wanted.length && prefix === observed.length,
        };
    });
    return {
        expected_chars: expected.length,
        expected_normalized_chars: wanted.length,
        matchesQuestion: wanted.length > 0 && comparisons.some((candidate) => candidate.normalized_match),
        matching_variants: comparisons
            .filter((candidate) => candidate.normalized_match)
            .map((candidate) => candidate.kind),
        candidates: comparisons,
    };
}

export interface BrowserTranscriptTurn {
    role: 'user' | 'answer';
    matchesQuestion: boolean;
}

/** Project rendered turn order; this is not a provider conversation ID. */
export function summarizeBrowserTranscript(turns: readonly BrowserTranscriptTurn[]) {
    let lastUser = -1;
    let userTurns = 0;
    let answers = 0;
    let matchingUsers = 0;
    for (const [index, turn] of turns.entries()) {
        if (turn.role === 'user') {
            lastUser = index;
            userTurns++;
            if (turn.matchesQuestion) matchingUsers++;
        } else {
            answers++;
        }
    }
    const after = lastUser === -1 ? [] : turns.slice(lastUser + 1);
    return {
        userTurns,
        answers,
        matchingUsers,
        latestUserMatches: lastUser !== -1 && turns[lastUser]?.matchesQuestion === true,
        answersAfterLatestUser: after.length,
        latestAnswerIndex: lastUser !== -1 && after.length === 1 ? answers - 1 : null,
    };
}

export function correlateBrowserTranscript(
    before: readonly BrowserTranscriptTurn[],
    after: readonly BrowserTranscriptTurn[],
    activeMatchingTurnObserved: boolean,
) {
    const baseline = summarizeBrowserTranscript(before);
    const current = summarizeBrowserTranscript(after);
    const newMatch = current.matchingUsers === baseline.matchingUsers + 1;
    const exactAppend =
        after.length === before.length + 2 &&
        before.every((turn, index) => {
            const next = after[index];
            return next?.role === turn.role && next.matchesQuestion === turn.matchesQuestion;
        }) &&
        after[before.length]?.role === 'user' &&
        after[before.length + 1]?.role === 'answer';
    if (!current.latestUserMatches) return { answerIndex: null, reason: 'question' as const };
    if (current.answersAfterLatestUser !== 1) return { answerIndex: null, reason: 'order' as const };
    if (!newMatch || (!exactAppend && !activeMatchingTurnObserved)) {
        return { answerIndex: null, reason: 'newness' as const };
    }
    return { answerIndex: current.latestAnswerIndex, reason: 'matched' as const };
}

export function parseBrowserHistory(value: string | undefined): BrowserHistoryPolicy {
    if (value === undefined || value === 'fresh') return 'fresh';
    if (value === 'continue') return 'continue';
    throw new Error('CONSULT_BROWSER_HISTORY deve ser fresh ou continue.');
}

export function parseBrowserHeadless(value: string | undefined): boolean {
    if (value === undefined || value === 'true') return true;
    if (value === 'false') return false;
    throw new Error('CONSULT_BROWSER_HEADLESS deve ser true ou false.');
}

export interface ComposerState {
    inputReady: boolean;
    placeholder: string;
    buttonVisible: boolean;
    buttonLabel: string;
    icon: string;
    stopVisible: boolean;
    buttonDisabled?: boolean;
    inputEmpty?: boolean;
    submitControl?: boolean;
}

/** A disabled, identified send control is normal when the composer is empty. */
export function isComposerIdle(state: ComposerState): boolean {
    const idlePlaceholder = /^(faça uma pergunta|pergunte|ask a question|ask anything|ask or create)/i.test(
        state.placeholder,
    );
    const sendRecognized =
        /^(arrow_upward|arrow_upward_alt|send|arrow_up|lucide-arrow-up)$/i.test(state.icon) ||
        /^(send|enviar)(?:\s|$)/i.test(state.buttonLabel);
    const knownControl = state.submitControl === true && idlePlaceholder;
    return (
        state.inputReady &&
        state.buttonVisible &&
        !state.stopVisible &&
        !/^(respondendo|responding|gerando|generating|thinking|pensando)(?:\s|[.…]|$)/i.test(state.placeholder) &&
        !/stop|parar|interromper|cancel/i.test(state.buttonLabel) &&
        !/^(stop|stop_circle|square|cancel)$/i.test(state.icon) &&
        (sendRecognized || knownControl)
    );
}

/** Positive generation signal; an unrecognized button or disabled input alone is insufficient. */
export function isComposerGenerating(state: ComposerState): boolean {
    return (
        state.stopVisible ||
        /^(respondendo|responding|gerando|generating|thinking|pensando)(?:\s|[.…]|$)/i.test(state.placeholder) ||
        /^(stop|parar|interromper|cancelar)(?:\s|$)/i.test(state.buttonLabel) ||
        /^(stop|stop_circle|square|cancel)$/i.test(state.icon)
    );
}

function fencedBlock(code: string): string {
    let longest = 2;
    for (const match of code.matchAll(/`+/g)) longest = Math.max(longest, match[0].length);
    const fence = '`'.repeat(longest + 1);
    const language = diagramType(code) !== null ? 'mermaid' : '';
    return fence + language + '\n' + code + (code.endsWith('\n') ? '' : '\n') + fence;
}

/** Preserve all rendered prose; restore code fences from the original pre/code text without using the OS clipboard. */
export function renderBrowserAnswer(snapshot: BrowserSnapshot) {
    let cursor = 0;
    let answer = '';
    const unplaced: string[] = [];
    for (const [index, code] of snapshot.codeBlocks.entries()) {
        if (!code.trim()) {
            if (snapshot.codeDisplayTexts?.[index]?.trim()) unplaced.push(fencedBlock(code));
            continue;
        }
        const displayed = snapshot.codeDisplayTexts?.[index] ?? code;
        const offset = displayed ? snapshot.answer.indexOf(displayed, cursor) : -1;
        if (offset < 0 || snapshot.answer.indexOf(displayed, offset + displayed.length) >= 0) {
            unplaced.push(fencedBlock(code));
            continue;
        }
        answer += snapshot.answer.slice(cursor, offset) + '\n\n' + fencedBlock(code) + '\n\n';
        cursor = offset + displayed.length;
    }
    answer += snapshot.answer.slice(cursor);
    if (unplaced.length) answer += '\n\n' + unplaced.join('\n\n');
    return { answer, unplacedBlocks: unplaced.length };
}

/** Stability alone is not completion. Require a positive, answer-scoped UI completion signal. */
/** One native write per stable turn. The DOM remains independent evidence and a bounded fallback. */
export function selectBrowserAnswer(snapshot: BrowserSnapshot, copied?: CopyResult) {
    let status: CopyStatus = copied?.status ?? 'NOT_CHECKED';
    if (copied?.status === 'COPIED') {
        const comparison = compareMarkdown(copied.text, snapshot);
        if (comparison !== 'MISMATCH') {
            return {
                answer: copied.text,
                format: 'native_markdown',
                native: status,
                limited: false,
                unplacedBlocks: 0,
                limitations: comparison === 'DOM_REFERENCES'
                    ? ['Native copy omits citation markers. See references captured from the visible answer.']
                    : [],
            };
        }
        const repaired = reconcileTable(copied.text, snapshot);
        if (repaired) {
            return {
                answer: repaired.text,
                format: 'repaired_markdown',
                native: status,
                limited: !repaired.verified,
                unplacedBlocks: 0,
                table: {
                    escaped_pipes: repaired.repairs,
                    verified_against_dom: repaired.verified,
                    original_markdown: copied.text,
                },
                limitations: [
                    'Escaped literal pipes in inline table code. See table_repair for the original Markdown.',
                    ...(!repaired.verified ? ['The UI truncated cells. Recovered content is not fully verified.'] : []),
                    ...(repaired.result === 'DOM_REFERENCES' ? ['Native copy omits citation markers. See references captured from the visible answer.'] : []),
                ],
            };
        }
        status = 'MISMATCH';
    }
    const rendered = renderBrowserAnswer(snapshot);
    return {
        ...rendered,
        format: 'rendered_markdown',
        native: status,
        limited: rendered.unplacedBlocks > 0 || status !== 'NOT_CHECKED',
        limitations: status === 'NOT_CHECKED'
            ? ['Native Markdown was not checked.']
            : ['Native copy unavailable or inconsistent with the visible answer. Returning the DOM fallback.'],
    };
}

export async function queryBrowserChat(
    chat: BrowserChat,
    timeoutMs: number,
    clock: BrowserClock = realClock,
    beforeSubmit?: () => void,
) {
    const started = clock.now();
    const deadline = started + timeoutMs;
    const checkDeadline = (): void => {
        if (clock.now() >= deadline) throw new BrowserFailure('browser_timeout');
    };
    const selectedSources = await chat.prepare();
    checkDeadline();
    if (!Number.isSafeInteger(selectedSources) || selectedSources < 1) {
        throw new BrowserFailure('browser_sources');
    }
    // Exactly one submit attempt. No retries even if the click or subsequent observation fails.
    const sending = clock.now();
    await chat.submit(() => {
        checkDeadline();
        beforeSubmit?.();
    });
    const submitted = clock.now();
    let previous = '';
    let stable = 0;
    let ready = submitted;
    while (clock.now() < deadline) {
        const snapshot = await chat.snapshot();
        checkDeadline();
        const signature = snapshot ? JSON.stringify(snapshot) : '';
        if (signature && Buffer.byteLength(signature) > CONSULTATION_MAX_TRANSPORT_BYTES) {
            throw new BrowserFailure('browser_limit');
        }
        if (snapshot?.complete && snapshot.answer.trim()) {
            stable = signature === previous ? stable + 1 : 1;
            if (stable === 1) ready = clock.now();
            previous = signature;
            if (stable >= 3) {
                const confirmed = clock.now();
                const copy = await chat.copy?.(deadline - confirmed);
                checkDeadline();
                const rendered = selectBrowserAnswer(snapshot, copy);
                const mapping = copy?.mapping ?? citationReport(snapshot.references);
                checkDeadline();
                const captured = clock.now();
                return {
                    status: 'success',
                    // Operational success is distinct from native format and semantic verification.
                    partial: rendered.limited,
                    answer: rendered.answer,
                    references: snapshot.references,
                    browser_capture: {
                        format: rendered.format,
                        ...('table' in rendered ? { table_repair: rendered.table } : {}),
                        capture_version: 1,
                        response_complete: true,
                        capture_integrity: rendered.limited ? 'LIMITED' : 'NO_DETECTED_LOSS',
                        unplaced_code_blocks: rendered.unplacedBlocks,
                        native_markdown: rendered.native,
                        selected_source_count: selectedSources,
                        ...(chat.navigation ? { navigation_ms: { ...chat.navigation } } : {}),
                        ...(chat.historySamples ? { history_samples: { ...chat.historySamples } } : {}),
                        ...(chat.preparation ? { prepare_ms: { ...chat.preparation } } : {}),
                        timing_ms: {
                            prepare: Math.round(sending - started),
                            submit: Math.round(submitted - sending),
                            wait_for_answer: Math.round(ready - submitted),
                            stabilize: Math.round(confirmed - ready),
                            capture: Math.round(captured - confirmed),
                            total: Math.round(captured - started),
                        },
                        ...(chat.restoreSources
                            ? {
                                  preparation_ms: Math.round(sending - started),
                                  response_ms: Math.round(clock.now() - sending),
                                  total_ms: Math.round(clock.now() - started),
                              }
                            : {}),
                        ...mapping,
                        code_blocks: snapshot.codeBlocks,
                        ...(snapshot.history ? { history: snapshot.history } : {}),
                        limitations: [
                            ...rendered.limitations,
                            ...citationLimitations(mapping),
                            ...(rendered.unplacedBlocks
                                ? ['Some code blocks were appended without a verified position.']
                                : []),
                            ...(snapshot.history?.policy === 'continue'
                                ? ['Existing conversation history may influence this response.']
                                : []),
                        ],
                    },
                };
            }
        } else {
            stable = 0;
            previous = '';
        }
        // Incomplete turns keep a bounded cadence. Shorter sampling is only
        // allowed after the answer-scoped completion signal. Changes reset it.
        const remaining = deadline - clock.now();
        if (remaining <= 0) break;
        const interval = Math.min(stable ? 250 : 1000, remaining);
        if (!snapshot && chat.waitForChange) await chat.waitForChange(interval);
        else await clock.pause(interval);
    }
    throw new BrowserFailure('browser_timeout');
}
