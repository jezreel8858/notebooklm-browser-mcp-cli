import assert from 'node:assert/strict';

// The outer interval also covers dispatch, the await boundary and the final guards.
// Scheduling can delay the caller. Report that gap separately from the UI phases.
export function preparationGap(parts, total, cleared) {
    const common = ['navigate', 'baseline', 'preferences', 'verify_empty', 'verify_length', 'sources', 'apps', 'fill'];
    if (cleared) common.push('clear_history', 'wait_empty', 'reload');
    assert.deepEqual(Object.keys(parts).sort(), common.sort());
    const values = Object.values(parts);
    assert(values.every(ms => Number.isSafeInteger(ms) && ms >= 0));
    const gap = total - values.reduce((a, b) => a + b, 0);
    assert(Number.isSafeInteger(gap) && gap >= 0, 'Preparation phases exceed outer interval');
    return gap;
}
