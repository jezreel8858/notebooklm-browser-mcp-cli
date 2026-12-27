import assert from 'node:assert/strict';
import test from 'node:test';
import { exercise, question, sizes } from './fixtures/offline.mjs';

function scenario(port, history, initial, requested, fault) {
    test(['H16', port, history, initial, '=>', requested ?? 'omitted', fault].filter(Boolean).join(' '), async t => {
        const { result, observed } = await exercise(t, { port, history, initial, requested, fault });
        const { events, visits, submits, saved } = observed;
        assert.deepEqual(observed.apps.sent, fault ? [] : [[false, false]]);
        const count = name => events.filter(event => event === name).length;
        const changed = requested !== undefined && initial !== requested;
        const clear = history === 'fresh' && (!fault || fault === 'reset');
        assert.equal(count('delete'), Number(clear));
        assert.equal(count('clear'), Number(clear));
        assert.equal(visits, clear ? 2 : 1);
        if (fault) {
            assert.equal(result.status, 'error');
            assert.equal(result.category, 'browser_response_length');
            assert.equal(result.before_submit, true);
            assert.deepEqual(submits, []);
            assert(!events.includes('fill'));
            assert.equal(count('save'), Number(['stale', 'reset'].includes(fault)));
            if (fault === 'stale') assert.equal(result.response_length.state, 'saving');
            if (fault === 'reset') {
                assert.equal(result.history_clear, 'verified_empty');
                assert.equal(result.response_length.state, 'unverified');
            }
            return;
        }
        assert.equal(result.status, 'success');
        assert.equal(result.answer, 'Resposta local.');
        assert.equal(result.browser_capture.history.policy, history);
        assert.equal(result.browser_capture.selected_source_count, 1);
        assert.equal(saved, requested ?? initial);
        assert.deepEqual(submits, [{ length: saved, text: question, prior: Number(!clear) }]);
        assert.equal(count('copy'), 1);
        assert.equal(count('save'), Number(changed));
        assert.equal(count('select:' + requested), Number(changed));
        if (requested === undefined) {
            assert.equal(count('menu'), Number(clear));
            assert(!('response_length' in result.browser_capture));
        } else {
            assert.deepEqual(result.browser_capture.response_length, { requested, previous: initial, state: 'verified' });
            assert.equal(count('read:' + requested), 1 + Number(clear));
            assert(events.lastIndexOf('close') < events.indexOf('fill'));
            if (clear) assert(events.indexOf('close') < events.indexOf('delete'));
        }
    });
}

for (const [index, size] of sizes.entries()) {
    scenario('cli', index === 1 ? 'continue' : 'fresh', sizes[(index + 1) % 3], size);
    scenario('mcp', index === 1 ? 'fresh' : 'continue', sizes[(index + 2) % 3], size);
}
scenario('mcp', 'continue', 'longer', 'longer');
scenario('cli', 'continue', 'shorter', undefined);
scenario('mcp', 'fresh', 'longer', undefined);
for (const [index, fault] of ['stale', 'missing', 'duplicate', 'ambiguous', 'disabled', 'reset'].entries())
    scenario(index % 2 ? 'cli' : 'mcp', 'fresh', 'default', 'shorter', fault);
