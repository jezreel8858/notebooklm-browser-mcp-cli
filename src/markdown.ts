import { marked, type MarkedToken, type Token } from 'marked';
import { rectangular, repairTables } from './tables.ts';
import type { BrowserSnapshot } from './core.ts';
import type { CopyResult } from './copy.ts';

export type CopyStatus = CopyResult['status'] | 'NOT_CHECKED' | 'MISMATCH';

const normalize = (value: string) => value.normalize('NFC').replace(/\s+/gu, ' ').trim();

/** Compare the visible projection only. Never render or execute copied HTML. */
function projection(markdown: string, snapshot: BrowserSnapshot, allowOverflow = false) {
    let blocks = 0, tables = 0;
    const tableMatch = (value: string, cell: { text: string; plain: string }) =>
        normalize(value) === normalize(cell.text) || normalize(value) === normalize(cell.plain);
    function project(tokens: Token[]): string {
        return tokens.map((entry) => {
            const token = entry as MarkedToken;
            switch (token.type) {
                case 'code': {
                    const code = snapshot.codeBlocks[blocks++]?.replace(/\r\n?/g, '\n');
                    if (code !== token.text && code !== token.text + '\n') throw new Error('code');
                    return '\n' + token.text + '\n';
                }
                case 'list':
                    return '\n' + token.items.map((item, i) => {
                        const marker = token.ordered ? Number(token.start) + i + '. ' : '- ';
                        return marker + project(item.tokens).trim();
                    }).join('\n') + '\n';
                case 'table': {
                    if (!allowOverflow && !rectangular(token)) throw new Error('table width');
                    const projected = [token.header, ...token.rows].map(row => row.map(cell => project(cell.tokens)));
                    const cells = snapshot.tableCells?.[tables++];
                    if (snapshot.tableCells && (!cells || cells.length !== projected.length ||
                        projected.some((row, i) => row.length !== cells[i]?.length ||
                            row.some((value, j) => !tableMatch(value, cells[i]![j]!))))) throw new Error('table cells');
                    return '\n' + projected.map(row => row.join('\t')).join('\n') + '\n';
                }
                case 'text':
                    return token.tokens ? project(token.tokens) : token.text;
                case 'codespan':
                case 'escape':
                    return token.text;
                case 'strong':
                case 'em':
                case 'del':
                case 'link':
                    return project(token.tokens);
                case 'heading':
                case 'paragraph':
                case 'blockquote':
                    return '\n' + project(token.tokens) + '\n';
                case 'space':
                case 'br':
                case 'hr':
                    return '\n';
                default:
                    throw new Error('unsupported markdown');
            }
        }).join('');
    }

    try {
        const text = normalize(project(marked.lexer(markdown)));
        if (!text || blocks !== snapshot.codeBlocks.length || (snapshot.tableCells && tables !== snapshot.tableCells.length)) return 'MISMATCH';
        if (text === normalize(snapshot.answer)) return 'MATCH';
        if (snapshot.withoutCitations && text === normalize(snapshot.withoutCitations)) return 'DOM_REFERENCES';
    } catch {
        // Unsupported markup or a changed code block must never replace the visible answer.
    }
    return 'MISMATCH';
}

export function compareMarkdown(markdown: string, snapshot: BrowserSnapshot) {
    return projection(markdown, snapshot);
}

export function reconcileTable(markdown: string, snapshot: BrowserSnapshot) {
    try {
        const patch = repairTables(markdown);
        if (!patch) return undefined;
        const result = compareMarkdown(patch.text, snapshot);
        if (result !== 'MISMATCH') return { ...patch, result, verified: true };
        // Only expose a repair of an already truncated UI as explicitly limited.
        if (!snapshot.tableCells?.length) return undefined;
        // Never promote active content that a renderer discarded with an overflow cell.
        marked.walkTokens(marked.lexer(patch.text), token => {
            if ((token.type === 'table' && !rectangular(token as import('marked').Tokens.Table)) ||
                ['html', 'link', 'image'].includes(token.type)) throw new Error('unsafe repair');
        });
        const truncated = projection(markdown, snapshot, true);
        if (truncated === 'MISMATCH') return undefined;
        return { ...patch, result: truncated, verified: false };
    } catch {
        return undefined;
    }
}
