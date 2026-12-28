import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { run, allowlist, targetId, InvalidInput } from '../src/command.ts';
import { server } from '../src/server.ts';
import { acquireLock, browserEnvironment } from '../src/runtime.ts';
import { parseRequest } from '../src/contracts.ts';
import { query, inspect } from '../src/index.ts';
import { resolveSourcePlan } from '../src/sources.ts';

const id = '11111111-2222-3333-4444-555555555555';
const link = 'https://notebook.google.com/notebook/' + id;
const allowed = allowlist(id);
const userQuestion = 'Qual é o fluxo?\n🧭';
const params = { name: 'notebook_query', arguments: { notebookId: id, question: userQuestion } };
test('only the specified HTTPS endpoint or a nonzero UUID is accepted', () => {
    assert.equal(targetId(link + '/'), id);
    assert.equal(targetId(id), id);
    for (const bad of [
        link + '?url=other',
        link + '#bad',
        'http://notebook.google.com/notebook/' + id,
        link.replace('.com/', '.com.example/'),
        link.replace('notebook.google.com', 'evil@notebook.google.com'),
        '00000000-0000-0000-0000-000000000000',
        link + '/extra',
    ])
        assert.throws(() => targetId(bad), InvalidInput);
    for (const raw of [undefined, '', id + ',', id + ',*']) assert.equal(allowlist(raw).size, 0);
});

test('standalone input never supplies a profile, a source plan, credentials or a deletion override', async () => {
    for (const patch of [
        { home: '/tmp' },
        { history: 'delete' },
        { allowClear: true },
        { clearHistoryOnFresh: true },
        { sourcePlan: {} },
        { cookies: 'dummy' },
        { question: ' ' },
        { timeoutSeconds: 601 },
    ]) {
        await assert.rejects(run('query', { ...params.arguments, ...patch }, allowed), InvalidInput);
    }
    assert.equal((await run('check', { notebookId: id }, new Set())).status, 'error');
    const plan = { available: ['A'], selected: ['A'], temporary: [] };
    const rejected = await query(
        { ...params.arguments, timeoutSeconds: 30, sourcePlan: plan },
        { history: 'continue' },
    );
    assert.deepEqual(rejected, { status: 'error', before_submit: true, category: 'browser_fresh_chat' });
    await assert.rejects(inspect('wrong'), /browser_target/);
});

test('an isolated, locked profile is rejected before login or submission and its lock survives', async (t) => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'nlm-browser-'));
    t.after(() => fs.rmSync(home, { recursive: true, force: true }));
    const lock = path.join(home, 'profile.lock');
    const unlock = acquireLock(lock, () => true);
    const prior = fs.readFileSync(lock);
    const result = await query({ ...params.arguments, timeoutSeconds: 30 }, { home });
    assert.deepEqual(result, { status: 'error', category: 'browser_busy', before_submit: true });
    assert.deepEqual(fs.readFileSync(lock), prior);
    unlock();
    assert(!fs.existsSync(lock));
});

test('Chrome inherits no host tokens or profile controls', () => {
    process.env.NOTEBOOKLM_BROWSER_IDS = id;
    process.env.EXAMPLE_SECRET = 'not-a-secret';
    try {
        const environment = browserEnvironment();
        assert.equal(environment.NOTEBOOKLM_BROWSER_IDS, undefined);
        assert.equal(environment.EXAMPLE_SECRET, undefined);
    } finally {
        delete process.env.EXAMPLE_SECRET;
        delete process.env.NOTEBOOKLM_BROWSER_IDS;
    }
});

test('CLI reads the question from stdin, emits JSON and never echoes the question on rejection', () => {
    const call = spawnSync(process.execPath, ['src/cli.ts', 'query', link, '--timeout', '1'], {
        input: userQuestion,
        encoding: 'utf8',
    });
    assert.equal(call.status, 2);
    assert.equal(JSON.parse(call.stdout).category, 'invalid_arguments');
    assert(!call.stderr.includes(userQuestion));
});

async function connect(t: test.TestContext, rpc: ReturnType<typeof server>) {
    const client = new Client({ name: 'browser-test', version: '1' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await rpc.connect(b);
    await client.connect(a);
    t.after(async () => {
        await client.close();
        await rpc.close();
    });
    return client;
}

test('MCP advertises three tools and rejects unauthorized targets and extra actions', async (t) => {
    const client = await connect(t, server(new Set()));
    const list = await client.listTools();
    assert.deepEqual(
        list.tools.map((t) => t.name),
        ['notebook_sources', 'notebook_check', 'notebook_query'],
    );
    const check = list.tools.find(t => t.name === 'notebook_check')!;
    const query = list.tools.find(t => t.name === 'notebook_query')!;
    const sources = list.tools.find(t => t.name === 'notebook_sources')!;
    assert.equal(sources.annotations?.readOnlyHint, true);
    assert.deepEqual(Object.keys(sources.inputSchema.properties!), ['notebookId']);
    for (const tool of [check, query]) {
        assert.deepEqual((tool.inputSchema.properties?.sourceMode as { enum: unknown }).enum, ['all', 'selected', 'current']);
        assert(!tool.inputSchema.required?.includes('sourceMode'));
    }
    const denied = await client.callTool({ name: sources.name, arguments: { notebookId: id } });
    assert.deepEqual(denied.structuredContent, { status: 'error', category: 'notebook_not_allowed', before_submit: true });
    assert.equal(check.annotations?.readOnlyHint, true);
    assert.equal(query.annotations?.destructiveHint, true);
    assert.match(query.description!, /exclui o histórico/);
    const unauthorized = await client.callTool(params);
    assert.equal(unauthorized.isError, true);
    assert.deepEqual(unauthorized.structuredContent, {
        status: 'error',
        category: 'notebook_not_allowed',
        before_submit: true,
    });
    const extra = await client.callTool({ ...params, arguments: { ...params.arguments, allowClear: true } });
    assert.equal(extra.isError, true);
});

test('sources are resolved by stable ID or exact unique title, never by position or substring', () => {
    const sources = [
        { id: 'one', name: 'Ação', selected: false },
        { id: 'two', name: 'Guia', selected: true },
        { id: 'three', name: 'Guia', selected: false },
        { id: 'four', name: null, selected: true },
    ];
    assert.deepEqual(resolveSourcePlan(sources, { sourceMode: 'all' }).selected, ['one', 'two', 'three', 'four']);
    assert.deepEqual(resolveSourcePlan(sources, { sourceMode: 'current' }).selected, ['two', 'four']);
    const selected = (sourceNames: string[], sourceIds?: string[]) =>
        resolveSourcePlan(sources, { sourceMode: 'selected', sourceNames, ...(sourceIds ? { sourceIds } : {}) });
    assert.deepEqual(selected(['Ação'], ['three']).selected, ['three', 'one']);
    assert.throws(() => selected(['Guia']), /browser_source_ambiguous/);
    assert.throws(() => selected(['Aç']), /browser_source_not_found/);
    assert.throws(() => selected(['ação']), /browser_source_not_found/);
    assert.throws(() => selected([], ['absent']), /browser_source_not_found/);
    assert.throws(() => selected(['Ação'], ['one']), /browser_source_duplicate/);
    assert.throws(() => resolveSourcePlan(sources.slice(0, 1), { sourceMode: 'current' }), /browser_sources_empty/);
});

test('invalid selectors fail before the browser and never grant access to linked SDK plans', async t => {
    const client = await connect(t, server(allowed));
    for (const options of [
        { sourceMode: 'other' }, { sourceNames: ['A'] }, { sourceMode: 'selected' },
        { sourceMode: 'current', sourceIds: ['one'] }, { sourceMode: 'all', sourceNames: [] },
        { sourceMode: 'selected', sourceIds: ['bad id'] }, { sourceMode: 'selected', sourceIds: ['one', 'one'] },
        { sourceMode: 'selected', sourceNames: [' '] }, { sourceMode: 'selected', sourceNames: ['a', 'a'] },
        { sourceMode: 'selected', sourceNames: ['x'.repeat(513)] }, { sourceMode: 'selected', sourceIds: 'one' },
        { sourceMode: 'selected', sourceIds: Array.from({ length: 1201 }, (_, i) => String(i)) },
    ]) {
        await assert.rejects(run('query', { ...params.arguments, ...options }, allowed), InvalidInput);
        await assert.rejects(run('check', { notebookId: id, ...options }, allowed), InvalidInput);
        const response = await client.callTool({ ...params, arguments: { ...params.arguments, ...options } });
        assert.equal(response.isError, true);
    }
    for (const patch of [{ history: 'fresh' }, { sourceMode: 'all' }, { question: 'x' }, { sourcePlan: {} }]) {
        const args = { notebookId: id, ...patch };
        await assert.rejects(run('sources', args, allowed), InvalidInput);
        assert.equal((await client.callTool({ name: 'notebook_sources', arguments: args })).isError, true);
    }
    const sourcePlan = { available: ['a'], selected: ['a'], temporary: [] };
    assert.deepEqual(await query({ ...params.arguments, timeoutSeconds: 30, sourcePlan }, { sourceMode: 'all' }),
        { status: 'error', category: 'browser_sources', before_submit: true });
    await assert.rejects(inspect(id, { sourceMode: 'current' }, ['a']), /browser_sources/);
});

test('CLI rejects malformed source choices without echoing selectors', () => {
    for (const args of [
        ['sources', id, '--continue'], ['query', id, '--source-name', 'sensitive'],
        ['query', id, '--source-mode', 'all', '--source-mode', 'current'],
        ['query', id, '--source-mode', 'selected', '--source-id'], ['check', id, '--source-mode', 'selected'],
        ['check', id, '--source-mode', 'current', '--source-name', 'sensitive'],
    ]) {
        const call = spawnSync(process.execPath, ['src/cli.ts', ...args], { input: userQuestion, encoding: 'utf8' });
        assert.equal(call.status, 2);
        assert.equal(JSON.parse(call.stdout).category, 'invalid_arguments');
        assert(!call.stderr.includes('sensitive') && !call.stdout.includes('sensitive'));
    }
});

test('MCP preserves rendered data and a timeout never causes a second attempt', async (t) => {
    let calls = 0;
    const answer = {
        status: 'success',
        partial: true,
        answer: 'Tabela\n\n1. ação [2]\n2. outra',
        references: [{ text: '2', label: 'Fonte' }],
    };
    const client = await connect(
        t,
        server(allowed, async (cmd, request, ids) => {
            assert.equal(cmd, 'query');
            assert.deepEqual(request, { ...params.arguments, history: 'fresh', timeoutSeconds: 300, webSearch: false, googleDrive: false });
            assert(ids.has(id));
            calls++;
            return calls === 1 ? answer : { status: 'error', category: 'browser_timeout' };
        }),
    );
    const result = await client.callTool(params);
    assert.equal(result.isError, false);
    assert.deepEqual(result.structuredContent, answer);
    const fail = await client.callTool(params);
    assert.equal(fail.isError, true);
    assert.deepEqual(fail.structuredContent, { status: 'error', category: 'browser_timeout' });
    assert.equal(calls, 2);
});

test('concurrency is rejected, cancellation never queues a new submission', async (t) => {
    let calls = 0;
    const start = Promise.withResolvers<void>();
    const stopped = Promise.withResolvers<void>();
    const client = await connect(
        t,
        server(allowed, async (_c, _args, _allowed, signal) => {
            calls++;
            start.resolve();
            await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }));
            stopped.resolve();
            throw new Error('private');
        }),
    );
    const controller = new AbortController();
    const pending = client.callTool(params, undefined, { signal: controller.signal });
    await start.promise;
    const concurrent = await client.callTool(params);
    assert.deepEqual(concurrent.structuredContent, { status: 'error', category: 'browser_busy', before_submit: true });
    controller.abort();
    await assert.rejects(pending);
    await stopped.promise;
    assert.equal(calls, 1);
});

test('H16 rejects invalid or duplicate lengths and keeps check read-only', async (t) => {
    for (const responseLength of [null, true, 'Longer', 'detailed', '', 1]) {
        await assert.rejects(run('query', { ...params.arguments, responseLength }, allowed), InvalidInput);
    }
    await assert.rejects(run('check', { notebookId: id, responseLength: 'longer' }, allowed), InvalidInput);
    for (const args of [
        ['query', id, '--response-length'],
        ['query', id, '--response-length', 'medium'],
        ['query', id, '--response-length', 'default', '--response-length', 'shorter'],
        ['check', id, '--response-length', 'longer'],
    ]) {
        const result = spawnSync(process.execPath, ['src/cli.ts', ...args], { input: userQuestion, encoding: 'utf8' });
        assert.equal(result.status, 2);
        assert.equal(JSON.parse(result.stdout).category, 'invalid_arguments');
        assert(!result.stderr.includes(userQuestion));
    }

    const client = await connect(t, server(allowed, async () => assert.fail('invalid input reached the adapter')));
    const invalid = await client.callTool({ ...params, arguments: { ...params.arguments, responseLength: 'medium' } });
    assert.equal(invalid.isError, true);
    const write = await client.callTool({
        name: 'notebook_check', arguments: { notebookId: id, responseLength: 'shorter' },
    });
    assert.equal(write.isError, true);
});

test('H16 exposes a typed, opt-in preference and respects the allowlist', async () => {
    const base = { ...params.arguments, timeoutSeconds: 30 };
    assert.deepEqual(parseRequest(base), base);
    for (const responseLength of ['default', 'longer', 'shorter'] as const) {
        const input = { ...base, responseLength };
        assert.deepEqual(parseRequest(input), input);
        const denied = await run('query', input, new Set());
        assert.deepEqual(denied, { status: 'error', category: 'notebook_not_allowed', before_submit: true });
    }
    assert.throws(() => parseRequest({ ...base, responseLength: 'auto' }), /responseLength/);
});

test('H17 only accepts booleans, without broadening check or bypassing authorization', async t => {
    const base = { ...params.arguments, timeoutSeconds: 30 };
    const calls: unknown[] = [];
    const client = await connect(t, server(allowed, async (_cmd, input) => {
        calls.push(input);
        return { status: 'ok' };
    }));
    for (const key of ['webSearch', 'googleDrive']) {
        for (const value of [null, 1, 'false', 'true', {}, []]) {
            const bad = { ...base, [key]: value };
            assert.throws(() => parseRequest(bad), /booleanos/);
            await assert.rejects(run('query', bad, allowed), InvalidInput);
            assert.equal((await client.callTool({ ...params, arguments: bad })).isError, true);
        }
        const write = { notebookId: id, [key]: true };
        await assert.rejects(run('check', write, allowed), InvalidInput);
        assert.equal((await client.callTool({ name: 'notebook_check', arguments: write })).isError, true);
        for (const value of [true, false]) {
            const input = { ...base, [key]: value };
            assert.deepEqual(parseRequest(input), input);
            assert.deepEqual(await run('query', input, new Set()), {
                status: 'error', category: 'notebook_not_allowed', before_submit: true,
            });
        }
    }
    assert.deepEqual(calls, []);
    for (const opt of [{ webSearch: true, googleDrive: true }, {}])
        assert.equal((await client.callTool({ ...params, arguments: { ...base, ...opt } })).isError, false);
    assert.deepEqual(calls, [true, false].map(value => ({
        ...base, history: 'fresh', webSearch: value, googleDrive: value,
    })));
});

test('H17 CLI accepts opt-in flags only once and only on query', () => {
    for (const flag of ['--web-search', '--google-drive']) {
        for (const args of [['query', id, flag, flag], ['query', id, flag, 'false'], ['check', id, flag]]) {
            const result = spawnSync(process.execPath, ['src/cli.ts', ...args], { input: userQuestion, encoding: 'utf8' });
            assert.equal(result.status, 2);
            assert.equal(JSON.parse(result.stdout).category, 'invalid_arguments');
        }
    }
});
