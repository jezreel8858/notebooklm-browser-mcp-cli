import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { inspectRegistry, readManifest } from './registry.mjs';
import { repository } from './manifest.mjs';

const hash = (data) => createHash('sha256').update(data).digest('hex');
const gh = (...args) => execFileSync('gh', args, { maxBuffer: 16 * 1024 * 1024 });
const api = (path, ...args) => gh('api', '--hostname', 'github.com', `repos/${repository}/${path}`, ...args);
const pages = (path) => JSON.parse(api(path, '--paginate', '--slurp')).flat();
const release = (action, tag, ...args) => gh('release', action, tag, '--repo', `github.com/${repository}`, ...args);

function checkTag(tag, revision) {
    let { object } = JSON.parse(api(`git/ref/tags/${tag}`));
    while (object.type === 'tag') object = JSON.parse(api(`git/tags/${object.sha}`)).object;
    assert.equal(object.type, 'commit');
    assert.equal(object.sha, revision, 'A tag remota mudou');
}

function findRelease(tag, marker) {
    const matches = pages('releases').filter((item) => item.tag_name === tag);
    assert(matches.length <= 1, 'Mais de uma release para a tag');
    const [item] = matches;
    assert(!item?.prerelease, 'Release marcada como pré-lançamento');
    assert(!item?.draft || item.body?.includes(marker), 'Rascunho preexistente requer revisão manual');
    return item;
}

export function missingAssets(local, remote, download) {
    const missing = [];
    for (const [name, digest] of local) {
        const asset = remote.find((item) => item.name === name);
        if (!asset) {
            missing.push(`release/${name}`);
            continue;
        }
        assert.equal(asset.state, 'uploaded', `Upload incompleto de ${name}`);
        const actual = asset.digest ?? `sha256:${hash(download(asset.id))}`;
        assert.equal(actual, `sha256:${digest}`, `Asset divergente: ${name}`);
    }
    return missing;
}

async function attach(revision) {
    const manifest = readManifest();
    const { name, version, tarball, sha256, integrity } = manifest;
    assert.equal(revision, manifest.revision);
    const tag = `v${version}`;
    const marker = `<!-- npm sha256=${sha256} -->`;
    const archive = readFileSync(`release/${tarball}`);
    assert.equal(hash(archive), sha256);
    assert.equal(`sha512-${createHash('sha512').update(archive).digest('base64')}`, integrity);
    const local = new Map([
        [tarball, sha256],
        ['manifest.json', hash(readFileSync('release/manifest.json'))],
        ['SHA256SUMS', hash(readFileSync('release/SHA256SUMS'))],
    ]);

    await inspectRegistry(manifest, version === '0.1.1' ? 'verify' : 'verify-oidc');
    checkTag(tag, revision);
    let item = findRelease(tag, marker);
    if (!item) {
        const notes = `[npm](https://www.npmjs.com/package/${name}/v/${version})\n\n${marker}`;
        release('create', tag, '--verify-tag', '--target', revision, '--draft', '--title', tag, '--notes', notes);
        item = findRelease(tag, marker);
        assert(item?.draft, 'Rascunho não localizado');
    }

    const missing = () =>
        missingAssets(local, pages(`releases/${item.id}/assets`), (id) =>
            api(`releases/assets/${id}`, '-H', 'Accept: application/octet-stream'),
        );
    const files = missing();
    if (files.length) {
        release('upload', tag, ...files);
        assert.deepEqual(missing(), [], 'Assets ausentes após upload');
    }
    if (item.draft) {
        checkTag(tag, revision);
        assert.equal(findRelease(tag, marker)?.id, item.id);
        release('edit', tag, '--draft=false');
    }
}

if (import.meta.main) await attach(process.argv[2]);
