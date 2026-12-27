import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { lock, pkg, repository, stable, validatePackage } from './manifest.mjs';

export function eligible({ repo, event, ref, operation, created, version, head, trigger, tag, remote, onMain }) {
    assert.equal(repo, repository);
    assert.match(version, stable);
    assert.match(head, /^[0-9a-f]{40}$/);
    assert.equal(trigger, head, 'Event SHA differs from checkout');
    assert(onMain, 'Commit outside main');
    if (event === 'workflow_dispatch') {
        assert(['dry-run', 'publish'].includes(operation));
        if (ref === 'refs/heads/main' && operation === 'dry-run') return 'dry-run';
    } else {
        assert.equal(event, 'push');
        assert.equal(created, true, 'Only new tag pushes are accepted');
    }
    assert.equal(ref, 'refs/tags/v' + version);
    assert.equal(tag, head, 'Tag does not point to checkout');
    assert.equal(remote, head, 'Remote tag changed');
    // No workflow (even dispatch) may publish the manual bootstrap or earlier versions.
    if (version.startsWith('0.0.') || version === '0.1.0' || version === '0.1.1') return 'dry-run';
    return event === 'push' ? 'publish' : operation;
}

export function supportedNpm(version) {
    const parts = /^(\d+)\.(\d+)\.(\d+)$/.exec(version)?.slice(1).map(Number);
    return !!parts && (parts[0] > 11 || (parts[0] === 11 && (parts[1] > 5 || (parts[1] === 5 && parts[2] >= 1))));
}

if (import.meta.main) {
    validatePackage(pkg, lock);
    const { GITHUB_REPOSITORY: repo, GITHUB_EVENT_NAME: event, GITHUB_REF: ref, OPERATION: operation } = process.env;
    const { created } = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH));
    assert.equal(process.versions.node.split('.')[0], '24');
    assert(supportedNpm(execFileSync('npm', ['--version'], { encoding: 'utf8' }).trim()), 'npm >=11.5.1 required');
    const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
    const head = git('rev-parse', 'HEAD');
    assert.match(process.env.GITHUB_SHA, /^[0-9a-f]{40}$/);
    const trigger = git('rev-parse', process.env.GITHUB_SHA + '^{commit}');
    const base = git('merge-base', head, 'refs/remotes/origin/main');
    let tag, remote;
    if (ref === 'refs/tags/v' + pkg.version) {
        tag = git('rev-parse', ref + '^{commit}');
        const refs = git('ls-remote', '--exit-code', 'https://github.com/' + repository + '.git', ref, ref + '^{}');
        const targets = new Map(refs.split('\n').map(line => line.split('\t').reverse()));
        remote = targets.get(ref + '^{}') ?? targets.get(ref);
        assert.equal(targets.get(ref), git('rev-parse', ref), 'Tag object changed');
    }
    console.log(eligible({
        repo, event, ref, operation, created, version: pkg.version, head, trigger, tag, remote, onMain: base === head,
    }));
}
