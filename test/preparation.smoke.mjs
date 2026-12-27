import assert from 'node:assert/strict';
import test from 'node:test';
import { preparationGap } from './fixtures/preparation.mjs';
import { exercise } from './fixtures/offline.mjs';

for (const [port, fault, category, clears] of [
    ['cli', 'duplicateComposer', 'browser_ui', 0],
    ['cli', 'replaceDuringProbe', 'browser_history_changed', 0],
    ['mcp', 'draftDuringProbe', 'browser_draft_present', 0],
    ['cli', 'sourceDuringProbe', 'browser_sources', 0],
    ['cli', 'lateHistory', 'browser_fresh_chat', 1],
    ['mcp', 'lateSources', 'browser_sources', 1],
    ['mcp', 'sameDocument', 'browser_fresh_chat', 1],
    ['cli', 'wrongAfterLoad', 'browser_target', 1],
    ['mcp', 'replacedBeforeLoad', 'browser_draft_present', 1],
]) {
    test('H18 fresh blocks ' + fault + ' via ' + port, async t => {
        const { result, observed } = await exercise(t, {
            port, history: 'fresh', initial: 'default', fault, apps: { start: [true, true], documentMs: 135 },
        });
        assert.equal(result.category, category);
        assert.equal(result.before_submit, true);
        assert.deepEqual(observed.submits, []);
        assert.deepEqual(observed.apps.changes, []);
        assert.equal(observed.visits, 1 + clears);
        assert(!observed.events.includes('fill'));
        for (const action of ['clear', 'delete']) {
            assert.equal(observed.events.filter(e => e === action).length, clears);
        }
    });
}

test('H18 waits for both composers and reports disjoint phases for a single fresh turn', async t => {
    const { result, observed } = await exercise(t, {
        port: 'cli', history: 'fresh', initial: 'default', apps: { start: [true, true], hydrateMs: 410 },
    });
    const { prepare_ms: parts, timing_ms: time, history } = result.browser_capture;
    assert(history.cleared && history.emptyAfterReload);
    assert.equal(observed.visits, 2);
    assert.equal(observed.submits.length, 1);
    assert.equal(observed.submits[0].prior, 0);
    assert.deepEqual(observed.apps.sent, [[false, false]]);
    assert(parts.navigate >= 400 && parts.reload >= 400);
    assert(parts.baseline >= 1990 && parts.verify_empty >= 1990 && parts.wait_empty >= 490);
    const gap = preparationGap(parts, time.prepare, true);
    t.diagnostic('Outside the UI phases, in ms: ' + gap);
    assert.equal(preparationGap(parts, time.prepare + 14, true), gap + 14);
    assert.throws(() => preparationGap(parts, time.prepare - gap - 1, true));
    const { reload, ...missing } = parts;
    assert.throws(() => preparationGap(missing, time.prepare, true));
});

test('H18 MCP awaits the document even when the composer appears first, then observes late history', async t => {
    const { result, observed } = await exercise(t, {
        port: 'mcp', history: 'fresh', initial: 'default',
        apps: { start: [true, true], documentMs: 450, historyMs: 350 },
    });
    const { navigation_ms: visits, history, prepare_ms: phases } = result.browser_capture;
    assert(history.cleared && history.emptyAfterReload);
    assert.equal(history.clearedAnswers, 1);
    assert.equal(observed.visits, 2);
    assert.equal(observed.submits.length, 1);
    assert.equal(observed.submits[0].prior, 0);
    assert.deepEqual(observed.apps.sent, [[false, false]]);
    for (const [key, phase] of [['open', 'navigate'], ['reload', 'reload']]) {
        const s = visits[key];
        assert(s.dom >= 440 && s.commit >= 0 && s.composer >= 0);
        assert.equal(s.commit + s.dom + s.composer, s.total);
        assert(s.total <= phases[phase] + 1);
    }
    // The fixture starts its 350 ms timer at document readiness, before
    // the visibility check finishes. Measure from the actual insertion too.
    assert(visits.open.composer + phases.baseline >= 2325);
    assert(phases.baseline >= 1990 && phases.verify_empty >= 1990);
    assert(observed.stableBeforeClearMs >= 1990);
});

test('H18 a visible field skips polling and a delayed answer restarts the entire fresh window', async t => {
    const { result, observed } = await exercise(t, {
        port: 'cli', history: 'fresh', initial: 'default',
        apps: { start: [true, true], partialHistory: true },
    });
    const { history_samples: samples, prepare_ms: phases, history } = result.browser_capture;
    assert(history.cleared && history.emptyAfterReload);
    assert.equal(observed.visits, 2);
    assert.equal(observed.submits.length, 1);
    assert.equal(observed.submits[0].prior, 0);
    assert.equal(observed.events.filter(e => e === 'delete').length, 1);
    assert(observed.stableBeforeClearMs >= 1990);
    assert.deepEqual(Object.keys(samples).sort(), ['baseline', 'verify_empty', 'wait_empty']);
    for (const [key, s] of Object.entries(samples)) {
        assert(s.samples >= 3 && s.total_ms >= (key === 'wait_empty' ? 490 : 1990));
        assert(s.read_ms + s.probe_ms <= s.total_ms + 1);
        assert(s.total_ms <= phases[key] + 1);
    }
});
