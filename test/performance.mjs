// H18. A new offline process and disposable Chrome for every sample, including MCP discovery.
import assert from 'node:assert/strict';
import { preparationGap } from './fixtures/preparation.mjs';
import { exercise, question } from './fixtures/offline.mjs';

const rounds = Number(process.argv[2] ?? 3);
const modelMs = Number(process.argv[3] ?? 0);
const hydrateMs = Number(process.argv[5] ?? 0);
const documentMs = Number(process.argv[6] ?? 0);
const historyMs = Number(process.argv[7] ?? 0);
assert([documentMs, historyMs].every(ms => Number.isInteger(ms) && ms >= 0 && ms <= 1500));
assert(!historyMs || process.argv[4]?.startsWith('fresh'));
assert(Number.isInteger(hydrateMs) && hydrateMs >= 0 && hydrateMs <= 3000);
assert(Number.isInteger(rounds) && rounds > 0 && rounds <= 30);
assert(Number.isInteger(modelMs) && modelMs >= 0 && modelMs <= 65000);
const scenarios = [['cli', 'continue'], ['mcp', 'fresh'], ['cli', 'fresh'], ['mcp', 'continue']];
const selected = process.argv[4] ?? 'all';
assert(['all', 'continue', 'fresh', 'fresh-default'].includes(selected));
for (let n = 0; n < rounds; ++n) {
    for (const [port, history] of [...scenarios.slice(n % 4), ...scenarios.slice(0, n % 4)]) {
        if (selected !== 'all' && selected.split('-')[0] !== history) continue;
        const cleanup = [];
        const t = { after: f => cleanup.push(f), diagnostic() {} };
        const fresh = history === 'fresh';
        const changeLength = fresh && selected !== 'fresh-default';
        try {
            const start = performance.now();
            const { result, observed } = await exercise(t, {
                port, history, initial: 'default', requested: changeLength ? 'longer' : undefined,
                apps: { start: [true, true], modelMs, hydrateMs, documentMs, historyMs },
            });
            const elapsed = Math.round(performance.now() - start);
            assert.equal(result.status, 'success');
            assert.equal(result.answer, 'Resposta local.');
            assert.deepEqual(observed.apps.sent, [[false, false]]);
            assert.deepEqual(observed.submits, [{ text: question, length: changeLength ? 'longer' : 'default', prior: fresh ? 0 : 1 }]);
            for (const [event, count] of Object.entries({ send: 1, copy: 1, delete: +fresh, save: +changeLength })) {
                assert.equal(observed.events.filter(e => e === event).length, count, event);
            }
            assert.equal(observed.visits, fresh ? 2 : 1);
            const { launchMs, activeMs, sentAt, readyAt, copiedAt, mountedAt } = observed.probe;
            const prepareMs = Math.round(sentAt - mountedAt);
            const simulatedMs = Math.round(readyAt - sentAt);
            const captureMs = Math.round(copiedAt - readyAt);
            assert(simulatedMs >= modelMs - 5 && prepareMs > 0 && captureMs > 0);
            const capture = result.browser_capture;
            const timing = capture.timing_ms;
            if (timing) {
                const sum = keys => keys.reduce((n, key) => n + timing[key], 0);
                assert(Object.values(timing).every(v => Number.isInteger(v) && v >= 0));
                assert(Math.abs(sum(['prepare','submit','wait_for_answer','stabilize','capture']) - timing.total) <= 3);
                assert(timing.query_total >= timing.total && timing.query_total <= elapsed + 1);
                assert(timing.wait_for_answer + timing.submit >= simulatedMs - 10);
            }
            const preparationGapMs = capture.prepare_ms
                ? preparationGap(capture.prepare_ms, timing.prepare, fresh) : undefined;
            const navigation = capture.navigation_ms;
            if (navigation) {
                assert.deepEqual(Object.keys(navigation).sort(), fresh ? ['open', 'reload'] : ['open']);
                for (const [key, t] of Object.entries(navigation)) {
                    assert(Object.values(t).every(ms => Number.isSafeInteger(ms) && ms >= 0));
                    assert.equal(t.commit + t.dom + t.composer, t.total);
                    assert(t.total <= capture.prepare_ms[key === 'open' ? 'navigate' : key] + 1);
                }
            }
            console.log(JSON.stringify({ navigation, historySamples: capture.history_samples, documentMs, historyMs,
                phases: capture.prepare_ms, preparationGapMs, hydrateMs, round: n + 1, port, history, changeLength, modelMs, elapsed, launchMs, activeMs,
                prepareMs, simulatedMs, captureMs, overheadMs: elapsed - simulatedMs,
                residualMs: elapsed - activeMs - launchMs,
                timings: capture.timing_ms, requests: observed.requests, sends: observed.submits.length }));
        } finally {
            for (const done of cleanup) done();
        }
    }
}
