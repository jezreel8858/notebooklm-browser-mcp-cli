import assert from 'node:assert/strict';
import test from 'node:test';
import { queryBrowserChat, selectBrowserAnswer, type BrowserSnapshot } from '../src/core.ts';
import { compareMarkdown } from '../src/markdown.ts';
import type { CopyResult } from '../src/copy.ts';

const snapshot: BrowserSnapshot = {
    answer: 'Resultado\n1. Primeiro\n2. Segundo',
    codeBlocks: [],
    references: [],
    complete: true,
};
const copied = (text: string): CopyResult => ({ status: 'COPIED', text, method: 'copy' });

test('native copy runs once after three stable readings and preserves the exact Markdown', async () => {
    const text = '## Resultado\r\n\r\n1. **Primeiro**\r\n2. Segundo\r\n';
    let reads = 0, clicks = 0, sends = 0, now = 0;
    const result = await queryBrowserChat({
        prepare: async () => 3,
        submit: async () => { sends++; },
        snapshot: async () => ++reads === 1 ? null : snapshot,
        copy: async (remaining) => {
            assert.equal(remaining, 7000);
            assert.equal(reads, 4);
            clicks++;
            return copied(text);
        },
    }, 10000, { now: () => now, pause: async () => { now += 1000; } });
    assert.deepEqual([sends, clicks], [1, 1]);
    assert.equal(result.answer, text);
    assert.equal(result.partial, false);
    assert.equal(result.browser_capture.format, 'native_markdown');
    assert.equal(result.browser_capture.native_markdown, 'COPIED');
});

test('native copy with lost ordinals, altered text, extra thoughts or reordered items falls back explicitly', () => {
    for (const text of [
        'Resultado\nPrimeiro\nSegundo',
        'Resultado\n1. Primeiro',
        'Resultado\n1. Outro\n2. Segundo',
        'Resultado\n1. Segundo\n2. Primeiro',
        'EXCLUDE_ME\n' + snapshot.answer,
        'Resultado\n1. Primeiro\n2. Segundo\n<script>thoughts</script>',
    ]) {
        const result = selectBrowserAnswer(snapshot, copied(text));
        assert.equal(result.answer, snapshot.answer);
        assert.equal(result.native, 'MISMATCH');
        assert(result.limited);
        assert(!JSON.stringify(result).includes('EXCLUDE_ME'));
    }
    for (const status of ['EMPTY', 'TIMEOUT', 'AMBIGUOUS', 'UNAVAILABLE', 'TOO_LARGE'] as const) {
        const result = selectBrowserAnswer(snapshot, { status });
        assert.equal(result.format, 'rendered_markdown');
        assert(result.limited);
        assert.equal(result.native, status);
    }
});

test('native copy keeps the TypeScript fence and compares whitespace inside code literally', () => {
    const code = 'function f() {\n    return `ok`;\n}\n';
    const text = '```typescript\n' + code + '```';
    const original = { ...snapshot, answer: code, codeBlocks: [code] };
    assert.equal(selectBrowserAnswer(original, copied(text)).answer, text);
    assert.equal(compareMarkdown(text.replace('    ', ' '), original), 'MISMATCH');
    assert.equal(compareMarkdown(code, original), 'MISMATCH');
});

test('native copy can omit a citation marker without dropping the references or changing the Markdown', () => {
    const code = 'flowchart TD\n    A --> B\n';
    const text = 'Código-fonte do diagrama:\n\n```mermaid\n' + code + '```';
    const original = {
        ...snapshot, answer: 'Código-fonte do diagrama [1]:\n' + code,
        withoutCitations: 'Código-fonte do diagrama:\n' + code,
        references: [{text: '1', label: '1: fonte'}],
        codeBlocks: [code],
    };
    const result = selectBrowserAnswer(original, copied(text));
    assert.equal(result.answer, text);
    assert.equal(result.native, 'COPIED');
    assert.match(result.limitations.join(' '), /citation markers/);
    assert.equal(compareMarkdown(text.replace('diagrama', 'outro'), original), 'MISMATCH');
});

test('native copy cannot turn a timeout into a second send', async () => {
    let now = 0, sends = 0, clicks = 0;
    await assert.rejects(queryBrowserChat({
        prepare: async () => 1,
        submit: async () => { sends++; },
        snapshot: async () => snapshot,
        copy: async () => { clicks++; now = 5000; return copied(snapshot.answer); },
    }, 5000, { now: () => now, pause: async () => { now += 1000; } }), /browser_timeout/);
    assert.deepEqual([sends, clicks], [1, 1]);
});
