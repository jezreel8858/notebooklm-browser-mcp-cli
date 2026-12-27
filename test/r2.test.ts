import assert from 'node:assert/strict';
import test from 'node:test';
import { selectBrowserAnswer, type BrowserSnapshot } from '../src/core.ts';
import { compareMarkdown } from '../src/markdown.ts';
import { repairTables } from '../src/tables.ts';
import { citationReport, groupCitations } from '../src/citations.ts';
import { browserReadiness } from '../src/readiness.ts';

const snap = (rows: string[][]): BrowserSnapshot => ({
    answer: rows.flat().join(' '), codeBlocks: [], references: [], complete: true,
    tableCells: [rows.map(row => row.map(text => ({ text, plain: text })))],
});
const copy = (text: string) => ({ status: 'COPIED', method: 'copy', text } as const);
const head = '| ID | Erro |\r\n| --- | --- |\r\n';
const raw = head + '| D-66 | `E-94 | Carga` |\r\n| D-67 | **`OK | Pulso`** e `E-95 | incerta` |\n';
const fixed = raw.replaceAll(' | Carga', ' \\| Carga').replace(' | Pulso', ' \\| Pulso').replace(' | incerta', ' \\| incerta');
const full = snap([['ID', 'Erro'], ['D-66', 'E-94 | Carga'], ['D-67', 'OK | Pulso e E-95 | incerta']]);

test('R2 table preserves line endings, fixes three code pipes and leaves valid native Markdown alone', () => {
    const a = selectBrowserAnswer(full, copy(raw));
    assert.equal(a.format, 'repaired_markdown');
    assert.equal(a.limited, false);
    assert.equal(a.answer, fixed);
    assert.deepEqual(a.table, { escaped_pipes: 3, verified_against_dom: true, original_markdown: raw });
    assert.equal(selectBrowserAnswer(full, copy(fixed)).format, 'native_markdown');
    assert.equal(repairTables(fixed), undefined);
    const extra = '\n\n```ts\nconst x = `A | B`;\n```';
    assert.equal(repairTables(raw + extra)?.text, fixed + extra);
});

test('R2 table keeps unverified truncation limited and rejects ambiguous or unsafe repairs', () => {
    const truncated = snap([['ID', 'Erro'], ['D-66', '`E-94'], ['D-67', '**`OK']]);
    const a = selectBrowserAnswer(truncated, copy(raw));
    assert.equal(a.answer, fixed);
    assert.equal(a.limited, true);
    assert.equal(a.table?.verified_against_dom, false);
    for (const line of ['| a | b | c |', '| a | `x | y |', '| a | `x | y` | z |', '| a |']) {
        assert.equal(repairTables(head + line), undefined);
    }
    for (const suffix of ['<script>alert(1)</script>', '[go](https://example.invalid/)', '![x](x)']) {
        const choice = selectBrowserAnswer(truncated, copy(raw.replace('Carga`', 'Carga`' + suffix)));
        assert.equal(choice.native, 'MISMATCH');
    }
    assert.equal(compareMarkdown(head + '| a b | c |', snap([['ID', 'Erro'], ['a', 'b c']])), 'MISMATCH');
    assert.equal(selectBrowserAnswer(snap([['ID', 'Erro'], ['a', 'b']]), copy(raw)).native, 'MISMATCH');
});

test('R2 citations preserve occurrence indices, separate conflicting labels and never infer a passage', () => {
    const refs = ['1: um', '2: dois', '1: um', '2: outro', null].map((label, i) =>
        ({ label, text: ['1', '2', '1', '2', '3'][i]! }));
    const links = groupCitations(refs);
    assert.deepEqual(links.map(g => [g.status, g.source, g.reference_indices]), [
        ['UNAVAILABLE', 'um', [0, 2]], ['AMBIGUOUS', null, [1, 3]], ['UNAVAILABLE', null, [4]],
    ]);
    assert.equal(citationReport(refs).citation_mapping, 'NOT_CHECKED');
    assert.equal(citationReport(refs, links).citation_mapping, 'PARTIAL');
    assert.equal(citationReport([]).citation_mapping, 'NOT_APPLICABLE');
});

test('R2 isolation reports blocked, empty, continue and candidate routes independently', () => {
    const prior = {
        history_stable: true, chat_layout_known: true, draft_present: false, composer_idle: true,
        prior_user_turns: 1, prior_answers: 1, history_control: false, fresh_chat_control: false,
        clear_history_control: true, selected_sources: 3, previous_answer: null,
    };
    assert.deepEqual(browserReadiness(prior, 'fresh', false, () => true).isolation, {
        status: 'BLOCKED', route: null, policy: 'fresh', requires_empty_notebook: true, can_clear: false,
    });
    assert.equal(browserReadiness(prior, 'continue', false).isolation.status, 'CONTINUE');
    const direct = { ...prior, fresh_chat_control: true };
    assert.equal(browserReadiness(direct, 'fresh', false).isolation.status, 'REQUIRES_VERIFICATION');
    assert.equal(browserReadiness({ ...direct, prior_answers: 0 }, 'fresh', false).failure, 'browser_history_unstable');
    const empty = { ...prior, prior_answers: 0, prior_user_turns: 0 };
    assert.equal(browserReadiness(empty, 'fresh', false).isolation.status, 'EMPTY');
    assert.equal(browserReadiness({ ...empty, draft_present: true }, 'fresh', false).isolation.status, 'BLOCKED');
});
