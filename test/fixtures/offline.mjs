import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { browserEnvironment } from '../../dist/runtime.js';

const root = path.join(import.meta.dirname, '..', '..');
const hook = new URL('./length-browser.mjs', import.meta.url).href;
const notebookId = '11111111-2222-4333-8444-555555555555';
export const question = 'Explique a sequência de validação do pedido.';
export const sizes = ['default', 'longer', 'shorter'];

function cli(env, history, responseLength, failure, permissions, timeout, command) {
    const args = ['--import', hook, 'dist/cli.js', command, notebookId];
    if (permissions.sourceMode) args.push('--source-mode', permissions.sourceMode);
    for (const id of permissions.sourceIds ?? []) args.push('--source-id', id);
    for (const name of permissions.sourceNames ?? []) args.push('--source-name', name);
    if (history === 'continue') args.push('--continue');
    if (responseLength) args.push('--response-length', responseLength);
    if (permissions.webSearch) args.push('--web-search');
    if (permissions.googleDrive) args.push('--google-drive');
    const result = spawnSync(process.execPath, args, {
        cwd: root, env, windowsHide: true, input: question, timeout, encoding: 'utf8',
    });
    assert.ifError(result.error);
    assert.equal(result.stderr, '');
    const body = JSON.parse(result.stdout);
    assert.equal(result.status, failure ? 1 : 0, result.stdout);
    return body;
}

async function mcp(env, history, responseLength, failure, permissions, timeout, command) {
    const client = new Client({ name: 'h16-offline', version: '1' });
    const transport = new StdioClientTransport({
        command: process.execPath, cwd: root, env, args: ['--import', hook, 'dist/mcp.js'], stderr: 'pipe',
    });
    try {
        await client.connect(transport);
        const { tools } = await client.listTools();
        const query = tools.find(tool => tool.name === 'notebook_query').inputSchema;
        assert.deepEqual(query.properties.responseLength.enum, sizes);
        assert(!query.required.includes('responseLength'));
        assert(!tools.find(tool => tool.name === 'notebook_check').inputSchema.properties.responseLength);
        for (const key of ['webSearch', 'googleDrive']) {
            assert.equal(query.properties[key].type, 'boolean');
            assert.equal(query.properties[key].default, false);
            assert(!tools.find(tool => tool.name === 'notebook_check').inputSchema.properties[key]);
        }
        const result = await client.callTool({
            name: 'notebook_' + command,
            arguments: { notebookId, ...(command === 'query' ? { question, responseLength } : {}), history, ...permissions },
        }, undefined, { timeout });
        assert.equal(result.isError, failure, JSON.stringify(result.structuredContent));
        assert.deepEqual(result.structuredContent, JSON.parse(result.content[0].text));
        return result.structuredContent;
    } finally {
        await client.close();
    }
}

export async function exercise(t, {
    port, history, initial, requested, fault, apps, permissions = {}, command = 'query', sources, failure = false,
}) {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'h16-'));
    t.after(() => {
        assert.equal(path.dirname(home), os.tmpdir());
        assert.match(path.basename(home), /^h16-[a-zA-Z0-9]+$/);
        fs.rmSync(home, { recursive: true, force: true });
    });
    const env = {
        ...browserEnvironment(), NOTEBOOKLM_BROWSER_HOME: home, NOTEBOOKLM_BROWSER_IDS: notebookId,
        ...(process.env.SMOKE_CHROMIUM ? { SMOKE_CHROMIUM: process.env.SMOKE_CHROMIUM } : {}),
    };
    fs.writeFileSync(path.join(home, 'scenario.json'), JSON.stringify({ initial, fault, apps, sources }));
    const run = port === 'cli' ? cli : mcp;
    const result = await run(env, history, requested, Boolean(failure || fault || apps?.fault),
        permissions, apps?.modelMs ? 110000 : 60000, command);
    const observed = JSON.parse(fs.readFileSync(path.join(home, 'observed.json'), 'utf8'));
    const { events, requests, launches, errors, url } = observed;
    t.diagnostic(JSON.stringify({ port, history, initial, requested, fault, permissions, appFault: apps?.fault, ...observed, status: result.status,
        length: result.browser_capture?.response_length ?? result.response_length, category: result.category }));
    assert.deepEqual({ launches, requests, errors, url }, { launches: 1, requests: 0, errors: [], url: 'about:blank' });
    assert(!events.includes('wrong'));
    return { result, observed };
}
