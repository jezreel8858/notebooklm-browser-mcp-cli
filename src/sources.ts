import { setTimeout as wait } from 'node:timers/promises';
import { BrowserFailure, type BrowserSourceObservation } from './core.ts';
import { sameIds, validId, type BrowserSourcePlan, type SourceChoice } from './contracts.ts';
import { browserChatDom } from './dom.ts';
import { sourceRows, type sourceGroups } from './groups.ts';

interface Rows {
    evaluateAll<T, A>(fn: (elements: HTMLElement[], arg: A) => T, arg: A): Promise<T>;
}

type Change = { available: string[]; selected: string[]; before: string[] } | null;

type Groups = ReturnType<typeof sourceGroups>;

function incomplete(observed: Awaited<ReturnType<typeof scanRows>>, count: number) {
    return (
        observed === 'rows_missing' ||
        (typeof observed !== 'string' && 'ids' in observed && observed.ids.length < count)
    );
}

/** Serialized into the page. Never identify a source by position, filename or a checkbox count. */
async function scanRows(
    initial: HTMLElement[],
    { change, selector, budgetMs = 10000, titles = false, turns }: {
        change: Change; selector: string; budgetMs?: number; titles?: boolean; turns: string;
    },
) {
    const viewport = initial[0]?.closest<HTMLElement>('cdk-virtual-scroll-viewport, .cdk-virtual-scroll-viewport');
    const top = viewport?.scrollTop ?? 0;
    const pause = () => new Promise((resolve) => setTimeout(resolve, 70));
    const seen = new Map<string, boolean>();
    const names = new Map<string, string | null>();
    const disabled = new Set<string>();
    const available = new Set(change?.available);
    const desired = new Set(change?.selected);
    const before = new Set(change?.before);
    const deadline = performance.now() + Math.min(budgetMs, 10000);
    const explicit = '[data-source-id],[source-id],[data-source-uuid]';
    const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
    function identify(row: HTMLElement) {
        const identifiers = new Set<string>();
        const nodes = [row, ...row.querySelectorAll<HTMLElement>(explicit)];
        // A component may wrap the legacy row. Never borrow an ID shared
        // with another row or with a separate group checkbox.
        const owner = row.parentElement?.closest<HTMLElement>(explicit);
        if (
            owner &&
            row.matches('.single-source-container') &&
            owner.querySelectorAll('.single-source-container').length === 1 &&
            [...owner.querySelectorAll('input[type=checkbox],[role=checkbox]')].every((box) => row.contains(box))
        )
            nodes.push(owner);
        for (const node of nodes) {
            for (const key of ['data-source-id', 'source-id', 'data-source-uuid']) {
                const id = node.getAttribute(key);
                if (id) identifiers.add(id);
            }
        }
        // Only complete UUIDs on the row or its checkbox, never a label or title.
        for (const node of [row, ...row.querySelectorAll('input[type=checkbox],[role=checkbox]')]) {
            for (const key of ['id', 'data-id', 'value']) {
                const id = node.getAttribute(key)?.replace(/^source-/i, '');
                if (id && uuid.test(id)) identifiers.add(id);
            }
        }
        // In grouped sources the menu trigger can be the only element carrying the source UUID.
        for (const button of row.querySelectorAll('button[data-testid="source-item-more-button"]')) {
            const prefix = 'source-item-more-button-';
            if (!button.id.startsWith(prefix)) continue;
            const id = button.id.slice(prefix.length);
            if (uuid.test(id)) identifiers.add(id);
        }
        for (const link of row.querySelectorAll<HTMLAnchorElement>('a[href]')) {
            const url = new URL(link.href, document.baseURI);
            if (url.origin === location.origin) {
                for (const key of ['sourceId', 'source_id'])
                    for (const id of url.searchParams.getAll(key)) identifiers.add(id);
            }
        }
        if (identifiers.size === 1) identifiers.delete('');
        return identifiers;
    }
    const scroll = async (offset: number) => {
        if (!viewport || viewport.scrollTop === offset) return;
        viewport.scrollTop = offset;
        await pause();
    };
    try {
        if (viewport) await scroll(0);
        for (;;) {
            const rows = viewport ? [...viewport.querySelectorAll<HTMLElement>(selector)] : initial;
            if (!rows.length) return 'rows_missing' as const;
            if (performance.now() > deadline) return 'scan_timeout' as const;
            const frame = new Set<string>();
            for (const row of rows) {
                if (row.closest(turns + ', [data-testid="chat-message-text"], .message-text-content, thinking-chain-view'))
                    return 'id_ambiguous' as const;
                const identifiers = identify(row);
                if (identifiers.size > 1) return 'id_ambiguous' as const;
                const [id] = identifiers;
                if (!id) {
                    const missing_ids = rows.filter((item) => !identify(item).size).length;
                    return { reason: 'id_missing' as const, frame_rows: rows.length, missing_ids };
                }
                if (frame.has(id)) return 'id_duplicate' as const;
                if (change && !available.has(id)) return 'inventory_mismatch' as const;
                frame.add(id);
                if (titles) {
                    const labels = row.querySelectorAll('.source-title, [data-testid="source-title"]');
                    const title = labels.length === 1 ? labels[0] : undefined;
                    const value = (title?.getAttribute('aria-label') || title?.textContent || '').trim();
                    const name = value && value.length <= 512 ? value : null;
                    if (names.has(id) && names.get(id) !== name) return 'inventory_unstable' as const;
                    names.set(id, name);
                }
                const native = row.querySelectorAll<HTMLInputElement>('input[type=checkbox]');
                const boxes = native.length ? native : row.querySelectorAll<HTMLElement>('[role=checkbox]');
                const box = boxes[0];
                if (!box || boxes.length !== 1 || !box.isConnected) return 'checkbox_unavailable' as const;
                const aria = box.getAttribute('aria-checked');
                const checked =
                    box instanceof HTMLInputElement
                        ? box.indeterminate
                            ? null
                            : box.checked
                        : aria === 'true'
                          ? true
                          : aria === 'false'
                            ? false
                            : null;
                if (checked === null || (seen.has(id) && seen.get(id) !== checked)) return 'checkbox_unstable' as const;
                const locked = box.matches(':disabled') || !!box.closest('[aria-disabled=true]');
                if (locked) disabled.add(id);
                if (change && !seen.has(id) && checked !== before.has(id)) return 'checkbox_unstable' as const;
                if (change && checked !== desired.has(id)) {
                    if (seen.has(id) || locked)
                        return 'checkbox_unavailable' as const;
                    box.click();
                    seen.set(id, !checked);
                } else seen.set(id, checked);
            }
            if (!viewport || viewport.scrollTop + viewport.clientHeight >= viewport.scrollHeight - 1) break;
            const previous = viewport.scrollTop;
            await scroll(previous + Math.max(1, Math.floor(viewport.clientHeight * 0.75)));
            if (viewport.scrollTop <= previous) return 'scroll_stalled' as const;
        }
        return {
            ids: [...seen.keys()],
            selected: [...seen].filter(([, v]) => v).map(([id]) => id),
            names: [...names.values()],
            disabled: [...disabled],
        };
    } finally {
        await scroll(top);
    }
}

const scanOptions = { selector: sourceRows, turns: browserChatDom.turns };

export interface SourceEntry {
    id: string;
    name: string | null;
    selected: boolean;
}

/** Resolve names once. Every subsequent click and comparison uses source IDs. */
export function resolveSourcePlan(sources: SourceEntry[], choice: SourceChoice): BrowserSourcePlan {
    const available = sources.map(source => source.id);
    const selected: string[] = [];
    switch (choice.sourceMode) {
        case 'current':
            selected.push(...sources.filter(source => source.selected).map(source => source.id));
            break;
        case 'all':
            selected.push(...available);
            break;
        case 'selected':
            for (const id of choice.sourceIds ?? []) {
                if (!available.includes(id)) throw new BrowserFailure('browser_source_not_found');
                selected.push(id);
            }
            for (const name of choice.sourceNames ?? []) {
                const matches = sources.filter(source => source.name === name);
                if (!matches.length) throw new BrowserFailure('browser_source_not_found');
                if (matches.length !== 1) throw new BrowserFailure('browser_source_ambiguous');
                selected.push(matches[0]!.id);
            }
    }
    if (!selected.length) throw new BrowserFailure('browser_sources_empty');
    if (new Set(selected).size !== selected.length) throw new BrowserFailure('browser_source_duplicate');
    return { available, selected, temporary: [] };
}

function consistentCounts(observed: BrowserSourceObservation, total: number, selected: number) {
    const all = total > 0 && total === selected;
    const masterMatches = all
        ? observed.master_state === 'checked'
        : (selected > 0 && observed.master_state === 'mixed') || observed.master_state === 'unchecked';
    if (observed.master_matches > 1 || (observed.master_matches === 1 && !masterMatches))
        return 'browser_sources_master';
    if (observed.composer_count !== null && observed.composer_count !== selected)
        return 'browser_sources_composer';
    if (observed.notebook_count !== null && observed.notebook_count !== total)
        return 'browser_sources_total';
    return undefined;
}

/** Independent total + two matching scans. Never assume that a rendered frame is the entire notebook. */
export async function sourceInventory(
    rows: Rows,
    counts: () => Promise<BrowserSourceObservation>,
    groups: Groups,
    assertTarget: () => void,
    timeoutMs = 12000,
) {
    const deadline = performance.now() + timeoutMs;
    let last: string | undefined;
    try {
        do {
            assertTarget();
            const scan = await rows.evaluateAll(scanRows, {
                ...scanOptions, titles: true, change: null, budgetMs: deadline - performance.now(),
            });
            const observed = await counts();
            assertTarget();
            const total = observed.notebook_count ??
                (observed.master_matches === 1 && observed.master_state === 'checked' ? observed.composer_count : null);
            if (total !== null && total > 1200) throw new BrowserFailure('browser_limit');
            const data = scan === 'rows_missing' && total === 0
                ? { ids: [], selected: [], names: [], disabled: [] }
                : typeof scan === 'string' || !scan.ids ? undefined : scan;
            if (total !== null && data && data.ids.every(validId) &&
                !consistentCounts(observed, data.ids.length, data.selected.length) && data.ids.length === total) {
                const selected = new Set(data.selected);
                const sources: SourceEntry[] = data.ids.map((id, index) => ({
                    id, name: data.names[index] ?? null, selected: selected.has(id),
                }));
                const signature = JSON.stringify([sources, data.disabled]);
                if (signature === last) return { sources, observed, disabled: data.disabled };
                last = signature;
            } else {
                last = undefined;
                if (total === null || incomplete(scan, total)) await groups.expand();
            }
            await wait(150);
        } while (performance.now() < deadline);
        throw new BrowserFailure('browser_sources');
    } finally {
        if (!(await groups.restore()).ok) throw new BrowserFailure('browser_sources_restore');
        assertTarget();
    }
}

export type SourceIdentity = {
    inventory_count: number;
    observed_count: number | null;
    matched: boolean;
    reason?:
        | Extract<Awaited<ReturnType<typeof scanRows>>, string>
        | 'id_missing'
        | 'inventory_unstable'
        | 'count_mismatch'
        | 'group_restore_failed';
    groups_opened?: number | null;
    frame_rows?: number;
    missing_ids?: number;
};

/** Re-read only the DOM while the list loads. Counts alone never establish identity. */
export async function sourceIdentityCheck(
    rows: Rows,
    expected: string[],
    timeoutMs = 0,
    groups?: Groups,
): Promise<SourceIdentity> {
    const deadline = performance.now() + timeoutMs;
    const inventory_count = expected.length;
    let matchedOnce = false;
    for (;;) {
        const budgetMs = timeoutMs ? Math.max(0, deadline - performance.now()) : 10000;
        const observed = await rows.evaluateAll(scanRows, { change: null, budgetMs, ...scanOptions });
        const ids = typeof observed === 'string' ? undefined : observed.ids;
        const observed_count = ids?.length ?? null;
        const matched = !!ids && inventory_count > 0 && sameIds(ids, expected);
        const remaining = deadline - performance.now();
        if (matched && (!timeoutMs || (matchedOnce && remaining > 0)))
            return { inventory_count, observed_count, matched };
        if (remaining <= 250 || !inventory_count) {
            const failure = { inventory_count, observed_count, matched: false };
            if (typeof observed === 'string') return { ...failure, reason: observed };
            if (observed.reason) {
                const { reason, frame_rows, missing_ids } = observed;
                return { ...failure, reason, frame_rows, missing_ids };
            }
            const reason = matched
                ? 'inventory_unstable'
                : observed_count !== inventory_count
                  ? 'count_mismatch'
                  : 'inventory_mismatch';
            return { ...failure, reason };
        }
        if (incomplete(observed, inventory_count)) await groups?.expand();
        matchedOnce = matched;
        await wait(250);
    }
}

export function sourceControls(
    rows: Rows,
    plan: BrowserSourcePlan,
    assertTarget: () => void,
    counts: () => Promise<BrowserSourceObservation>,
    groups?: Groups,
    expectedSelection?: string[],
) {
    let original: string[] | undefined;
    let touched = false;
    const fail = (): never => {
        throw new BrowserFailure('browser_sources');
    };
    async function scan(change: Change = null) {
        assertTarget();
        const current = await rows.evaluateAll(scanRows, { change, ...scanOptions });
        assertTarget();
        if (!original && !change && incomplete(current, plan.available.length)) await groups?.expand();
        if (typeof current === 'string' || !current.ids || !sameIds(current.ids, plan.available)) return fail();
        return current.selected;
    }
    async function verify() {
        const selected = await scan();
        const observed = await counts();
        if (!selected.length || !sameIds(selected, plan.selected)) throw new BrowserFailure('browser_sources_ids');
        // A binary "select all" stays unchecked for a subset. Only the individual IDs prove which subset.
        const failure = consistentCounts(observed, plan.available.length, selected.length);
        if (failure) throw new BrowserFailure(failure);
        return selected.length;
    }
    async function stable(read: () => Promise<string[]>) {
        const deadline = performance.now() + 12000;
        let last: string[] | undefined;
        let failure: BrowserFailure | undefined;
        do {
            try {
                const next = await read();
                if (last && sameIds(last, next)) return next;
                last = next;
                failure = undefined;
            } catch (error) {
                if (!(error instanceof BrowserFailure) || !error.category.startsWith('browser_sources')) throw error;
                failure = error;
                last = undefined;
            }
            await wait(150);
        } while (performance.now() < deadline);
        if (failure) throw failure;
        return fail();
    }
    async function restoreSelection() {
        if (!touched || !original) return 'UNCHANGED';
        try {
            const current = await scan();
            if (sameIds(current, original)) return 'RESTORED';
            if (!sameIds(current, plan.selected)) return 'CHECK_REQUIRED';
            await scan({ available: plan.available, selected: original, before: current });
            return sameIds(await stable(() => scan()), original) ? 'RESTORED' : 'CHECK_REQUIRED';
        } catch {
            return 'CHECK_REQUIRED';
        }
    }
    return {
        async apply() {
            original = await stable(() => scan());
            if (expectedSelection && !sameIds(original, expectedSelection))
                throw new BrowserFailure('browser_sources_changed');
            if (!sameIds(original, plan.selected)) {
                touched = true;
                await scan({ available: plan.available, selected: plan.selected, before: original });
            }
            await stable(async () => {
                await verify();
                return plan.selected;
            });
            return plan.selected.length;
        },
        verify,
        async restore() {
            const status = await restoreSelection();
            if (groups && !(await groups.restore()).ok) return 'CHECK_REQUIRED';
            return status;
        },
    };
}
