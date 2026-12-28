import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, isAbsolute, join } from 'node:path';
import { createInterface } from 'node:readline';
import { npm } from '../scripts/npm.mjs';

const { name, version, devDependencies } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url)));
const tarball = process.argv[2];
assert(isAbsolute(tarball) && existsSync(tarball));
assert(process.env.npm_execpath, 'Execute via npm run test:package');
const windows = process.platform === 'win32';
const systemBin = windows ? [join(process.env.SystemRoot, 'System32')] : ['/usr/bin', '/bin'];
const platformKeys = /^(SystemRoot|WINDIR|ComSpec|PATHEXT)$/i;
const root = mkdtempSync(join(tmpdir(), 'nlm-consumer-'));
const other = join(root, 'elsewhere');
const home = join(root, 'home');
const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => platformKeys.test(key))),
    PATH: [dirname(process.execPath), ...systemBin].join(delimiter),
    HOME: home,
    USERPROFILE: home,
    APPDATA: home,
    LOCALAPPDATA: home,
    TEMP: root,
    TMP: root,
    TMPDIR: root,
    npm_config_cache: join(root, 'cache'),
    npm_config_userconfig: join(root, 'user.npmrc'),
    npm_config_globalconfig: join(root, 'global.npmrc'),
    NOTEBOOKLM_BROWSER_HOME: join(root, 'profile'),
    NOTEBOOKLM_BROWSER_IDS: '11111111-2222-3333-4444-555555555555',
};

function install(cwd, ...args) {
    npm(['install', '--ignore-scripts', '--no-audit', '--no-fund', ...args, tarball], { cwd, env });
}

function consumer(directory, optional) {
    const cwd = join(root, directory);
    mkdirSync(cwd);
    writeFileSync(join(cwd, 'package.json'), '{"private":true,"type":"module"}');
    if (optional) {
        install(cwd, '--include=optional', 'typescript@' + devDependencies.typescript, '@types/node@' + devDependencies['@types/node']);
    } else {
        install(cwd, '--omit=optional');
    }
    const modules = join(cwd, 'node_modules');
    const manifest = join(modules, name, 'package.json');
    const installed = JSON.parse(readFileSync(manifest));
    assert.equal(installed.name, name);
    assert.equal(installed.version, version);
    for (const dependency of Object.keys(installed.optionalDependencies)) {
        assert.equal(existsSync(join(modules, dependency)), optional, dependency);
    }
    const source = `
        import assert from 'node:assert/strict';
        import * as library from '${name}';
        assert.equal(library.apiVersion, 1);
        for (const key of ['login', 'check', 'inspect', 'listSources', 'query', 'recover', 'BrowserFailure'])
            assert.equal(typeof library[key], 'function', key);
    `;
    execFileSync(process.execPath, ['--input-type=module', '-e', source], { cwd, env });
    return { cwd, modules, manifest, installed, bin: join(modules, '.bin') };
}

function typecheck({ cwd, modules }) {
    writeFileSync(join(cwd, 'consumer.mts'), `
        import { apiVersion, listSources, query, type ConsultationRequest, type SourceEntry } from '${name}';
        const api: 1 = apiVersion;
        export const list = (id: string): Promise<SourceEntry[]> => listSources(id);
        export async function ask(request: ConsultationRequest) {
            const result = await query(request, { history: 'continue', sourceMode: 'current' });
            if (result.status === 'success') return result.browser_capture.source_selection?.selected_ids;
        }
    `);
    const dist = join(modules, name, 'dist');
    const declarations = readdirSync(dist, { recursive: true })
        .filter(f => f.endsWith('.d.ts'))
        .map(f => join(dist, f));
    execFileSync(process.execPath, [
        join(modules, 'typescript', 'bin', 'tsc'), '--strict', '--noEmit', '--skipLibCheck', 'false',
        '--module', 'NodeNext', '--moduleResolution', 'NodeNext', '--target', 'ES2024', 'consumer.mts', ...declarations,
    ], { cwd, env, stdio: 'inherit' });
}

// cmd.exe recebe apenas nomes e opções constantes. O diretório do wrapper entra pelo PATH.
function wrapper(bin, executable, args = []) {
    const file = executable + (windows ? '.cmd' : '');
    assert(existsSync(join(bin, file)), file);
    const command = windows ? [process.env.ComSpec, ['/d', '/c', file, ...args]] : [file, args];
    return [...command, { cwd: other, env: { ...env, PATH: bin + delimiter + env.PATH }, timeout: 30_000 }];
}

function run(bin, executable, args, status = 0) {
    const [command, argv, options] = wrapper(bin, executable, args);
    const child = spawnSync(command, argv, { ...options, encoding: 'utf8', input: '' });
    if (child.error) throw child.error;
    assert.equal(child.status, status, child.stderr);
    return child;
}

function cli(bin) {
    const help = run(bin, 'nlm-browser', ['--help']).stdout;
    assert.match(help, /--version/);
    assert.match(help, /--source-mode/);
    for (const flag of ['--version', '-v']) assert.equal(run(bin, 'nlm-browser', [flag]).stdout.trim(), version);
    const invalid = run(bin, 'nlm-browser', ['--unknown'], 2);
    assert.deepEqual(JSON.parse(invalid.stdout), { status: 'error', category: 'invalid_arguments' });
}

async function handshake(command, argv, options) {
    const child = spawn(command, argv, options);
    const closed = once(child, 'close');
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    let stderr = '';
    child.stderr.on('data', chunk => { stderr += chunk; });
    const send = message => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
    async function rpc(id, method, params) {
        send({ id, method, params });
        const line = await lines.next();
        assert(!line.done, stderr || method);
        const response = JSON.parse(line.value);
        assert.equal(response.jsonrpc, '2.0');
        assert.equal(response.id, id);
        assert.equal(response.error, undefined);
        return response.result;
    }
    try {
        const { serverInfo } = await rpc(1, 'initialize', {
            protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'consumer', version: '1.0.0' },
        });
        assert.equal(serverInfo.name, name);
        assert.equal(serverInfo.version, version);
        send({ method: 'notifications/initialized' });
        const { tools } = await rpc(2, 'tools/list', {});
        assert.equal(tools.find(t => t.name === 'notebook_sources')?.annotations?.readOnlyHint, true);
        assert.deepEqual(tools.find(t => t.name === 'notebook_query').inputSchema.properties.sourceMode.enum,
            ['all', 'selected', 'current']);
        assert.equal(tools.find(t => t.name === 'notebook_check')?.annotations?.readOnlyHint, true);
        assert.equal(tools.find(t => t.name === 'notebook_query')?.annotations?.destructiveHint, true);
        const denied = await rpc(3, 'tools/call', {
            name: 'notebook_check', arguments: { notebookId: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee' },
        });
        assert.equal(denied.isError, true);
        assert.deepEqual(denied.structuredContent, {
            status: 'error', category: 'notebook_not_allowed', before_submit: true,
        });
    } finally {
        child.stdin.end();
        const [code, signal] = await closed;
        assert.equal(signal, null);
        assert.equal(code, 0, stderr);
        assert((await lines.next()).done, 'Saída extra no stdout MCP');
    }
}

try {
    mkdirSync(home);
    mkdirSync(other);
    const local = consumer('local', true);
    typecheck(local);
    cli(local.bin);
    await handshake(...wrapper(local.bin, 'nlm-browser-mcp'));
    console.log('OK: instalação local, ESM, TypeScript strict, CLI e MCP');

    // Pacote exato já instalado. Sem rede e sem usar o cache pessoal ou os binários do checkout.
    const exec = ['exec', '--offline', '--no', '--ignore-scripts', '--package=' + name + '@' + version, '--'];
    assert.equal(npm([...exec, 'nlm-browser', '--version'], { cwd: local.cwd, env }).trim(), version);
    await handshake(process.execPath, [process.env.npm_execpath, ...exec, 'nlm-browser-mcp'], {
        cwd: local.cwd, env, timeout: 30_000,
    });
    console.log('OK: npm exec offline com os dois executáveis');

    // Mude só a cópia instalada. Um servidor com versão fixa também faria este teste falhar.
    writeFileSync(local.manifest, JSON.stringify({ ...local.installed, version: '0.0.0' }));
    await assert.rejects(handshake(...wrapper(local.bin, 'nlm-browser-mcp')), {
        name: 'AssertionError', actual: '0.0.0', expected: version,
    });

    const minimal = consumer('minimal', false);
    cli(minimal.bin);
    const missing = run(minimal.bin, 'nlm-browser-mcp', [], 1);
    assert.equal(missing.stdout, '');
    assert.match(missing.stderr, /--include=optional/);
    console.log('OK: divergência MCP detectada e instalação sem opcionais');

    const prefix = join(root, 'global');
    install(other, '--global', '--prefix', prefix, '--include=optional');
    const globalBin = windows ? prefix : join(prefix, 'bin');
    cli(globalBin);
    await handshake(...wrapper(globalBin, 'nlm-browser-mcp'));
    assert(!existsSync(env.NOTEBOOKLM_BROWSER_HOME), 'A verificação não deve abrir um perfil');
    console.log('OK: instalação global isolada');
} finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 5 });
}
