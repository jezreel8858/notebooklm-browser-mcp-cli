import assert from 'node:assert/strict';
import test from 'node:test';
import {
    BrowserFailure, queryBrowserChat, waitForBrowserHistory, waitForBrowserSources,
    type BrowserSnapshot, type BrowserSourceObservation,
} from '../src/core.ts';

function stopwatch() {
    let elapsed = 0;
    const waits: number[] = [];
    return {
        waits,
        now: () => elapsed,
        pause: async (ms: number) => {
            assert(ms > 0);
            waits.push(ms);
            elapsed += ms;
        },
    };
}

const complete = (answer: string): BrowserSnapshot => ({ answer, complete: true, codeBlocks: [], references: [] });
const history = { userTurns: 1, answers: 1, draftPresent: false };
const sources: BrowserSourceObservation = {
    master_matches: 1, master_state: 'checked', rows_checked: 3, rows_unchecked: 0,
    rows_mixed: 0, rows_unknown: 0, composer_count: 3, notebook_count: 3,
};

test('H18 keeps the full hydration horizon before deletion and for apparently empty notebooks', async () => {
    for (const phase of ['initial', 'continue', 'after_clear'] as const) {
        for (const populated of [true, false]) {
            const clock = stopwatch();
            const state = populated ? history : { ...history, answers: 0, userTurns: 0 };
            assert.deepEqual(await waitForBrowserHistory(async () => state, 5000, clock, phase), state);
            const fast = phase === 'after_clear' || (populated && phase === 'continue');
            assert.deepEqual(clock.waits, fast ? [250, 250] : [1000, 1000]);
        }
    }
    const clock = stopwatch();
    const observed = await waitForBrowserHistory(async () => clock.now() < 1500
        ? { ...history, userTurns: 0, answers: 0 } : history, 5000, clock, 'continue');
    assert.deepEqual(observed, history);
    assert.equal(clock.now(), 2500);
});

test('H18 preparation uses only spare time and still requires the final history sample', async () => {
    for (const work of [350, 1200]) {
        const clock = stopwatch();
        const samples: number[] = [];
        const result = await waitForBrowserHistory(async () => {
            samples.push(clock.now());
            return history;
        }, 5000, clock, 'initial', async () => { await clock.pause(work); });
        assert.deepEqual(result, history);
        assert.deepEqual(samples, [0, 1000, 1000 + Math.max(1000, work)]);
    }
    const clock = stopwatch();
    const late = await waitForBrowserHistory(async () => history, 2000, clock, 'initial',
        async () => { await clock.pause(1200); });
    assert.equal(late, null);
    for (const phase of ['initial', 'after_clear', 'continue'] as const) {
        const draft = { ...history, draftPresent: true };
        assert.deepEqual(await waitForBrowserHistory(async () => draft, 5000, clock, phase,
            async () => assert.fail('must not probe')), draft);
    }
});

test('H18 requires two consistent source reads, never sleeps past the remaining time', async () => {
    const clock = stopwatch();
    const read = async () => clock.now() < 100 ? { ...sources, composer_count: 2 } : sources;
    assert.equal((await waitForBrowserSources(read, 1000, clock)).selected_sources, 3);
    assert.deepEqual(clock.waits, [250, 150]);
    const failed = await waitForBrowserSources(read, 75, clock);
    assert.equal(failed.selected_sources, null);
    assert.equal(clock.now(), 475);
});

test('H18 a changed or interrupted answer restarts the three complete observations', async () => {
    const clock = stopwatch();
    let copies = 0;
    const snapshots = [complete('provisória'), complete('provisória'), null,
        complete('título'), complete('inteira'), complete('inteira'), complete('inteira')];
    const result = await queryBrowserChat({
        prepare: async () => 3,
        submit: async () => {},
        snapshot: async () => snapshots.shift() ?? null,
        copy: async () => { copies++; return { status: 'COPIED', method: 'writeText', text: 'inteira' }; },
    }, 5000, clock);
    assert.equal(result.answer, 'inteira');
    assert.equal(copies, 1);
    assert.equal(snapshots.length, 0);
    assert.deepEqual(clock.waits, [250, 250, 1000, 250, 250, 250]);
    assert.equal(result.browser_capture.timing_ms.wait_for_answer, 1750);
    assert.equal(result.browser_capture.timing_ms.stabilize, 500);
});

test('H18 a long generation and a wakeup require fresh evidence, with the cost accounted by phase', async () => {
    const clock = stopwatch();
    let sends = 0, wakes = 0;
    const result = await queryBrowserChat({
        prepare: async () => { await clock.pause(200); return 3; },
        submit: async () => { sends++; await clock.pause(90); },
        waitForChange: async ms => { wakes++; await clock.pause(ms); },
        snapshot: async () => clock.now() < 61290 ? null : complete('ok'),
        copy: async () => { await clock.pause(30); return { status: 'COPIED', method: 'writeText', text: 'ok' }; },
    }, 90000, clock);
    assert.equal(wakes, 61);
    assert.equal(sends, 1);
    assert.deepEqual(result.browser_capture.timing_ms, {
        prepare: 200, submit: 90, wait_for_answer: 61000, stabilize: 500, capture: 30, total: 61820,
    });
});

test('H18 reaching the deadline mid-stabilization never copies or retries', async () => {
    const clock = stopwatch();
    let attempts = 0;
    await assert.rejects(queryBrowserChat({
        prepare: async () => 3,
        submit: async () => { attempts++; },
        snapshot: async () => complete('parece completa'),
        copy: async () => assert.fail('unexpected copy'),
    }, 360, clock), (e: unknown) => e instanceof BrowserFailure && e.category === 'browser_timeout');
    assert.deepEqual(clock.waits, [250, 110]);
    assert.equal(attempts, 1);
});

test('H18 a newly mounted turn starts a full two-second window without polling one second late', async () => {
    const clock = stopwatch();
    const samples: number[] = [];
    const empty = { ...history, answers: 0, userTurns: 0 };
    const result = await waitForBrowserHistory(async () => {
        samples.push(clock.now());
        return clock.now() < 350 ? empty : history;
    }, 5000, clock, 'initial', undefined, async ms => {
        assert.equal(ms, 1000);
        await clock.pause(350);
        return true;
    });
    assert.deepEqual(result, history);
    assert.deepEqual(samples, [0, 350, 1350, 2350]);
});

test('H18 early empty reads cannot shorten fresh, even if a turn appeared only briefly', async () => {
    const clock = stopwatch();
    const empty = { ...history, answers: 0, userTurns: 0 };
    let armed = true;
    const result = await waitForBrowserHistory(async () => empty, 5000, clock, 'initial', undefined, async () => {
        await clock.pause(100);
        const triggered = armed;
        armed = false;
        return triggered;
    });
    assert.deepEqual(result, empty);
    assert.equal(clock.now(), 2100);
});

test('H18 an incomplete turn wakes immediately but never counts as a stable pair', async () => {
    for (const partial of [{ ...history, userTurns: 0 }, { ...history, answers: 0 }]) {
        const clock = stopwatch();
        const samples: number[] = [];
        const result = await waitForBrowserHistory(async () => {
            samples.push(clock.now());
            return clock.now() < 400 ? partial : history;
        }, 5000, clock, 'initial', undefined, async (ms, state) => {
            assert.deepEqual(state, partial);
            assert.equal(ms, 1000);
            await clock.pause(400);
            return true;
        });
        assert.deepEqual(result, history);
        assert.deepEqual(samples, [0, 400, 1400, 2400]);
    }
});
