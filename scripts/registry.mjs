import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { repository, stable } from './manifest.mjs';

const registry = 'https://registry.npmjs.org';

export function readManifest() {
    const manifest = JSON.parse(readFileSync('release/manifest.json', 'utf8'));
    assert.equal(manifest.name, 'notebooklm-browser-mcp-cli');
    assert.match(manifest.version, stable);
    assert.match(manifest.revision, /^[0-9a-f]{40}$/);
    assert.match(manifest.sha256, /^[0-9a-f]{64}$/);
    assert.match(manifest.integrity, /^sha512-[a-zA-Z0-9+/]{86}==$/);
    assert.equal(manifest.tarball, `${manifest.name}-${manifest.version}.tgz`);
    return manifest;
}

function newer(version, latest) {
    assert.match(latest, stable, 'latest inválido');
    const previous = latest.split('.').map(BigInt);
    const next = version.split('.').map(BigInt);
    const i = next.findIndex((value, index) => value !== previous[index]);
    return i !== -1 && next[i] > previous[i];
}

async function get(path, request, allowMissing = false) {
    const response = await request(registry + path, {
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.timeout(20_000),
    });
    if (allowMissing && response.status === 404 && (await response.json())?.error === 'Not found') return null;
    assert.equal(response.status, 200, `Falha na consulta pública ao npm (HTTP ${response.status})`);
    const data = await response.json();
    assert(data && !data.error, 'Resposta inválida do npm');
    return data;
}

// O cruzamento da declaração SLSA não substitui a verificação de assinaturas com npm audit signatures.
async function provenance({ name, version, integrity, revision }, attestations, request) {
    const type = 'https://slsa.dev/provenance/v1';
    const path = `/-/npm/v1/attestations/${name}@${version}`;
    assert.equal(attestations?.provenance?.predicateType, type, 'Proveniência SLSA ausente');
    assert.equal(attestations.url, registry + path);
    const data = await get(path, request);
    const entry = data.attestations.find((row) => row.predicateType === type);
    assert(entry, 'Atestado SLSA ausente');
    const statement = JSON.parse(Buffer.from(entry.bundle.dsseEnvelope.payload, 'base64').toString('utf8'));
    assert.equal(statement.predicateType, type);
    const sha512 = Buffer.from(integrity.slice('sha512-'.length), 'base64').toString('hex');
    assert.deepEqual(statement.subject, [{ name: `pkg:npm/${name}@${version}`, digest: { sha512 } }]);
    const build = statement.predicate.buildDefinition;
    const ref = `refs/tags/v${version}`;
    const url = `https://github.com/${repository}`;
    const workflow = build.externalParameters.workflow;
    assert.equal(workflow.ref, ref);
    assert.equal(workflow.repository, url);
    assert.equal(workflow.path, '.github/workflows/publish-npm.yml');
    const source = build.resolvedDependencies.find((dependency) => dependency.uri === `git+${url}@${ref}`);
    assert.equal(source?.digest?.gitCommit, revision, 'Revisão divergente no atestado');
}

export async function inspectRegistry(manifest, mode, request = fetch) {
    assert(['check', 'verify', 'verify-oidc'].includes(mode), 'Use check, verify ou verify-oidc');
    const { name, version, integrity } = manifest;
    const checking = mode === 'check';
    const bootstrap = version === '0.1.1';
    const metadata = await get(`/${name}`, request, checking && bootstrap);
    if (metadata === null) return 'publish';

    assert.equal(metadata.name, name);
    const latest = metadata['dist-tags']?.latest;
    if (!Object.hasOwn(metadata.versions, version)) {
        assert(checking, 'Versão ainda não encontrada no npm');
        assert(!bootstrap, 'Nome já registrado. Confira a titularidade antes do bootstrap.');
        assert.equal(metadata.versions[latest]?.name, name, 'Pacote ausente ou divergente em latest');
        assert.equal(metadata.versions[latest]?.version, latest, 'latest não aponta para uma versão publicada');
        assert(newer(version, latest), 'Publicação faria latest regredir');
        return 'publish';
    }
    const published = metadata.versions[version];
    assert.equal(published.name, name);
    assert.equal(published.version, version);
    assert.equal(published.dist?.integrity, integrity, 'Integridade divergente no npm');
    if (!checking) assert.equal(latest, version, 'latest não corresponde à versão publicada');
    if (mode === 'verify-oidc') await provenance(manifest, published.dist.attestations, request);
    return 'exists';
}

if (import.meta.main) console.log(await inspectRegistry(readManifest(), process.argv[2]));
