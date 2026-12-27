import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspectTarball, lock, pkg, registry, root, sha256, validatePackage } from './manifest.mjs';
import { npm } from './npm.mjs';

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', cwd: root }).trim();

function metadata(manifest) {
    const json = JSON.stringify(manifest, null, 4) + '\n';
    const sums = manifest.sha256 + '  ' + manifest.tarball + '\n' + sha256(json) + '  manifest.json\n';
    return { json, sums };
}

export function writeMetadata(directory, manifest) {
    const { json, sums } = metadata(manifest);
    writeFileSync(join(directory, 'manifest.json'), json, { flag: 'wx' });
    writeFileSync(join(directory, 'SHA256SUMS'), sums, { flag: 'wx' });
    return sha256(sums);
}

export function verify(directory, revision, expectedDigest) {
    validatePackage(pkg, lock);
    const tarball = pkg.name + '-' + pkg.version + '.tgz';
    assert.deepEqual(readdirSync(directory).sort(), ['SHA256SUMS', 'manifest.json', tarball]);
    for (const file of readdirSync(directory)) assert(lstatSync(join(directory, file)).isFile());
    const sums = readFileSync(join(directory, 'SHA256SUMS'), 'utf8');
    if (expectedDigest !== undefined) assert.equal(sha256(sums), expectedDigest, 'SHA256SUMS digest');
    const json = readFileSync(join(directory, 'manifest.json'), 'utf8');
    const manifest = JSON.parse(json);
    assert.equal(manifest.tarball, tarball);
    assert.equal(manifest.revision, revision);
    assert.equal(manifest.sha256, sha256(readFileSync(join(directory, tarball))), 'Tarball SHA-256');
    assert.deepEqual({ json, sums }, metadata(manifest));
    assert.deepEqual(inspectTarball(directory, revision), manifest);
    return manifest;
}

function prepare(directory, revision) {
    validatePackage(pkg, lock);
    assert(lstatSync(directory).isDirectory());
    assert.equal(readdirSync(directory).length, 0, 'Preserve the previous release. Use an empty release/ directory.');
    npm(['pack', '--pack-destination', directory, '--silent'], { cwd: root });
    const manifest = inspectTarball(directory, revision, true);
    const digest = writeMetadata(directory, manifest);
    const artifact = join(directory, manifest.tarball);
    const options = { cwd: root, stdio: 'inherit', env: { ...process.env, TEST_TARBALL: artifact } };
    execFileSync(process.execPath, ['--test', 'test/distribution.test.mjs'], options);
    execFileSync(process.execPath, ['test/package.smoke.mjs', artifact], options);
    verify(directory, revision, digest);
    return manifest;
}

function simulate(directory, manifest) {
    const artifact = join(directory, manifest.tarball);
    // The only publish invocation in local preparation is unconditionally a simulation.
    npm(['publish', artifact, '--dry-run', '--ignore-scripts', '--access=public', '--tag=latest',
        '--registry=' + registry, '--loglevel=warn'], { cwd: root, stdio: 'inherit' });
    assert.equal(sha256(readFileSync(artifact)), manifest.sha256);
}

if (import.meta.main) {
    const mode = process.argv[2];
    assert(['test', 'prepare', 'verify', 'dry-run'].includes(mode));
    const revision = git('rev-parse', 'HEAD');
    if (mode === 'prepare') assert.equal(git('status', '--porcelain'), '', 'Use a clean checkout');
    const temporary = mode === 'test';
    const directory = temporary ? mkdtempSync(join(tmpdir(), 'nlm-dist-')) : join(root, 'release');
    try {
        if (mode === 'prepare') mkdirSync(directory, { recursive: true });
        const result = mode === 'verify' || mode === 'dry-run'
            ? verify(directory, revision, process.env.EXPECTED_DIGEST)
            : prepare(directory, revision);
        if (mode === 'dry-run') simulate(directory, result);
        console.log(result.tarball, Object.keys(result.inventory).length, 'files,',
            result.size, 'bytes packed,', result.unpackedSize, 'unpacked\nSHA-256:', result.sha256);
    } finally {
        if (temporary) rmSync(directory, { recursive: true, force: true, maxRetries: 3 });
    }
}
