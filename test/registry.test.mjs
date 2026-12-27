import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { missingAssets } from '../scripts/github-release.mjs';
import { inspectRegistry } from '../scripts/registry.mjs';
import { repository } from '../scripts/manifest.mjs';

const name = 'notebooklm-browser-mcp-cli';
const version = '0.1.10';
const revision = 'a'.repeat(40);
const integrity = 'sha512-' + Buffer.alloc(64, 1).toString('base64');
const manifest = { name, version, integrity, revision };
const bootstrap = { ...manifest, version: '0.1.1' };
const url = 'https://registry.npmjs.org/';
const reply = (body, status = 200) => async () => Response.json(body, { status });

function metadata(latest = version) {
    return {
        name,
        'dist-tags': { latest },
        versions: { [latest]: { name, version: latest, dist: { integrity } } },
    };
}

test('só o bootstrap aceita ausência explícita do nome e apenas no check', async () => {
    const missing = reply({ error: 'Not found' }, 404);
    assert.equal(await inspectRegistry(bootstrap, 'check', missing), 'publish');
    await assert.rejects(inspectRegistry(manifest, 'check', missing), /HTTP 404/);
    await assert.rejects(inspectRegistry(bootstrap, 'verify', missing), /HTTP 404/);
    await assert.rejects(inspectRegistry(bootstrap, 'check', reply({}, 404)), /HTTP 404/);
    await assert.rejects(inspectRegistry(bootstrap, 'check', reply(metadata())), /Nome já registrado/);
});

test('falhas de rede, autenticação, rate limit ou dados inválidos não autorizam publicação', async () => {
    for (const status of [401, 403, 429, 503]) {
        await assert.rejects(inspectRegistry(bootstrap, 'check', reply({}, status)), new RegExp(`HTTP ${status}`));
    }
    const unavailable = async () => {
        throw new Error('timeout');
    };
    await assert.rejects(inspectRegistry(bootstrap, 'check', unavailable), /timeout/);
    await assert.rejects(inspectRegistry(bootstrap, 'check', reply(null)));
    await assert.rejects(inspectRegistry(manifest, 'check', reply({ name, versions: {} })));
});

test('latest não pode regredir e a comparação de versões é numérica', async () => {
    assert.equal(await inspectRegistry(manifest, 'check', reply(metadata('0.1.9'))), 'publish');
    await assert.rejects(inspectRegistry(manifest, 'check', reply(metadata('0.2.0'))), /regredir/);
    await assert.rejects(inspectRegistry(manifest, 'check', reply(metadata('0.1.9-beta'))), /inválido/);
    await assert.rejects(inspectRegistry(manifest, 'verify', reply(metadata('0.1.9'))), /não encontrada/);
});

test('versão publicada só permite recuperação com integridade idêntica e verificação de latest', async () => {
    const data = metadata();
    assert.equal(await inspectRegistry(manifest, 'check', reply(data)), 'exists');
    assert.equal(await inspectRegistry(manifest, 'verify', reply(data)), 'exists');
    data['dist-tags'].latest = '0.1.9';
    await assert.rejects(inspectRegistry(manifest, 'verify', reply(data)), /latest/);
    data.versions[version].dist.integrity = 'sha512-invalido';
    for (const mode of ['check', 'verify']) {
        await assert.rejects(inspectRegistry(manifest, mode, reply(data)), /Integridade/);
    }
});

test('atestado OIDC precisa corresponder ao pacote, workflow, tag e commit verificados', async () => {
    const data = metadata();
    await assert.rejects(inspectRegistry(manifest, 'verify-oidc', reply(data)), /SLSA/);
    const predicateType = 'https://slsa.dev/provenance/v1';
    const endpoint = url + `-/npm/v1/attestations/${name}@${version}`;
    data.versions[version].dist.attestations = { url: endpoint, provenance: { predicateType } };
    const ref = `refs/tags/v${version}`;
    const source = `https://github.com/${repository}`;
    const workflow = { repository: source, ref, path: '.github/workflows/publish-npm.yml' };
    const input = { uri: `git+${source}@${ref}`, digest: { gitCommit: revision } };
    const statement = {
        predicateType,
        subject: [{ name: `pkg:npm/${name}@${version}`, digest: { sha512: '01'.repeat(64) } }],
        predicate: { buildDefinition: { externalParameters: { workflow }, resolvedDependencies: [input] } },
    };
    async function request(path) {
        if (path === url + name) return Response.json(data);
        assert.equal(path, endpoint);
        const payload = Buffer.from(JSON.stringify(statement)).toString('base64');
        return Response.json({ attestations: [{ predicateType, bundle: { dsseEnvelope: { payload } } }] });
    }
    assert.equal(await inspectRegistry(manifest, 'verify-oidc', request), 'exists');
    for (const key of Object.keys(workflow)) {
        const original = workflow[key];
        workflow[key] = 'divergente';
        await assert.rejects(inspectRegistry(manifest, 'verify-oidc', request));
        workflow[key] = original;
    }
    input.digest.gitCommit = 'b'.repeat(40);
    await assert.rejects(inspectRegistry(manifest, 'verify-oidc', request), /Revisão/);
    input.digest.gitCommit = revision;
    statement.subject[0].digest.sha512 = '00'.repeat(64);
    await assert.rejects(inspectRegistry(manifest, 'verify-oidc', request));
});

test('recuperação da GitHub Release só envia assets ausentes e preserva os demais', () => {
    const hash = createHash('sha256').update('arquivo').digest('hex');
    const files = new Map([['manifest.json', hash], ['SHA256SUMS', hash]]);
    const archive = { name: 'manifest.json', state: 'uploaded', digest: `sha256:${hash}` };
    assert.deepEqual(missingAssets(files, [archive, { name: 'outro' }]), ['release/SHA256SUMS']);
    const checksums = { name: 'SHA256SUMS', state: 'uploaded', digest: null };
    assert.deepEqual(missingAssets(files, [archive, checksums], () => Buffer.from('arquivo')), []);
    assert.throws(() => missingAssets(files, [checksums], () => Buffer.from('outro')), /divergente/);
    assert.throws(() => missingAssets(files, [{ ...archive, state: 'starter' }]), /incompleto/);
});
