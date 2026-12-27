import type { BrowserSnapshot } from './core.ts';
import { browserChatDom as dom } from './dom.ts';
import type { Page } from './ui.ts';
import { sourceRows } from './groups.ts';
import { setTimeout as delay } from 'node:timers/promises';

type Link = {
    marker: string;
    source: string | null;
    reference_indices: number[];
    passage?: string;
    status: 'UNAVAILABLE' | 'AMBIGUOUS' | 'UI_VERIFIED';
};

export interface CitationReport {
    citation_mapping: 'NOT_APPLICABLE' | 'NOT_CHECKED' | 'PARTIAL' | 'UI_VERIFIED';
    citations: Link[];
}

export function groupCitations(refs: BrowserSnapshot['references']) {
    const groups = new Map<string, Link>();
    refs.forEach(({ text, label }, index) => {
        const marker = text.trim();
        const match = /^(\d+):\s*(\S.*)$/u.exec(label?.trim() ?? '');
        const source = match && match[1] === marker ? match[2]!.trim() : null;
        const prior = groups.get(marker);
        if (prior) {
            prior.reference_indices.push(index);
            if (prior.source !== source) {
                prior.status = 'AMBIGUOUS';
                prior.source = null;
            }
        } else {
            groups.set(marker, { marker, source, reference_indices: [index], status: 'UNAVAILABLE' });
        }
    });
    return [...groups.values()];
}

export function citationReport(refs: BrowserSnapshot['references'], links?: Link[]): CitationReport {
    const citations = links ?? groupCitations(refs);
    return {
        citations,
        citation_mapping: !refs.length ? 'NOT_APPLICABLE'
            : !links ? 'NOT_CHECKED'
            : citations.length && citations.every(c => c.status === 'UI_VERIFIED') ? 'UI_VERIFIED' : 'PARTIAL',
    };
}

export function citationLimitations(mapping: CitationReport) {
    switch (mapping.citation_mapping) {
        case 'UI_VERIFIED': return ['Citation numbers match source titles and UI previews. Claim support was not assessed.'];
        case 'NOT_APPLICABLE': return [];
        case 'NOT_CHECKED': return ['Citation previews were not checked.'];
        case 'PARTIAL': return ['Some citation previews could not be verified. Claim support was not assessed.'];
    }
}

/** One native preview per distinct number, scoped to a stable final turn. Never click a marker or follow a link. */
export async function inspectCitations(
    page: Page, answerIndex: number, refs: BrowserSnapshot['references'], remaining: number,
) {
    if (!refs.length) return citationReport(refs);
    const groups = groupCitations(refs);
    const deadline = performance.now() + Math.min(remaining, 18000);
    const left = () => Math.floor(deadline - performance.now());
    let bytes = 0;
    try {
        const sources = await page.locator(sourceRows).evaluateAll((rows, turns) => rows.map(r => {
            if (r.closest(turns + ', [hidden], [role="dialog"], thinking-chain-view')) return '';
            const title = r.querySelector('.source-title');
            return (title?.getAttribute('aria-label') ?? title?.textContent ?? '').trim();
        }), dom.turns);
        const answer = page.locator(dom.answer).nth(answerIndex);
        const candidates = answer.locator('button.citation-marker[aria-haspopup="dialog"][panelclass="citation-tooltip-panel"]');
        const choices = await candidates.evaluateAll((els, selectors) => els.map((e, i) => {
            if (!e.closest(selectors.body) || e.closest(selectors.thinking + ',[hidden],pre,code') ||
                !e.getClientRects().length || getComputedStyle(e).visibility !== 'visible') return null;
            return { i, marker: e.innerText.trim(), label: e.getAttribute('aria-label') ??
                e.querySelector('span[aria-label]')?.getAttribute('aria-label') };
        }), dom);
        const popup = page.locator('.cdk-overlay-pane.citation-tooltip-panel:visible');
        const reset = async () => {
            if (left() < 200) return false;
            const composer = page.locator('textarea.query-box-input');
            // A tall preview can cover the middle of the composer. Never force a hover through it.
            const position = await composer.evaluateAll(els => {
                const el = els[0];
                if (!el || els.length !== 1) return;
                const box = el.getBoundingClientRect();
                for (const dx of [0.5, 0.06, 0.94]) for (const dy of [0.5, 0.85, 0.15]) {
                    const x = Math.floor(box.width * dx), y = Math.floor(box.height * dy);
                    if (document.elementFromPoint(box.left + el.clientLeft + x, box.top + el.clientTop + y) === el)
                        return { x, y, left: box.left + el.clientLeft + x, top: box.top + el.clientTop + y };
                }
                return undefined;
            });
            if (!position || left() < 150) return false;
            // Move off the marker without scrolling the composer. Recheck the
            // hit target after the move, since a floating panel can shift.
            if (page.mouse) {
                await page.mouse.move(position.left, position.top);
                if (!(await composer.evaluateAll(els => els.length === 1 && !!els[0]?.matches(':hover'))))
                    return false;
            } else {
                await composer.hover({ position: { x: position.x, y: position.y }, timeout: Math.min(left(), 900) });
            }
            const until = performance.now() + 1200;
            while (await popup.count()) {
                if (left() < 150 || performance.now() >= until) return false;
                await delay(16);
            }
            return true;
        };
        let hovered = false;
        for (const group of groups) {
            if (left() < 650) break;
            if (!group.source || group.status === 'AMBIGUOUS') continue;
            const titles = sources.filter(name => name === group.source);
            if (titles.length !== 1) {
                if (titles.length > 1) group.status = 'AMBIGUOUS';
                continue;
            }
            const ref = refs[group.reference_indices[0]!]!;
            const targets = choices.filter(c => c?.marker === group.marker && c.label === ref.label);
            // Long answers can place a marker behind the sticky composer. Try at most two occurrences.
            for (const choice of new Set([targets[0], targets.at(-1)])) {
                if (!choice || group.passage || left() < 650) break;
                const trigger = candidates.nth(choice.i);
                if (!(await reset())) break;
                await trigger.evaluateAll(els => {
                    els[0]?.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
                });
                if (left() < 450 || await popup.count()) break;
                try {
                    await trigger.hover({ timeout: Math.min(left(), 1400) });
                } catch { continue; }
                hovered = true;
                const until = performance.now() + 1800;
                let previous: string | undefined;
                // Read immediately on hover. An absent preview is cheap to retry.
                // A valid passage still needs two observations at least 90 ms apart.
                let pause = 0;
                while (left() > 150 && performance.now() < until) {
                    if (pause) await delay(pause);
                    pause = 16;
                    const views = await popup.evaluateAll(els => els.map(el => {
                        const titles = el.querySelectorAll<HTMLElement>('.citation-tooltip-title');
                        const texts = el.querySelectorAll<HTMLElement>('.citation-tooltip-text');
                        if (el.closest('thinking-chain-view,.to-user-container,.from-user-container') ||
                            titles.length !== 1 || texts.length !== 1) return null;
                        if (![titles[0]!, texts[0]!].every(e =>
                            e.getClientRects().length && getComputedStyle(e).visibility === 'visible')) return null;
                        return { title: titles[0]!.innerText.trim(), text: texts[0]!.innerText.trim() };
                    }));
                    if (views.length > 1) { group.status = 'AMBIGUOUS'; break; }
                    const view = views[0];
                    if (!view?.text || view.title !== group.source) { previous = undefined; continue; }
                    if (previous === view.text) {
                        const matched = await trigger.evaluateAll((els, r) => {
                            const e = els[0];
                            return els.length === 1 && e?.matches(':hover') && e.innerText.trim() === r.text.trim() &&
                                (e.getAttribute('aria-label') ?? e.querySelector('span[aria-label]')?.getAttribute('aria-label')) === r.label;
                        }, ref);
                        bytes += Buffer.byteLength(view.text);
                        if (matched && bytes <= 256 * 1024) {
                            group.status = 'UI_VERIFIED';
                            group.passage = view.text;
                        }
                        break;
                    }
                    previous = view.text;
                    pause = 90;
                }
                if (group.status === 'AMBIGUOUS') break;
            }
        }
        if (hovered) await reset();
    } catch {
        // A missing preview never causes resubmission. The caller revalidates the turn and notebook.
    }
    return citationReport(refs, groups);
}
