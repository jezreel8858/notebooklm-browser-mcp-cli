import assert from 'node:assert/strict';
import test from 'node:test';
import { eligible, supportedNpm } from '../scripts/eligibility.mjs';

const head = 'a'.repeat(40);
const push = {
    repo: 'jezreel8858/notebooklm-browser-mcp-cli', event: 'push', ref: 'refs/tags/v0.1.2',
    created: true, version: '0.1.2', head, trigger: head, tag: head, remote: head, onMain: true,
};
const dispatch = { ...push, event: 'workflow_dispatch', operation: 'dry-run' };

test('publication requires a new matching stable tag or explicit dispatch on that tag', () => {
    assert.equal(eligible(push), 'publish');
    assert.equal(eligible(dispatch), 'dry-run');
    assert.equal(eligible({ ...dispatch, ref: 'refs/heads/main' }), 'dry-run');
    assert.equal(eligible({ ...dispatch, operation: 'publish' }), 'publish');
    for (const version of ['0.1.1', '0.1.0', '0.0.9']) {
        const tag = { version, ref: 'refs/tags/v' + version };
        assert.equal(eligible({ ...push, ...tag }), 'dry-run');
        assert.equal(eligible({ ...dispatch, ...tag, operation: 'publish' }), 'dry-run');
    }
});

test('reject wrong origins, unstable versions, divergent revisions and invalid dispatch', () => {
    for (const bad of [
        { repo: 'fork/project' }, { event: 'pull_request' }, { created: false }, { onMain: false },
        { trigger: 'b'.repeat(40) }, { tag: undefined }, { remote: 'b'.repeat(40) },
        { ref: 'refs/heads/develop' }, { ref: 'refs/tags/v0.1.3' },
    ]) assert.throws(() => eligible({ ...push, ...bad }));
    for (const version of ['0.1.2-rc.1', 'v1', '01.0.0', '1.0.0+build', '0.1.2; echo unexpected'])
        assert.throws(() => eligible({ ...push, version, ref: 'refs/tags/v' + version }));
    assert.throws(() => eligible({ ...dispatch, operation: 'yes' }));
    assert.throws(() => eligible({ ...dispatch, operation: 'publish', ref: 'refs/heads/main' }));
});

test('minimum npm for trusted publishing', () => {
    for (const v of ['11.5.1', '11.10.0', '12.0.0']) assert(supportedNpm(v));
    for (const v of ['10.9.0', '11.5.0', '11.5.1-rc.1', 'unknown']) assert(!supportedNpm(v));
});
