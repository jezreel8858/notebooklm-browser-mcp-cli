import assert from 'node:assert/strict';
import { appendFileSync, copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import test from 'node:test';
import { auditFiles, inspectTarball, lock, pkg, root, validatePackage } from '../scripts/manifest.mjs';
import { verify, writeMetadata } from '../scripts/release.mjs';

test('rejeita pacote privado, versões divergentes, destino indevido e scripts de instalação', () => {
    validatePackage(pkg, lock);
    assert.throws(() => validatePackage({ ...pkg, private: true }, lock), /private/);
    assert.throws(() => validatePackage({ ...pkg, version: '0.0.0' }, lock), /lockfile version/);
    const stale = structuredClone(lock);
    stale.packages[''].version = '0.0.0';
    assert.throws(() => validatePackage(pkg, stale), /lockfile root: version/);
    for (const change of [{ registry: 'https://example.invalid/' }, { access: 'restricted' }]) {
        assert.throws(() => validatePackage({ ...pkg, publishConfig: { ...pkg.publishConfig, ...change } }, lock));
    }
    const scripts = { ...pkg.scripts, postinstall: 'unexpected' };
    assert.throws(() => validatePackage({ ...pkg, scripts }, lock), /postinstall/);
});

test('audita os arquivos e detecta adulteração após o empacotamento', t => {
    const source = process.env.TEST_TARBALL;
    assert(source, 'Execute via npm run test:package');
    const directory = mkdtempSync(join(tmpdir(), 'nlm-integrity-'));
    t.after(() => rmSync(directory, { recursive: true, force: true, maxRetries: 5 }));
    const tarball = join(directory, basename(source));
    copyFileSync(source, tarball);
    const revision = 'a'.repeat(40);
    const manifest = inspectTarball(directory, revision, true);
    const files = new Map(Object.keys(manifest.inventory).map(file => [file, readFileSync(join(root, file))]));
    auditFiles(files, true);
    for (const file of ['dist/mcp.js', 'dist/index.d.ts', 'LICENSE']) {
        const missing = new Map(files);
        missing.delete(file);
        assert.throws(() => auditFiles(missing, true), /missing package files/);
    }
    for (const file of ['dist/obsolete.js', '.npmrc', 'src/index.ts']) {
        const extra = new Map(files).set(file, Buffer.from('unexpected'));
        assert.throws(() => auditFiles(extra, true), /Unexpected/);
    }
    const invalid = new Map(files).set('dist/cli.js', Buffer.from('no shebang'));
    assert.throws(() => auditFiles(invalid, true), /shebang/);
    const stale = new Map(files).set('dist/index.js', Buffer.from('export const apiVersion = 0;'));
    assert.throws(() => auditFiles(stale, true), /Content mismatch/);

    const digest = writeMetadata(directory, manifest);
    const check = () => verify(directory, revision, digest);
    assert.deepEqual(check(), manifest);
    assert.throws(() => verify(directory, revision, '0'.repeat(64)), /SHA256SUMS digest/);
    assert.throws(() => verify(directory, 'b'.repeat(40), digest));
    for (const file of ['SHA256SUMS', 'manifest.json']) {
        const path = join(directory, file);
        const original = readFileSync(path);
        appendFileSync(path, '\n');
        assert.throws(check);
        writeFileSync(path, original);
    }
    appendFileSync(tarball, Buffer.from([0]));
    assert.throws(check, /Tarball SHA-256/);
});
