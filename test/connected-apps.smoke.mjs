import assert from 'node:assert/strict';
import test from 'node:test';
import { exercise, question } from './fixtures/offline.mjs';

function scenario(port, history, permissions, start, options = {}) {
    const expected = [permissions.webSearch === true, permissions.googleDrive === true];
    const apps = { start, ...options };
    const name = ['H17', port, history, JSON.stringify(permissions), options.fault ?? options.label ?? ''].join(' ');
    test(name, async t => {
        const { result, observed } = await exercise(t, {
            port, history, initial: 'default', requested: options.length, apps, permissions,
        });
        const { events, submits, visits, apps: { changes, sent, opens } } = observed;
        assert(!events.includes('wrong'));
        if (options.fault) {
            assert.equal(result.status, 'error');
            assert.equal(result.category, 'browser_external_sources');
            assert.equal(result.before_submit, true);
            assert.deepEqual(submits, []);
            assert.deepEqual(sent, []);
            assert(!events.includes('delete'));
            assert(!events.includes('save'));
            assert.equal(events.includes('fill'), options.fault === 'drift');
            // Drift happens after fill, hence after the two initial switches were turned off.
            const expectedChanges = { stuck: [[0, false]], drift: [[0, false], [1, false]] };
            assert.deepEqual(changes, expectedChanges[options.fault] ?? []);
            return;
        }
        assert.equal(result.status, 'success');
        assert.equal(result.answer, 'Resposta local.');
        assert.equal(result.browser_capture.selected_source_count, 1);
        assert.deepEqual(result.browser_capture.external_sources, {
            web_search: expected[0], google_drive: expected[1], state: 'verified',
        });
        assert.deepEqual(sent, [expected]);
        assert.deepEqual(submits, [{
            text: question, length: options.length ?? 'default', prior: Number(history === 'continue'),
        }]);
        assert.equal(visits, history === 'continue' ? 1 : 2);
        assert.equal(events.includes('delete'), history === 'fresh');
        assert(opens >= 2 + Number(history === 'fresh'));
        if (options.hydratePanel) assert.equal(opens, 2 + Number(history === 'fresh'));
        const required = expected.flatMap((value, index) => value === start[index] ? [] : [[index, value]]);
        required.sort((a, b) => Number(a[1]) - Number(b[1]));
        assert.deepEqual(changes, required);
    });
}

for (const port of ['cli', 'mcp']) {
    scenario(port, 'fresh', {}, [true, true]);
    scenario(port, 'continue', { webSearch: true }, [false, true], { reversed: true });
    scenario(port, 'fresh', { googleDrive: true }, [true, false], { autoClose: true, length: 'longer' });
    scenario(port, 'continue', { webSearch: true, googleDrive: true }, [false, false]);
}
scenario('cli', 'continue', {}, [false, false], { label: 'already off' });
scenario('cli', 'continue', {}, [false, false], { label: 'late switches', hydratePanel: true });
scenario('mcp', 'fresh', {}, [true, true], { label: 'late switches', hydratePanel: true });
scenario('mcp', 'continue', { webSearch: false, googleDrive: false }, [true, true]);
for (const [index, fault] of ['trigger', 'spoof', 'duplicate', 'missing', 'unknown', 'disabled', 'stuck', 'drift'].entries()) {
    const history = ['stuck', 'drift'].includes(fault) ? 'continue' : 'fresh';
    scenario(index % 2 ? 'mcp' : 'cli', history, {}, [true, true], { fault });
}
