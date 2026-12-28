import assert from 'node:assert/strict';

import { createRequire } from 'node:module';
import test from 'node:test';

import { browserChatDom, inspectBrowserAnswer, inspectBrowserTranscript, inspectChatLayout } from '../src/dom.ts';
import { copyResponseInPage } from '../src/copy.ts';
import { selectBrowserAnswer, compareBrowserQuestion, matchesBrowserInput, queryBrowserChat } from '../src/core.ts';
export function literal(text: string) {
    let size = 3;
    for (const m of text.matchAll(/~+/g)) size = Math.max(size, m[0].length + 1);
    const fence = '~'.repeat(size);
    return fence + '\n' + text + '\n' + fence;
}

import { sourceControls, sourceIdentityCheck, sourceInventory } from '../src/sources.ts';
import { browserChat, checkBrowserNotebook, listBrowserSources, recoverBrowserTurn } from '../src/ui.ts';
import { inspectCitations } from '../src/citations.ts';
import { disabledApps } from './fixtures/apps.ts';
import { browserReadiness } from '../src/readiness.ts';

interface SmokeLocator {
    fill(value: string): Promise<void>;
    inputValue(): Promise<string>;
    count(): Promise<number>;
    evaluate<T, A>(fn: (element: HTMLElement, arg: A) => T, arg: A): Promise<T>;
    evaluateAll<T, A>(fn: (elements: HTMLElement[], arg: A) => T, arg: A): Promise<T>;
}

interface SmokePage {
    setContent(html: string): Promise<void>;
    locator(selector: string): SmokeLocator;
}

interface SmokePlaywright {
    chromium: {
        launch(options: { channel?: 'chrome'; executablePath?: string; headless: true }): Promise<{
            newPage(): Promise<SmokePage>;
            close(): Promise<void>;
        }>;
    };
}

const require = createRequire(import.meta.url);
const diagram = 'sequenceDiagram\n    A->>B: request\n    B-->>A: response';
const user =
    '<mat-card class="from-user-message-card-content">' +
    '<mat-card-content class="from-user-message-inner-content">' +
    '<div data-testid="chat-message-text"><h2>Tarefa</h2><p>Mapeie o fluxo.</p><button>Copiar</button></div>' +
    '</mat-card-content></mat-card>';
const answer =
    '<mat-card class="to-user-message-card-content">' +
    '<mat-card-content class="message-content to-user-message-inner-content">' +
    '<div data-testid="chat-message-text" class="message-text-content" aria-live="polite">' +
    '<labs-tailwind-doc-viewer><element-list-renderer>' +
    '<thinking-chain-view><p>EXCLUDE_ME</p><pre><code>internal</code></pre>' +
    '<button aria-label="copy response">copy</button></thinking-chain-view>' +
    '<labs-tailwind-structural-element-view-v2><paragraph-element-view><p>Resposta fundamentada</p>' +
    '<button class="citation-marker" aria-label="Fonte 1">1</button></paragraph-element-view>' +
    '</labs-tailwind-structural-element-view-v2>' +
    '<labs-tailwind-structural-element-view-v2><code-block-element-view><pre><code>' +
    diagram.replaceAll('>', '&gt;') +
    '</code></pre></code-block-element-view></labs-tailwind-structural-element-view-v2>' +
    '<p>Conclusão preservada</p></element-list-renderer></labs-tailwind-doc-viewer>' +
    '</div></mat-card-content><button aria-label="Copiar resposta">Copiar</button></mat-card>';

test('Chromium DOM smoke: exact source selection and submit guard, cards, unique turns, final answer and Mermaid', async () => {
    const playwright = require('playwright') as SmokePlaywright;
    const browser = await playwright.chromium.launch({
        ...(process.env.SMOKE_CHROMIUM
            ? { executablePath: process.env.SMOKE_CHROMIUM }
            : { channel: 'chrome' as const }),
        headless: true,
    });
    try {
        await verifyNativeCopy(await browser.newPage());
        const page = await browser.newPage();
        await verifySelection(page);
        await verifySubmitSelection(page);
        await verifyGroupedSources(page);
        await page.setContent('<textarea></textarea>');
        const field = page.locator('textarea');
        const windowsQuestion = '## Tarefa\r\n    A -> B\r\n\r\nFim';
        await field.fill(windowsQuestion);
        const value = await field.inputValue();
        assert.equal(value, '## Tarefa\n    A -> B\n\nFim');
        assert(matchesBrowserInput(value, windowsQuestion));
        assert(!matchesBrowserInput(value.slice(0, -1), windowsQuestion));
        assert(!matchesBrowserInput(value.replace('    ', ' '), windowsQuestion));
        const selectors = browserChatDom;
        const layout = () => page.locator('body').evaluate(inspectChatLayout, selectors);
        const capture = (enabled: boolean) =>
            page.locator(selectors.answer).evaluate(inspectBrowserAnswer, { selectors, capture: enabled });
        for (const html of [
            user + answer,
            '<div class="from-user-container">' + user + '</div><div class="to-user-container">' + answer + '</div>',
            user.replace('from-user-message-card-content', 'unclassified') +
                answer.replace('to-user-message-card-content', 'unclassified'),
        ]) {
            await page.setContent(html);
            const observed = await layout();
            assert.equal(observed.user_turns, 1);
            assert.equal(observed.answers, 1);
            assert.equal(observed.unclassified_bodies, 0);
            assert.equal(observed.ambiguous_turns, 0);
            assert.equal(await page.locator(selectors.turns).count(), 2);
            const transcript = await page.locator(selectors.turns).evaluateAll(inspectBrowserTranscript, {
                selectors,
                question: '## Tarefa\nMapeie o fluxo.',
                diagnostics: false,
            });
            assert.deepEqual(transcript.turns, [
                { role: 'user', matchesQuestion: true },
                { role: 'answer', matchesQuestion: false },
            ]);
            assert.deepEqual(transcript.latestCandidates, []);
            const result = await capture(true);
            // The inner-content-only layout has no scoped final copy control.
            if (html.includes('class="unclassified"')) assert.equal(result.complete, false);
            else assert.equal(result.complete, true);
            assert.equal(result.thinking_components, 1);
            assert.equal(result.mermaid_block_count, 1);
            assert.equal(result.citation_marker_count, 1);
            assert.deepEqual(result.codeBlocks, [diagram]);
            assert(!result.answer.includes('EXCLUDE_ME'));
            assert(result.answer.includes('Conclusão preservada'));
            assert.equal((await capture(false)).answer, '');
        }
        await page.setContent(
            '<div class="new-user-message"><div data-testid="chat-message-text">PRIVATE_TEST_CONTENT</div></div>',
        );
        const unknown = await layout();
        assert.equal(unknown.unclassified_bodies, 1);
        assert.equal(unknown.unclassified_body_ancestors[0]?.[1]?.classes[0], 'new-user-message');
        assert(!JSON.stringify(unknown).includes('PRIVATE_TEST_CONTENT'));
        await page.setContent(user + answer.replace('<button aria-label="Copiar resposta">Copiar</button>', ''));
        assert.equal((await capture(true)).complete, false);
        await page.setContent('<div class="to-user-container">' + answer + answer + '</div>');
        assert.equal((await layout()).ambiguous_turns, 1);
        assert.equal((await capture(true)).complete, false);
    } finally {
        await browser.close();
    }
});

// The user card contains Markdown rendered by the site, including the three
// fenced literals emitted for a text-only investigation with an omitted item.
const inlineQuestion = [
    '## Tarefa\nInvestigue.',
    '# Investigação TEST-123',
    '## Solicitação',
    literal('Verifique TEST-123.'),
    '## Contexto',
    literal('A ~~~ B\n    C < D'),
    '## Lacunas',
    literal('ATT01 omitido.'),
]
    .join('\n\n')
    .replaceAll('\n', '\r\n');
const inlineCard = user.replace(
    '<h2>Tarefa</h2><p>Mapeie o fluxo.</p>',
    '<div class="md3-body-text" role="heading" aria-level="3"><h2>Tarefa</h2><p>Investigue.</p>' +
        '<h1>Investigação TEST-123</h1><h2>Solicitação</h2><pre><code>Verifique TEST-123.\n</code></pre>' +
        '<h2>Contexto</h2><pre><code>A ~~~ B\n    C &lt; D\n</code></pre>' +
        '<h2>Lacunas</h2><pre><code>ATT01 omitido.</code></pre></div>',
);

async function verifyInlineQuestion(page: SmokePage) {
    const selectors = browserChatDom;
    const inspect = (question: string) =>
        page.locator(selectors.turns).evaluateAll(inspectBrowserTranscript, { selectors, question, diagnostics: true });
    const observed = await inspect(inlineQuestion);
    assert.equal(observed.latestQuestionStructure?.code_blocks, 3);
    const comparison = compareBrowserQuestion(inlineQuestion, observed.latestCandidates);
    assert(comparison.matching_variants.includes('body_fenced_markdown'));
    assert(!JSON.stringify(comparison).includes('TEST-123'));
    for (const different of [
        inlineQuestion.replace('ATT01', 'ATT02'),
        inlineQuestion.replace('    C', ' C'),
        inlineQuestion.replace(/Verifique TEST-123\.|ATT01 omitido\./g, (s) =>
            s.startsWith('ATT') ? 'Verifique TEST-123.' : 'ATT01 omitido.',
        ),
        inlineQuestion.replace('## Contexto', '## Outro'),
        inlineQuestion.slice(0, -8),
        inlineQuestion + '\nExtra',
    ])
        assert.equal((await inspect(different)).turns[0]?.matchesQuestion, false);
    await page.setContent(inlineCard.replace('<pre><code>ATT01 omitido.</code></pre>', '<p>ATT01 omitido.</p>'));
    assert.equal((await inspect(inlineQuestion)).turns[0]?.matchesQuestion, false);
    await page.setContent(inlineCard.replace('<code>ATT01', '<code class="language-ts">ATT01'));
    const mixed = inlineQuestion.replace(/~~~\r\nATT01 omitido\.\r\n~~~$/, '```ts\nATT01 omitido.\n```');
    assert.equal((await inspect(mixed)).turns[0]?.matchesQuestion, true);
    assert.equal((await inspect(inlineQuestion)).turns[0]?.matchesQuestion, false);
}

async function verifySubmitSelection(page: SmokePage) {
    const request = {
        notebookId: '11111111-2222-3333-4444-555555555555',
        question: inlineQuestion,
        timeoutSeconds: 30,
        sourcePlan: { available: ['one', 'two'], selected: ['one'], temporary: [] },
    };
    const html =
        '<div class="single-source-container" data-source-id="one"><input type="checkbox" checked></div>' +
        '<div class="single-source-container" data-source-id="two"><input type="checkbox" checked></div>' +
        '<div>' + disabledApps + '<textarea class="query-box-input" placeholder="Faça uma pergunta ou crie algo"></textarea>' +
        '<button class="submit-button" aria-label="Enviar" onclick="this.dataset.submitted=1">Enviar</button></div>';
    // Only navigation is replaced. The adapter uses actual Chromium locators, fill and click.
    type Page = Parameters<typeof browserChat>[0];
    const chromium: Page = page as Page & SmokePage;
    const local: Page = {
        goto: () => page.setContent(html),
        url: () => 'https://notebook.google.com/notebook/' + request.notebookId,
        locator: (selector) => chromium.locator(selector),
        getByRole: (role, options) => chromium.getByRole(role, options),
    };
    const submitted = () => page.locator('button[data-submitted]').count();
    const history = 'fresh' as const;
    const prior = {
        ...local,
        goto: () => page.setContent(user + answer + '<div class="cover-subtitle-source-count">2 fontes</div>' + html),
    };
    const observed = await checkBrowserNotebook(
        prior,
        request.notebookId,
        history,
        undefined,
        request.sourcePlan.available,
    );
    assert.equal(observed.source_identity?.matched, true);
    assert.equal(browserReadiness(observed, history, true).failure, 'browser_fresh_chat');
    assert.equal(observed.query_submitted, false);
    assert.equal(await submitted(), 0);
    await assert.rejects(browserChat(prior, request, history).prepare(), /browser_fresh_chat/);
    assert.equal(await page.locator('input:checked').count(), 2);
    assert.equal(await page.locator('textarea').inputValue(), '');
    assert.equal(await page.locator('.from-user-message-card-content').count(), 1);
    assert.equal(await submitted(), 0);
    // The notebook settings menu, not the overflow menu of a source or a response.
    const clear = 'document.querySelector("#prior")?.remove();document.body.dataset.cleared="1"';
    const menu =
        '<nb-icon-button fonticonname="more_vert" aria-label="Configuração do notebook">' +
        '<button aria-haspopup="menu" aria-expanded="false" aria-label="Configuração do notebook" onclick="document.querySelector(\'#menu\').hidden=false">⋮</button></nb-icon-button>' +
        '<div class="mat-mdc-menu-content" hidden id="menu"><button role="menuitem">Copiar notebook</button>' +
        '<button mat-menu-item role="menuitem" onclick="this.parentElement.hidden=true;document.querySelector(\'#confirm\').hidden=false">' +
        '<mat-icon aria-hidden="true">delete</mat-icon><span class="mat-mdc-menu-item-text"><div class="chat-history-menu-item">' +
        '<span>Excluir histórico de conversa</span><span class="chat-history-menu-item-subtitle">O histórico de conversas é particular.</span>' +
        '</div></span></button></div>' +
        '<div id="confirm" hidden role="dialog"><h2>Excluir histórico de conversa?</h2><button>Cancelar</button>' +
        "<button onclick='this.parentElement.hidden=true;" +
        clear +
        "'>Excluir</button></div>" +
        '<button onclick="document.body.dataset.wrong=1">Excluir</button>';
    const withMenu = (options = menu) => ({
        ...local,
        goto: () =>
            page.setContent(
                '<div id="prior">' +
                    user +
                    answer +
                    '</div>' +
                    options +
                    '<div class="cover-subtitle-source-count">2 fontes</div>' +
                    html,
            ),
    });
    const capable = await checkBrowserNotebook(
        withMenu(),
        request.notebookId,
        history,
        undefined,
        request.sourcePlan.available,
    );
    assert.equal(capable.clear_history_control, true);
    assert.equal(browserReadiness(capable, history, true).failure, 'browser_fresh_chat');
    assert.equal(browserReadiness(capable, history, true, () => false).failure, 'browser_history_protected');
    assert.equal(browserReadiness(capable, history, true, () => true).fresh, 'clear_history');
    assert.equal(await page.locator('#menu:visible, body[data-cleared]').count(), 0);
    await assert.rejects(browserChat(withMenu(), request, history).prepare(), /browser_fresh_chat/);
    await assert.rejects(browserChat(withMenu(), request, history, () => false).prepare(), /browser_history_protected/);
    for (const unsafe of [
        menu
            .replace('Excluir histórico de conversa?', 'Excluir notebook?')
            .replace(
                '</span><span class="chat-history-menu-item-subtitle">',
                '</span> <span class="chat-history-menu-item-subtitle">',
            ),
        menu.replace('<button>Cancelar</button>', '<button>Excluir</button>'),
        menu.replace(
            'this.parentElement.hidden=true;document',
            "document.querySelector('textarea').value='draft';this.parentElement.hidden=true;document",
        ),
    ]) {
        await assert.rejects(
            browserChat(withMenu(unsafe), request, history, () => true).prepare(),
            /browser_fresh_chat|browser_draft_present/,
        );
        assert.equal(await page.locator('#prior').count(), 1);
        assert.equal(await page.locator('#confirm:visible').count(), 1);
        assert.equal(await page.locator('body[data-cleared],body[data-wrong],button[data-submitted]').count(), 0);
    }
    assert.equal(browserReadiness(capable, history, false).isolation.requires_empty_notebook, true);
    const delayed = '<button onclick="setTimeout(()=>document.querySelector(\'#routes\').hidden=false,180)">Histórico de conversas</button>' +
        '<div role="menu" id="routes" hidden><button role="menuitem" onclick="this.parentElement.hidden=true;' +
        'document.querySelector(\'#prior\').remove()">Iniciar uma nova conversa</button></div>';
    const byMenu = browserChat(withMenu(delayed), request, history, () => assert.fail());
    assert.equal(await byMenu.prepare(), 1);
    assert.equal(await page.locator('#prior:visible, #routes:visible').count(), 0);
    assert.equal(await byMenu.restoreSources?.(), 'RESTORED');
    for (const unsafe of [
        '<button data-source-id="fake" onclick="document.body.dataset.wrong=1">Nova conversa</button>',
        '<div class="to-user-container"><button onclick="document.body.dataset.wrong=1">Nova conversa</button></div>',
        '<button>Nova conversa</button><button>Nova conversa</button>',
        '<button>Iniciar uma nova conversa</button>',
    ]) {
        await assert.rejects(browserChat(withMenu(unsafe), request, history, () => true).prepare(),
            /browser_fresh_chat|browser_history_unstable|browser_chat_layout/);
        assert.equal(await page.locator('body[data-wrong], body[data-cleared],button[data-submitted]').count(), 0);
        assert.equal(await page.locator('textarea').inputValue(), '');
    }
    const nested = menu.replace('<div id="confirm" hidden role="dialog"><h2>Excluir histórico de conversa?</h2>',
        '<mat-dialog-container role="dialog" id="confirm" hidden><div role="dialog">' +
        '<h2>Excluir o histórico de conversa deste notebook</h2>')
        .replace("this.parentElement.hidden=true;" + clear, "this.parentElement.parentElement.hidden=true;" + clear)
        .replace('Excluir</button></div>', 'Excluir</button></div></mat-dialog-container>');
    // CLI/MCP opt into the destructive route only for query(fresh).
    const standalone = { notebookId: request.notebookId, question: inlineQuestion, timeoutSeconds: 45 };
    const readyToClear = browserReadiness(capable, 'fresh', false, undefined, true);
    assert.equal(readyToClear.isolation.status, 'REQUIRES_VERIFICATION');
    assert.equal(readyToClear.isolation.route, 'clear_history');
    assert.equal(readyToClear.isolation.can_clear, true);
    assert.equal(browserReadiness(capable, 'continue', false, undefined, true).isolation.can_clear, false);
    assert.equal(browserReadiness(capable, 'fresh', true, undefined, true).failure, 'browser_fresh_chat');
    assert.equal(browserReadiness({ ...capable, draft_present: true }, history, false, undefined, true).isolation.can_clear, false);
    const afterClear = '<div class="cover-subtitle-source-count">2 fontes</div>' + html;
    const auto = (options: string, after = afterClear) => {
        const first = withMenu(options);
        const states: string[] = [];
        let visits = 0;
        const driver = { ...first, goto: async () => {
            visits++;
            if (visits === 1) return first.goto();
            assert.equal(visits, 2);
            assert.equal(await page.locator('body[data-cleared]').count(), 1);
            assert.equal(await page.locator('textarea').inputValue(), '');
            return page.setContent(after);
        }};
        return { states, chat: browserChat(driver, standalone, 'fresh', undefined, state => states.push(state)) };
    };
    const cleaned = auto(nested);
    assert.equal(await cleaned.chat.prepare(), 2);
    assert.deepEqual(cleaned.states, ['requested', 'confirming', 'cleared', 'verified_empty']);
    assert.equal(await page.locator('textarea').inputValue(), inlineQuestion.replaceAll('\r\n', '\n'));
    assert.equal(await submitted(), 0);
    const reappeared = auto(nested, user + answer + afterClear);
    await assert.rejects(reappeared.chat.prepare(), /browser_fresh_chat/);
    assert.deepEqual(reappeared.states, ['requested', 'confirming', 'cleared']);
    assert.equal(await page.locator('textarea').inputValue(), '');
    assert.equal(await submitted(), 0);
    const replacedTurn = auto(menu.replace("document.querySelector('#confirm').hidden=false",
        "document.querySelector('#prior').querySelector('[data-testid=chat-message-text]').textContent='Mudou';" +
        "document.querySelector('#confirm').hidden=false"));
    await assert.rejects(replacedTurn.chat.prepare(), /browser_history_changed/);
    assert.deepEqual(replacedTurn.states, ['requested']);
    for (const bad of [
        menu.replace('Excluir histórico de conversa?', 'Excluir notebook?'),
        menu.replace('>delete<', '>delete_forever<'),
        menu.replace('<button>Cancelar</button>', '<button>Excluir</button>'),
        menu.replace('class="chat-history-menu-item"', 'class="other-item"'),
    ]) {
        await assert.rejects(auto(bad).chat.prepare(), /browser_fresh_chat/);
        assert.equal(await page.locator('body[data-cleared],body[data-wrong],button[data-submitted]').count(), 0);
        assert.equal(await page.locator('textarea').inputValue(), '');
    }
    const continuing = browserChat(withMenu(nested), standalone, 'continue');
    assert.equal(await continuing.prepare(), 2);
    assert.equal(await page.locator('#prior').count(), 1);
    assert.equal(await page.locator('#menu:visible,body[data-cleared],button[data-submitted]').count(), 0);
    await assert.rejects(browserChat(withMenu(nested), standalone, 'fresh').prepare(), /browser_fresh_chat/);
    assert.equal(await page.locator('#prior').count(), 1);
    const byConsent = browserChat(withMenu(nested), request, history, () => true);
    assert.equal(await byConsent.prepare(), 1);
    assert.equal(await page.locator('body[data-cleared]').count(), 1);
    assert.equal(await submitted(), 0);
    assert.equal(await byConsent.restoreSources?.(), 'RESTORED');
    const newChat = browserChat(
        withMenu(menu + '<button onclick="document.querySelector(\'#prior\').remove()">Nova conversa</button>'),
        request,
        history,
        () => assert.fail(),
    );
    assert.equal(await newChat.prepare(), 1);
    assert.equal(await page.locator('body[data-cleared],#menu:visible').count(), 0);
    assert.equal(await newChat.restoreSources?.(), 'RESTORED');
    const immediate = browserChat(
        withMenu(menu.replace("document.querySelector('#confirm').hidden=false", clear.replaceAll('"', "'"))),
        request,
        history,
        () => true,
    );
    assert.equal(await immediate.prepare(), 1);
    assert.equal(await page.locator('body[data-cleared]').count(), 1);
    assert.equal(await submitted(), 0);
    assert.equal(await immediate.restoreSources?.(), 'RESTORED');
    const chat = browserChat(withMenu(), request, 'fresh', () => true);
    const native = 'TEST-123 [2] verificado. [1]\n\n```mermaid\n' + diagram + '\n```\n\n**Conclusão preservada**';
    const result = await queryBrowserChat(
        {
            ...chat,
            async submit() {
                await chat.submit();
                await page.locator('textarea').fill('');
                const reply = answer.replace(
                    'Resposta fundamentada',
                    'TEST-123<button class="citation-marker"><span aria-label="2: Fonte">2</span></button>' +
                        '<button class="citation-marker"><mat-icon aria-hidden="true">more_horiz</mat-icon></button> verificado.',
                );
                await page
                    .locator('body')
                    .evaluate((body, pair) => body.insertAdjacentHTML('afterbegin', pair), inlineCard + reply);
                await page.locator('body').evaluate((body, markdown) => {
                    const button = body.querySelector<HTMLButtonElement>('button[aria-label="Copiar resposta"]')!;
                    button.setAttribute('aria-label', 'Copiar resposta de modelo para a área de transferência');
                    button.innerHTML = '<mat-icon aria-hidden="true">copy</mat-icon>';
                    button.onclick = () => {
                        body.dataset.copies = String(Number(body.dataset.copies ?? '0') + 1);
                        const input = document.createElement('textarea');
                        body.append(input);
                        input.value = markdown;
                        input.select();
                        document.execCommand('copy');
                        input.remove();
                    };
                }, native);
            },
        },
        60_000,
    );
    assert.equal(await submitted(), 1);
    assert.equal(result.browser_capture.selected_source_count, 1);
    assert.equal(result.browser_capture.history?.cleared, true);
    assert.equal(await page.locator('body[data-cleared]:not([data-wrong])').count(), 1);
    assert.equal(result.partial, false);
    assert.equal(result.answer, native);
    assert.equal(result.browser_capture.native_markdown, 'COPIED');
    assert.equal(await page.locator('body[data-copies="1"]').count(), 1);
    assert(result.answer.includes('TEST-123 [2] verificado.'));
    assert(!result.answer.includes('more_horiz'));
    assert(result.answer.includes(diagram));
    assert.deepEqual(result.references, [
        { text: '2', label: '2: Fonte' },
        { text: '1', label: 'Fonte 1' },
    ]);
    assert.equal(await chat.restoreSources?.(), 'RESTORED');
    const recover = (confirm = async () => true, target = request.notebookId, question = request.question) =>
        recoverBrowserTurn(local, target, question, 'BROWSER_TURN_QUESTION', confirm);
    const historical = await recover();
    assert(historical);
    assert(historical.partial);
    assert.equal(historical.answer, native);
    assert(historical.answer.includes('TEST-123 [2] verificado.'));
    assert.deepEqual(historical.references, result.references);
    assert.equal(historical.browser_capture.request_attribution, 'OPERATOR_CONFIRMED');
    assert.equal(await recover(async () => false), undefined);
    assert.equal(await page.locator('body[data-copies="2"]').count(), 1);
    assert.equal(await submitted(), 1);
    await assert.rejects(recover(undefined, 'another'), /browser_target/);
    await assert.rejects(recover(undefined, request.notebookId, request.question + '!'), /browser_turn_correlation/);
    await assert.rejects(
        recover(async () => {
            await page.setContent(inlineCard + answer + html);
            return true;
        }),
        /browser_history_changed/,
    );
    for (const invalid of [
        inlineCard + answer + inlineCard + answer,
        inlineCard + answer + answer,
        inlineCard + answer + user,
        inlineCard,
    ]) {
        await page.setContent(invalid + html);
        await assert.rejects(recover(), /browser_turn_correlation/);
        assert.equal(await submitted(), 0);
    }
    await page.setContent(inlineCard + answer + html);
    await page.locator('textarea').fill('rascunho');
    await assert.rejects(recover(), /browser_history_unstable/);
    assert.equal(await page.locator('textarea').inputValue(), 'rascunho');
    assert.equal(await submitted(), 0);
    await verifyInlineQuestion(page);
    const changed = browserChat(local, request, 'fresh');
    await changed.prepare();
    await page.locator('input').evaluateAll((elements) => elements.forEach((item) => item.click()), null);
    await assert.rejects(changed.submit(), /browser_sources/);
    assert.equal(await submitted(), 0);
    assert.equal(await changed.restoreSources?.(), 'CHECK_REQUIRED');
}

async function verifyGroupedSources(page: SmokePage) {
    const notebookId = '11111111-2222-3333-4444-555555555555';
    const available = Array.from({ length: 43 }, (_, i) => '11111111-2222-4333-8444-' + String(i).padStart(12, '0'));
    const selected = available.slice(4, 18);
    const request = {
        notebookId,
        question: 'Teste de grupos',
        timeoutSeconds: 30,
        sourcePlan: { available, selected, temporary: [] },
    };
    type Page = Parameters<typeof browserChat>[0];
    const chromium = page as Page & SmokePage;
    const local: Page = {
        url: () => 'https://notebook.google.com/notebook/' + notebookId,
        locator: (selector) => chromium.locator(selector),
        getByRole: (role, options) => chromium.getByRole(role, options),
        goto: async () => {
            await page.setContent(
                '<aside><input id="master" type="checkbox" aria-label="Selecionar tudo" checked>' +
                    '<button aria-haspopup="menu" aria-expanded="false" onclick="this.dataset.unexpected=1">Menu</button></aside>' +
                    '<div><button aria-expanded="false" onclick="this.dataset.unexpected=1">Outro</button><input type="checkbox"></div>' +
                    '<div class="cover-subtitle-source-count">43 fontes</div>' +
                    '<div>' + disabledApps + '<textarea class="query-box-input" placeholder="Faça uma pergunta ou crie algo"></textarea><span id="selected">43 fontes</span>' +
                    '<button class="submit-button" aria-label="Enviar" onclick="this.dataset.submitted=1">Enviar</button></div>',
            );
            await page.locator('aside').evaluate((panel, ids) => {
                const master = panel.querySelector<HTMLInputElement>('#master')!;
                for (let i = 0; i < 9; i++) {
                    const group = document.createElement('section');
                    group.innerHTML =
                        '<button aria-expanded="false">Grupo</button><input type="checkbox" checked><div></div>';
                    const button = group.querySelector('button')!;
                    if (i === 8) {
                        button.removeAttribute('aria-expanded');
                        button.innerHTML = '<mat-icon>chevron_right</mat-icon>';
                    }
                    const list = group.querySelector('div')!;
                    group.querySelector('input')!.onclick = () => {
                        group.dataset.unexpected = '1';
                    };
                    button.onclick = () => {
                        const icon = button.querySelector('mat-icon');
                        const open = icon
                            ? icon.textContent === 'chevron_right'
                            : button.getAttribute('aria-expanded') === 'false';
                        if (icon) icon.textContent = open ? 'expand_more' : 'chevron_right';
                        else button.setAttribute('aria-expanded', String(open));
                        if (!open) {
                            if (list.querySelector('input:not(:checked)')) group.dataset.unexpected = '1';
                            list.replaceChildren();
                            return;
                        }
                        setTimeout(() => {
                            for (const id of ids.slice(i * 5, i * 5 + 5)) {
                                const row = document.createElement('div');
                                row.className = i === 8 ? 'test-alternative' : 'single-source-container';
                                // Some source components own the ID outside the clickable row.
                                const owner = i % 2 ? document.createElement('source-item') : row;
                                row.dataset.testKey = id;
                                if (owner !== row) owner.append(row);
                                if (i === 2) {
                                    row.dataset.testid = 'source-item';
                                    row.innerHTML =
                                        '<div><button data-testid="source-item-more-button" aria-label="Mais" aria-haspopup="menu" aria-expanded="false" id="source-item-more-button-' +
                                        id +
                                        '" onclick="this.dataset.unexpected=1"></button></div>' +
                                        '<mat-checkbox><input type="checkbox" id="mat-mdc-checkbox-' +
                                        id.slice(-2) +
                                        '-input" checked></mat-checkbox>';
                                } else {
                                    owner.dataset.sourceId = id;
                                    row.innerHTML = '<input type="checkbox" checked>';
                                }
                                row.onchange = () => {
                                    const count = panel.querySelectorAll('[data-test-key] input:checked').length;
                                    // A binary "select all" is empty for a subset.
                                    master.checked = count === ids.length;
                                    document.querySelector('#selected')!.textContent = count + ' fontes';
                                };
                                list.append(owner);
                            }
                        }, 45);
                    };
                    panel.append(group);
                }
            }, available);
        },
    };
    const open = () =>
        page.locator('aside section button[aria-expanded=true], mat-icon:text-is("expand_more")').count();
    const inventory = await listBrowserSources(local, notebookId);
    assert.deepEqual(inventory, available.map(id => ({ id, name: null, selected: true })));
    assert.equal(await open(), 0);
    assert.equal(await page.locator('[data-unexpected],[data-submitted]').count(), 0);
    const check = await checkBrowserNotebook(local, notebookId, 'fresh', undefined, available);
    assert.deepEqual(check.source_identity, {
        inventory_count: 43,
        observed_count: 43,
        matched: true,
        groups_opened: 9,
    });
    assert.equal(check.source_selection.rows_checked, 43);
    assert.equal(check.query_submitted, false);
    assert.equal(await open(), 0);
    assert.equal(await page.locator('[data-unexpected],[data-submitted]').count(), 0);

    const interrupted = {
        ...local,
        goto: async () => {
            await local.goto(local.url(), { waitUntil: 'domcontentloaded', timeout: 1000 });
            await page.locator('section:first-of-type button').evaluate((button) => {
                button.addEventListener('click', () => button.replaceWith(button.cloneNode(true)), { once: true });
            }, null);
        },
    };
    const failed = await checkBrowserNotebook(interrupted, notebookId, 'fresh', undefined, available);
    assert.equal(failed.source_identity?.reason, 'group_restore_failed');
    assert.equal(browserReadiness(failed, 'fresh', true).failure, 'browser_sources');
    assert.equal(await open(), 1);
    assert.equal(await page.locator('[data-unexpected],[data-submitted]').count(), 0);
    await assert.rejects(listBrowserSources(interrupted, notebookId), /browser_sources_restore/);

    const partial = {
        ...local,
        goto: async () => {
            await local.goto(local.url(), { waitUntil: 'domcontentloaded', timeout: 1000 });
            await page.locator('section:first-of-type button').evaluate((button) => button.click(), null);
        },
    };
    const chat = browserChat(partial, request, 'fresh');
    assert.equal(await chat.prepare(), 14);
    assert.equal(await page.locator('#master:checked').count(), 0);
    assert.equal(await open(), 9);
    assert.deepEqual(
        await page
            .locator('[data-test-key] input:checked')
            .evaluateAll(
                (boxes) => boxes.map((box) => box.closest<HTMLElement>('[data-test-key]')!.dataset.testKey),
                null,
            ),
        selected,
    );
    await chat.submit();
    assert.equal(await page.locator('[data-submitted]').count(), 1);
    assert.equal(await chat.restoreSources?.(), 'RESTORED');
    assert.equal(await open(), 1);
    assert.equal(await page.locator('section:first-of-type button[aria-expanded=true]').count(), 1);
    assert.equal(await page.locator('[data-unexpected]').count(), 0);

    const changed = browserChat(
        local,
        { ...request, sourcePlan: { ...request.sourcePlan, selected: available } },
        'fresh',
    );
    assert.equal(await changed.prepare(), 43);
    await page
        .locator('section:first-of-type button')
        .evaluate((button) => button.replaceWith(button.cloneNode(true)), null);
    assert.equal(await changed.restoreSources?.(), 'CHECK_REQUIRED');
    assert.equal(await open(), 1);
    assert.equal(await page.locator('[data-unexpected],[data-submitted]').count(), 0);
}

async function verifySelection(page: SmokePage) {
    const row = (id: string, checked = true) =>
        '<div class="single-source-container" data-source-id="' +
        id +
        '"><input type="checkbox" ' +
        (checked ? 'checked' : '') +
        '></div>';
    await page.setContent(row('one') + row('two') + row('attachment'));
    const rows = page.locator('.single-source-container');
    const plan = {
        available: ['attachment', 'one', 'two'],
        selected: ['one', 'attachment'],
        temporary: ['attachment'],
    };
    const settings = {
        master_matches: 1,
        master_state: 'mixed' as const,
        composer_count: 2,
        notebook_count: 3,
        rows_checked: 2,
        rows_mixed: 0,
        rows_unchecked: 1,
        rows_unknown: 0,
    };
    assert.deepEqual(await sourceIdentityCheck(rows, plan.available), {
        inventory_count: 3,
        observed_count: 3,
        matched: true,
    });
    assert.equal((await sourceIdentityCheck(rows, ['one', 'two', 'different'])).reason, 'inventory_mismatch');
    const ids = Array.from({ length: 43 }, (_, index) => 'sample-' + index);
    const partial = ids
        .slice(0, 12)
        .map((id) => row(id))
        .join('');
    await page.setContent(partial);
    assert.equal((await sourceIdentityCheck(rows, ids)).reason, 'count_mismatch');
    const inventory = (total: number) => sourceInventory(rows, async () => ({
        ...settings, master_state: 'checked', composer_count: 12, notebook_count: total,
    }), { expand: async () => {}, restore: async () => ({ ok: true, opened: 0 }) }, () => {}, 550);
    await assert.rejects(inventory(43), /browser_sources/);
    await page.setContent('<div class="to-user-container">' + partial + '</div>');
    await assert.rejects(inventory(12), /browser_sources/);
    await page.setContent(partial);
    let scans = 0;
    const loading: SmokeLocator['evaluateAll'] = async (fn, arg) => {
        if (++scans === 2) await page.setContent(ids.map((id) => row(id, false)).join(''));
        return rows.evaluateAll(fn, arg);
    };
    assert.equal((await sourceIdentityCheck({ evaluateAll: loading }, ids, 5000)).matched, true);
    assert.equal(scans, 3);
    assert.equal(await page.locator('input:checked').count(), 0);
    const uuid = '11111111-2222-4333-8444-555555555555';
    const menuRow = (id: string) =>
        row('').replace(
            '<input',
            '<button data-testid="source-item-more-button" id="source-item-more-button-' + id + '"></button><input',
        );
    const menuIds = Array.from({ length: 43 }, (_, i) => uuid.slice(0, -2) + String(i).padStart(2, '0'));
    await page.setContent(menuIds.map(menuRow).join(''));
    assert.deepEqual(await sourceIdentityCheck(rows, menuIds), {
        inventory_count: 43,
        observed_count: 43,
        matched: true,
    });
    for (const [content, expected] of [
        [row('').replace('<div ', '<div id="source-' + uuid + '" '), uuid],
        [row('').replace('<div ', '<div data-id="' + uuid + '" '), uuid],
        [row('').replace('<input ', '<input value="' + uuid + '" '), uuid],
        ['<source-item data-source-id="one">' + row('') + '</source-item>', 'one'],
    ] as const) {
        await page.setContent(content);
        assert.equal((await sourceIdentityCheck(rows, [expected])).matched, true);
        assert.equal((await sourceIdentityCheck(rows, ['different'])).reason, 'inventory_mismatch');
    }
    await page.setContent(row('one') + row('').replace('<input ', '<input aria-label="' + uuid + '" '));
    assert.deepEqual(await sourceIdentityCheck(rows, ['one', uuid]), {
        inventory_count: 2,
        observed_count: null,
        matched: false,
        reason: 'id_missing',
        frame_rows: 2,
        missing_ids: 1,
    });
    for (const [content, reason] of [
        ['', 'rows_missing'],
        [row(''), 'id_missing'],
        [menuRow('source-' + uuid), 'id_missing'],
        [menuRow(uuid + '-extra'), 'id_missing'],
        [menuRow(uuid).replace('data-testid="source-item-more-button"', 'data-testid="other"'), 'id_missing'],
        [menuRow(uuid).replace('<input', '<input source-id="other"'), 'id_ambiguous'],
        [menuRow(uuid) + menuRow(uuid), 'id_duplicate'],
        ['<section data-source-id="one">' + row('') + row('two') + '</section>', 'id_missing'],
        ['<section data-source-id="one"><input type="checkbox">' + row('') + '</section>', 'id_missing'],
        ['<source-item data-source-id="two">' + row('one') + '</source-item>', 'id_ambiguous'],
        [row('one').replace('<input ', '<input value="' + uuid + '" '), 'id_ambiguous'],
        [row('one') + row('one'), 'id_duplicate'],
        [row('one').replace('<input', '<input source-id="two"'), 'id_ambiguous'],
        [row('one').replace('checkbox', 'text'), 'checkbox_unavailable'],
    ] as const) {
        await page.setContent(content);
        assert.equal((await sourceIdentityCheck(rows, plan.available)).reason, reason);
    }
    await page.setContent(row('one') + row('two') + row('attachment'));
    const controls = sourceControls(
        rows,
        plan,
        () => {},
        async () => settings,
    );
    const selected = () =>
        rows.evaluateAll(
            (els) => els.filter((e) => e.querySelector('input')!.checked).map((e) => e.dataset.sourceId),
            null,
        );
    assert.equal(await controls.apply(), 2);
    assert.deepEqual(await selected(), ['one', 'attachment']);
    await page.setContent(row('two') + row('one', false) + row('attachment'));
    await assert.rejects(controls.verify(), /browser_sources/);
    assert.equal(await controls.restore(), 'CHECK_REQUIRED');
    await page.setContent(row('two', false) + row('one') + row('attachment'));
    assert.equal(await controls.verify(), 2);
    settings.composer_count = 1;
    await assert.rejects(controls.verify(), /browser_sources/);
    settings.composer_count = 2;
    assert.equal(await controls.restore(), 'RESTORED');
    assert.deepEqual(await selected(), ['two', 'one', 'attachment']);
    for (const html of [
        row('one') + row('one') + row('attachment'),
        row('one') + row('attachment'),
        row('one') + row('two', false) + row(''),
        row('one') + row('two', false) + row('other'),
    ]) {
        await page.setContent(html);
        await assert.rejects(controls.verify(), /browser_sources/);
    }
    // Only two of the three rows exist at a time. IDs, not the recycled DOM position, are authoritative.
    await page.setContent(
        '<cdk-virtual-scroll-viewport style="display:block;height:40px;overflow:auto"><div style="height:100px"></div></cdk-virtual-scroll-viewport>',
    );
    await page.locator('cdk-virtual-scroll-viewport').evaluate(
        (viewport, html) => {
            const render = () => {
                viewport.firstElementChild!.innerHTML = viewport.scrollTop > 20 ? html.tail : html.start;
            };
            viewport.addEventListener('scroll', render);
            render();
        },
        { start: row('one') + row('two', false), tail: row('two', false) + row('attachment') },
    );
    assert.equal(await controls.verify(), 2);
}

// Exercise the exact NotebookLM control in a synthetic page, without clipboard permissions.
async function verifyNativeCopy(page: SmokePage) {
    const button = '<button aria-label="Copiar resposta de modelo para a área de transferência">' +
        '<mat-icon aria-hidden="true">copy</mat-icon></button>';
    const pair = '<div class="to-user-container"><div class="message-text-content">' +
        '<thinking-chain-view>' + button + '</thinking-chain-view>' +
        '<ol><li>Primeiro</li><li>Segundo<button class="citation-marker">1</button></li></ol>' +
        '</div>' + button + '</div>';
    await page.setContent(pair + '<div id="latest">' + pair + '</div>');
    const answer = page.locator('#latest .to-user-container');
    const options = { selectors: browserChatDom, timeout: 200, maxBytes: 2048 };
    const capture = () => answer.evaluate(copyResponseInPage, options);
    const snap = await answer.evaluate(inspectBrowserAnswer, { selectors: browserChatDom, capture: true });
    assert.equal(snap.withoutCitations?.trim().split(/\s+/).join(' '), '1. Primeiro 2. Segundo');
    const fallback = selectBrowserAnswer(snap, { status: 'COPIED', method: 'copy', text: 'Primeiro\nSegundo' });
    assert.equal(fallback.native, 'MISMATCH');
    assert.match(fallback.answer, /1\. Primeiro/);
    assert.match(fallback.answer, /2\. Segundo/);
    await answer.evaluate((el) => {
        const data = document.body.dataset;
        const untouched = () => { data.touched = 'yes'; };
        const clipboard = { readText: untouched, writeText: untouched, write: untouched };
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: clipboard });
        document.querySelectorAll('button').forEach(b => { b.onclick = untouched; });
        const action = el.querySelector<HTMLButtonElement>(':scope > button')!;
        action.onclick = () => {
            data.clicks = String(Number(data.clicks ?? '0') + 1);
            if (data.mode === 'write') {
                const plain = new Blob(['1. Primeiro\n2. Segundo'], { type: 'text/plain' });
                void navigator.clipboard.write([{types: ['text/plain'], getType: async () => plain} as unknown as ClipboardItem]);
            } else if (data.mode !== 'timeout') {
                void navigator.clipboard.writeText('1. Primeiro\n2. Segundo');
            }
        };
    }, undefined);
    for (const mode of ['writeText', 'write', 'timeout']) {
        await answer.evaluate((_, mode) => { document.body.dataset.mode = mode; }, mode);
        const result = await capture();
        if (mode === 'timeout') assert.equal(result.status, 'TIMEOUT');
        else assert.deepEqual(result, { status: 'COPIED', method: mode, text: '1. Primeiro\n2. Segundo' });
        assert(await answer.evaluate(() => Object.is(navigator.clipboard.writeText, navigator.clipboard.write), undefined));
    }
    await answer.evaluate((el, html) => el.insertAdjacentHTML('beforeend', html), button);
    assert.equal((await capture()).status, 'AMBIGUOUS');
    assert.equal(await page.locator('body[data-clicks="3"]:not([data-touched])').count(), 1);
    await answer.evaluate((el) => {
        el.querySelectorAll(':scope > button').forEach(b => b.remove());
        el.insertAdjacentHTML('beforeend', '<pre><button aria-label="Copy response">copy</button></pre>');
    }, undefined);
    assert.equal((await capture()).status, 'UNAVAILABLE');
}

test('Chromium DOM: numbered questions, wrapped lists and table rows with citations', async (t) => {
    const { chromium } = require('playwright') as SmokePlaywright;
    const browser = await chromium.launch({
        ...(process.env.SMOKE_CHROMIUM ? { executablePath: process.env.SMOKE_CHROMIUM } : { channel: 'chrome' as const }),
        headless: true,
    });
    try {
        const page = await browser.newPage();
        const selectors = browserChatDom;
        const card = (html: string) => '<div class="from-user-container"><div data-testid="chat-message-text">' +
            html + '</div></div>';
        const wrapped = (item: string) => '<labs-tailwind-structural-element-view-v2><paragraph-element-view>' +
            item + '</paragraph-element-view></labs-tailwind-structural-element-view-v2>';
        const inspect = (question: string) => page.locator(selectors.turns).evaluateAll(inspectBrowserTranscript, {
            selectors, question, diagnostics: true,
        });
        const matches = async (question: string) => (await inspect(question)).turns[0]?.matchesQuestion;
        const snapshot = async (html: string) => {
            await page.setContent('<div class="to-user-container"><div data-testid="chat-message-text">' + html +
                '</div><button aria-label="Copiar resposta">Copiar</button></div>');
            return page.locator(selectors.answer).evaluate(inspectBrowserAnswer, { selectors, capture: true });
        };
        const citation = '<button class="citation-marker" aria-label="3: Fonte">3</button>';
        const copied = (text: string) => ({ status: 'COPIED', method: 'copy', text } as const);
        await t.test('R2 citations require a new visible preview matching one source and the final turn', async () => {
            const source = '<div class="single-source-container"><span class="source-title">Fonte</span></div>';
            const trigger = '<button class="citation-marker" aria-haspopup="dialog" panelclass="citation-tooltip-panel" ' +
                'onmouseenter="document.querySelector(\'#popover\').hidden=false" onclick="document.body.dataset.wrong=1">' +
                '<span aria-label="3: Fonte">3</span></button>';
            const popup = '<div hidden id="popover" class="cdk-overlay-pane citation-tooltip-panel">' +
                '<span class="citation-tooltip-title">Fonte</span><div class="citation-tooltip-text">Passagem.</div></div>';
            const body = '<div class="to-user-container"><div data-testid="chat-message-text">' +
                trigger + trigger + '</div></div>' + '<textarea class="query-box-input" ' +
                'onmouseenter="document.querySelector(\'#popover\').hidden=true"></textarea>';
            const refs = [{ text: '3', label: '3: Fonte' }, { text: '3', label: '3: Fonte' }];
            const check = async (html: string) => {
                await page.setContent('<!doctype html><html><body>' + html + '</body></html>');
                const result = await inspectCitations(page as Parameters<typeof browserChat>[0] & SmokePage, 0, refs, 1900);
                assert.equal(await page.locator('body[data-wrong]').count(), 0);
                return result;
            };
            const good = await check(source + body + popup);
            assert.equal(good.citation_mapping, 'UI_VERIFIED');
            const covered = '<style>textarea{width:400px;height:40px;position:fixed;left:0;bottom:0}' +
                '.cover{position:fixed;bottom:0;left:80px;width:240px;height:120px}</style><div class="cover"></div>';
            assert.equal((await check(source + body + popup + covered)).citation_mapping, 'UI_VERIFIED');
            assert.equal(good.citations[0]?.passage, 'Passagem.');
            const changing = body.replaceAll('.hidden=false"', '.hidden=false;' +
                "setTimeout(() => document.querySelector('.citation-tooltip-text').textContent = 'Final', 35)\"");
            assert.equal((await check(source + changing + popup)).citations[0]?.passage, 'Final');
            assert.deepEqual(good.citations[0]?.reference_indices, [0, 1]);
            assert.equal((await check(source + source + body + popup)).citations[0]?.status, 'AMBIGUOUS');
            assert.equal((await check(source + body + popup.replace('>Fonte<', '>Outra<'))).citation_mapping, 'PARTIAL');
            const stale = body.replace('onmouseenter="document.querySelector(\'#popover\').hidden=true"', '');
            assert.equal((await check(source + stale + popup.replace(' hidden', ''))).citation_mapping, 'PARTIAL');
        });
        await t.test('compare the whole question with ordinals, including the continuation of the final item', async () => {
            const question = 'Investigue.\n1. Fluxo\n2. Regras\n3. Erros\n4. Limites\nCite as fontes.';
            const html = '<p>Investigue.</p><ol><li>Fluxo</li><li>Regras</li><li>Erros</li>' +
                '<li>Limites<br>Cite as fontes.</li></ol>';
            await page.setContent(card(html));
            const actual = await inspect(question);
            assert(actual.turns[0]?.matchesQuestion);
            assert(compareBrowserQuestion(question, actual.latestCandidates).matchesQuestion);
            for (const other of [
                question.replace('2.', '5.'), question.replace(/^[1-4]\. /gm, ''),
                question.replace('Fluxo', 'Fluxos'), question.replace('Regras', 'Fluxo'),
                question.replace('Cite as fontes.', ''), question.replace('3. Erros\n', ''),
            ]) assert.equal(await matches(other), false);
            await page.setContent(card(html.replace('<ol>', '<ol start="2">')));
            assert.equal(await matches(question), false);
            await page.setContent(card('<ol reversed>' + wrapped('<li>A<ol start="7"><li>B</li></ol></li>') +
                wrapped('<li value="5">C</li>') + wrapped('<li>D</li>') + '</ol>'));
            assert(await matches('3. A\n7. B\n5. C\n4. D'));
            assert.equal(await matches('4. A\n7. B\n5. C\n4. D'), false);
        });
        await t.test('preserve wrapped items, nested list ownership and reference labels', async () => {
            const html = '<ol>' + wrapped('<li>Regra<ul>' + wrapped('<li>Exceção</li>') + '</ul></li>') +
                wrapped('<li>Decisão' + citation + '</li>') + '</ol>';
            const snap = await snapshot(html);
            assert.equal(snap.withoutCitations?.trim().replace(/\s+/g, ' '), '1. Regra - Exceção 2. Decisão');
            const md = '1. **Regra**\n   * Exceção\n2. Decisão';
            const choice = selectBrowserAnswer(snap, copied(md));
            assert.equal(choice.native, 'COPIED');
            assert.equal(choice.answer, md);
            assert.equal(choice.limitations.length, 1);
            assert.deepEqual(snap.references, [{ text: '3', label: '3: Fonte' }]);
            for (const bad of [md.replace('1.', '3.'), md.replace('Exceção', 'Outra'), 'Regra Exceção Decisão',
                '1. Decisão\n2. Regra\n   * Exceção']) {
                assert.equal(selectBrowserAnswer(snap, copied(bad)).native, 'MISMATCH');
            }
            const reverse = await snapshot('<ol reversed>' + wrapped('<li>A</li>') +
                wrapped('<li value="4">B</li>') + wrapped('<li>C</li>') + '</ol>');
            assert.equal(reverse.answer.trim().replace(/\s+/g, ' '), '3. A 4. B 3. C');
        });
        await t.test('keep the boundary between header and first row when a later cell has a citation', async () => {
            const header = '<tr><th>Ordem</th><th>Erro lançado</th></tr>';
            const row = '<tr><td>1. R-91</td><td><code>E-91 | Duração</code>' + citation + '</td></tr>';
            const md = '| Ordem | Erro lançado |\n| --- | --- |\n| 1. R-91 | `E-91 \\| Duração` |';
            for (const table of ['<tbody>' + header + row + '</tbody>', '<thead>' + header + '</thead><tbody>' + row + '</tbody>']) {
                const snap = await snapshot('<table>' + table + '</table>');
                assert.equal(snap.withoutCitations?.trim().replace(/\s+/g, ' '), 'Ordem Erro lançado 1. R-91 E-91 | Duração');
                assert.equal(selectBrowserAnswer(snap, copied(md)).native, 'COPIED');
                assert.equal(selectBrowserAnswer(snap, copied(md.replace('E-91', 'E-92'))).native, 'MISMATCH');
            }
        });
    } finally {
        await browser.close();
    }
});
