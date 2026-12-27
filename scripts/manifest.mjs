import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

export const root = resolve(import.meta.dirname, '..');
export const pkg = JSON.parse(readFileSync(join(root, 'package.json')));
export const lock = JSON.parse(readFileSync(join(root, 'package-lock.json')));
export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
export const registry = 'https://registry.npmjs.org/';
export const repository = 'jezreel8858/notebooklm-browser-mcp-cli';
export const stable = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

export function validatePackage(data, locked) {
    assert(!data.private, 'private packages cannot be published');
    assert.equal(data.name, 'notebooklm-browser-mcp-cli');
    assert.match(data.version, stable);
    assert.equal(data.license, 'MIT');
    assert.equal(data.type, 'module');
    assert.deepEqual(data.publishConfig, { access: 'public', registry });
    assert.equal(data.repository.url, 'git+https://github.com/' + repository + '.git');
    assert.equal(data.engines.node, '>=22.18.0');
    assert.deepEqual(data.exports, { '.': { types: './dist/index.d.ts', import: './dist/index.js' } });
    assert.deepEqual(data.bin, { 'nlm-browser': 'dist/cli.js', 'nlm-browser-mcp': 'dist/mcp.js' });
    assert.deepEqual(data.files, ['dist/', 'README.md', 'LICENSE']);
    for (const key of ['preinstall', 'install', 'postinstall', 'prepare', 'preprepare', 'postprepare'])
        assert(!Object.hasOwn(data.scripts, key), 'Unexpected lifecycle script: ' + key);
    assert.equal(locked.name, data.name);
    assert.equal(locked.version, data.version, 'lockfile version');
    for (const key of ['name', 'version', 'license', 'engines', 'bin', 'dependencies', 'optionalDependencies'])
        assert.deepEqual(locked.packages[''][key], data[key], 'lockfile root: ' + key);
}

const expected = ['LICENSE', 'README.md', 'package.json'];
for (const source of readdirSync(join(root, 'src'), { recursive: true })) {
    if (!source.endsWith('.ts') || source.endsWith('.d.ts')) continue;
    const stem = 'dist/' + source.replaceAll('\\', '/').slice(0, -3);
    expected.push(stem + '.js', stem + '.d.ts');
}
expected.sort();

export function auditFiles(entries, compareBuild) {
    assert.deepEqual([...entries.keys()].sort(), expected, 'Unexpected or missing package files');
    const data = JSON.parse(entries.get('package.json'));
    validatePackage(data, lock);
    assert.deepEqual(data, pkg);
    for (const bin of Object.values(data.bin))
        assert(entries.get(bin).toString().startsWith('#!/usr/bin/env node\n'), 'Invalid shebang: ' + bin);
    for (const [file, bytes] of entries) {
        assert(bytes.length, 'Empty: ' + file);
        if (compareBuild || !file.startsWith('dist/'))
            assert(bytes.equals(readFileSync(join(root, file))), 'Content mismatch: ' + file);
    }
}

function legacy(inventory) {
    const files = {};
    for (const [file, hash] of Object.entries(inventory))
        if (file.endsWith('.js')) files[file.slice('dist/'.length)] = hash;
    return { version: pkg.version, apiVersion: 1, playwright: pkg.dependencies.playwright, files };
}

export function inspectTarball(directory, revision, compareBuild = false) {
    validatePackage(pkg, lock);
    assert.match(revision, /^[0-9a-f]{40}$/);
    const tarball = pkg.name + '-' + pkg.version + '.tgz';
    const path = join(directory, tarball);
    // Read only named members to stdout. Never extract untrusted paths or links to disk.
    const members = execFileSync('tar', ['-tzf', path], { encoding: 'utf8' }).trimEnd().split(/\r?\n/);
    assert.deepEqual(members.sort(), expected.map(file => 'package/' + file), 'Unexpected tarball inventory');
    const entries = new Map(expected.map(file => [
        file, execFileSync('tar', ['-xOzf', path, 'package/' + file]),
    ]));
    auditFiles(entries, compareBuild);
    const inventory = Object.fromEntries([...entries].map(([file, bytes]) => [file, sha256(bytes)]));
    const bytes = readFileSync(path);
    return {
        ...legacy(inventory), name: pkg.name, revision, tarball,
        sha256: sha256(bytes),
        integrity: 'sha512-' + createHash('sha512').update(bytes).digest('base64'),
        size: bytes.length,
        unpackedSize: [...entries.values()].reduce((n, file) => n + file.length, 0),
        inventory,
    };
}

// Keep the standalone command for consumers of the original dist/ manifest.
if (import.meta.main) {
    const { apiVersion } = await import('../dist/index.js');
    assert.equal(apiVersion, 1);
    const inventory = Object.fromEntries(expected.filter(file => file.endsWith('.js'))
        .map(file => [file, sha256(readFileSync(join(root, file)))]));
    console.log(JSON.stringify(legacy(inventory), null, 4));
}
