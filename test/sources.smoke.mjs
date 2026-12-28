import test from 'node:test';
import assert from 'node:assert/strict';
import { exercise } from './fixtures/offline.mjs';

const items = [['a', 'Guia'], ['b', 'Plano de ação'], ['c', 'Guia'], ['d', 'Manual']];
const active = ['a', 'd'];
const sources = { items, active };
const selected = { sourceMode: 'selected', sourceIds: ['c'], sourceNames: ['Plano de ação'] };

for (const port of ['cli', 'mcp']) {
    test(port + ' lists IDs, titles and selection without interacting with chat', async t => {
        const { result, observed } = await exercise(t, { port, sources, command: 'sources' });
        assert.deepEqual(result.sources, items.map(([id, name]) => ({ id, name, selected: active.includes(id) })));
        assert.equal(result.total, 4);
        assert.equal(result.selected_count, 2);
        assert.equal(result.query_submitted, false);
        assert.deepEqual(observed.events, []);
        assert.deepEqual(observed.checked, active);
        assert.equal(observed.apps.opens, 0);
    });
    test(port + ' previews selected IDs without changing an empty selection or clearing history', async t => {
        const { result, observed } = await exercise(t, {
            port, sources: { items, active: [] }, history: 'fresh', command: 'check', permissions: selected,
        });
        assert.equal(result.status, 'ready');
        assert.equal(result.isolation.route, 'clear_history');
        assert.equal(result.observation.selected_sources, 0);
        assert.deepEqual(result.observation.source_request, { mode: 'selected', requested_count: 2, requested_ids: ['c', 'b'] });
        assert.equal(result.query_submitted, false);
        assert.deepEqual(observed.events, []);
        assert.deepEqual(observed.checked, []);
    });
    for (const [permissions, expected] of [
        [{ sourceMode: 'all' }, ['a', 'b', 'c', 'd']],
        [{ sourceMode: 'current' }, active],
        [selected, ['b', 'c']],
    ]) {
        const mode = permissions.sourceMode;
        const history = port === 'cli' ? 'continue' : 'fresh';
        test(port + ' ' + history + ' submits exactly once with ' + mode + ' and restores the original selection', async t => {
            const { result, observed } = await exercise(t, {
                port, sources, history, permissions, initial: 'default', requested: mode === 'selected' ? 'longer' : undefined,
            });
            const report = result.browser_capture.source_selection;
            assert.equal(report.mode, mode);
            assert.equal(report.verified, true);
            assert.deepEqual(report.selected_ids.toSorted(), expected);
            assert.equal(result.browser_capture.selected_source_count, expected.length);
            assert.equal(report.restoration, mode === 'current' ? 'UNCHANGED' : 'RESTORED');
            assert.deepEqual(observed.sentSources, expected);
            assert.deepEqual(observed.checked, active);
            assert.equal(observed.verificationAttempts, mode === 'current' ? 0 : 1);
            if (mode !== 'current') {
                assert.deepEqual(observed.persisted, active);
                assert.deepEqual(observed.verificationEvents, []);
            }
            assert.equal(observed.submits.length, 1);
            assert.equal(observed.visits, history === 'fresh' ? 2 : 1);
            assert.equal(observed.events.includes('delete'), history === 'fresh');
            assert.equal(observed.events.some(s => s.startsWith('toggle:')), mode !== 'current');
        });
    }
    test(port + ' keeps the answer but flags a different saved selection of equal size', async t => {
        const persisted = ['b', 'c'];
        const { result, observed } = await exercise(t, {
            port, sources: { ...sources, persisted }, history: 'continue', permissions: selected,
        });
        assert.equal(result.status, 'success');
        assert.equal(result.partial, true);
        assert.match(result.answer, /Resposta local/);
        assert.equal(result.browser_capture.source_selection.restoration, 'CHECK_REQUIRED');
        assert.deepEqual(observed.checked, active);
        assert.deepEqual(observed.persisted, persisted);
        assert.deepEqual(observed.verificationEvents, []);
        assert.equal(observed.submits.length, 1);
    });
}

test('a failed independent read flags the selection even on a pre-submit error', async t => {
    const { result, observed } = await exercise(t, {
        port: 'cli', sources: { ...sources, verifyUnavailable: true }, history: 'continue',
        permissions: { sourceMode: 'all' }, apps: { start: [true, true], fault: 'stuck' },
    });
    assert.equal(result.category, 'browser_external_sources');
    assert.equal(result.before_submit, true);
    assert.equal(result.check_sources, true);
    assert.deepEqual(observed.checked, active);
    assert.equal(observed.verificationAttempts, 1);
    assert.deepEqual(observed.submits, []);
});

for (const [port, permissions, options, category] of [
    ['cli', { sourceMode: 'selected', sourceNames: ['Guia'] }, {}, 'browser_source_ambiguous'],
    ['mcp', { sourceMode: 'selected', sourceIds: ['missing'] }, {}, 'browser_source_not_found'],
    ['cli', { sourceMode: 'current' }, { active: [] }, 'browser_sources_empty'],
    ['mcp', { sourceMode: 'all' }, { disabled: ['c'] }, 'browser_sources_disabled'],
    ['mcp', selected, { reload: ['a', 'c'] }, 'browser_sources_changed'],
    ['cli', selected, { drift: ['a', 'b'] }, 'browser_sources_ids'],
]) {
    test(port + ' blocks ' + category + ' before submission', async t => {
        const { result, observed } = await exercise(t, {
            port, sources: { ...sources, ...options }, history: options.drift ? 'continue' : 'fresh',
            permissions, failure: true, initial: 'default', requested: !options.reload && !options.drift ? 'longer' : undefined,
        });
        assert.equal(result.category, category);
        assert.equal(result.before_submit, true);
        assert.deepEqual(observed.submits, []);
        if (options.drift) {
            assert.equal(result.check_sources, true);
            assert.equal(observed.verificationAttempts, 0);
            assert.deepEqual(observed.checked, options.drift);
        } else if (options.reload) {
            assert.equal(result.history_clear, 'verified_empty');
            assert.deepEqual(observed.checked, options.reload);
            assert(!observed.events.includes('fill'));
        } else assert.deepEqual(observed.events, []);
    });
}
