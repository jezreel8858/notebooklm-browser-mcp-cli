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
import { query, inspect } from '../src/index.ts';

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

test('standalone input never supplies a profile, a source plan, credentials or history deletion', async () => {
    for (const patch of [
        { home: '/tmp' },
        { history: 'delete' },
        { allowClear: true },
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

test('MCP advertises two tools and rejects unauthorized targets and extra actions', async (t) => {
    const client = await connect(t, server(new Set()));
    const list = await client.listTools();
    assert.deepEqual(
        list.tools.map((t) => t.name),
        ['notebook_check', 'notebook_query'],
    );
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
            assert.deepEqual(request, { ...params.arguments, history: 'fresh', timeoutSeconds: 300 });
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
