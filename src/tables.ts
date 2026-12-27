import { marked, type Tokens } from 'marked';

type Row = { width: number; fixed: string; repairs: number };

/** Count actual GFM delimiters. Only pipes inside paired inline-code delimiters can be repaired. */
function row(line: string, protectCode: boolean): Row {
    const value = line.trim();
    let ticks = 0, slashes = 0, pipes = 0, offset = 0, last = -1;
    const parts: string[] = [];
    for (let i = 0; i < value.length; i++) {
        const ch = value[i];
        if (ch === '\\') { slashes++; continue; }
        const escaped = slashes % 2 !== 0;
        slashes = 0;
        if (ch === '`' && protectCode && (ticks || !escaped)) {
            const start = i;
            while (value[i + 1] === '`') i++;
            const n = i - start + 1;
            if (!ticks) ticks = n;
            else if (ticks === n) ticks = 0;
        } else if (ch === '|' && !escaped) {
            if (ticks) {
                parts.push(value.slice(offset, i), '\\');
                offset = i;
            } else {
                pipes++;
                last = i;
            }
        }
    }
    const width = ticks ? -1 : 1 + pipes - Number(value.startsWith('|')) - Number(last === value.length - 1);
    const fixed = parts.length ? line.replace(value, () => parts.join('') + value.slice(offset)) : line;
    return { width, fixed, repairs: parts.length / 2 };
}

export function rectangular(token: Tokens.Table) {
    const lines = token.raw.trimEnd().split('\n');
    return lines.length === token.rows.length + 2 && lines.every(line => row(line, false).width === token.header.length);
}

/** Only edit a uniquely located table token, never matching text inside a code fence. */
export function repairTables(markdown: string) {
    if (!markdown.includes('|')) return undefined;
    const lf = markdown.replace(/\r\n?/g, '\n');
    const tokens = marked.lexer(lf);
    const changes: Array<{ index: number; raw: string; fixed: string; repairs: number }> = [];
    let position = 0;
    for (const token of tokens) {
        if (token.type === 'table' && token.raw.includes('|') && !rectangular(token as Tokens.Table)) {
            const table = token as Tokens.Table;
            const raw = token.raw;
            if (!lf.startsWith(raw, position)) return undefined;
            let repairs = 0;
            const lines = raw.split('\n');
            if (raw.trimEnd().split('\n').length !== table.rows.length + 2) return undefined;
            for (let i = 0; i < table.rows.length + 2; i++) {
                const line = lines[i]!;
                if (row(line, false).width === table.header.length) continue;
                if (i < 2) return undefined;
                const corrected = row(line, true);
                if (!corrected.repairs || corrected.width !== table.header.length) return undefined;
                repairs += corrected.repairs;
                lines[i] = corrected.fixed;
            }
            if (repairs) changes.push({ index: position, raw, fixed: lines.join('\n'), repairs });
        }
        position += token.raw.length;
    }
    if (!changes.length) return undefined;
    let start = 0, repairs = 0;
    const chunks: string[] = [];
    for (const c of changes) {
        chunks.push(lf.slice(start, c.index), c.fixed);
        start = c.index + c.raw.length;
        repairs += c.repairs;
    }
    chunks.push(lf.slice(start));
    const fixed = chunks.join('');
    // Restore original newline conventions without changing unrelated bytes.
    const originalLines = markdown.match(/\r\n?|\n/g) ?? [];
    let i = 0;
    return { text: fixed.replace(/\n/g, () => originalLines[i++] ?? '\n'), repairs };
}
