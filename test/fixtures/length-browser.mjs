// Loaded by --import in a disposable CLI or MCP process, never by the product.
import assert from 'node:assert/strict';
import { appTrigger, appsMenu } from './apps.ts';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';

const home = process.env.NOTEBOOKLM_BROWSER_HOME;
const id = '11111111-2222-4333-8444-555555555555';
const target = 'https://notebook.google.com/notebook/' + id;
assert.equal(process.env.NOTEBOOKLM_BROWSER_IDS, id);
assert.equal(path.dirname(home), os.tmpdir());
assert.match(path.basename(home), /^h16-[a-zA-Z0-9]+$/);
const fixture = JSON.parse(fs.readFileSync(path.join(home, 'scenario.json'), 'utf8'));
const { chromium } = createRequire(import.meta.url)('playwright');

const html = `<!doctype html><html lang="pt-BR"><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; form-action 'none'">
<style>button{min-height:25px}mat-button-toggle-group,mat-dialog-container:not([hidden]){display:block}
[hidden]{display:none!important}</style>
<nb-icon-button fonticonname="more_vert"><button aria-haspopup="menu" aria-expanded="false"
 aria-label="Configuração do notebook">⋮</button></nb-icon-button>
<div id="actions" class="mat-mdc-menu-content" hidden>
 <button role="menuitem" id="configure">Configurar as conversas</button>
 <button role="menuitem" id="clear"><mat-icon aria-hidden="true">delete</mat-icon>
 <div class="chat-history-menu-item">Excluir histórico de conversa</div></button>
</div>
<mat-dialog-container role="dialog" id="confirmation" hidden>
 <h2>Excluir histórico de conversa?</h2><button id="delete">Excluir</button>
</mat-dialog-container>
<mat-dialog-container role="dialog" id="settings" hidden><div role="dialog">
 <h2>Configurar as conversas</h2>
 <mat-button-toggle-group role="radiogroup" formcontrolname="goal">
  <button role="radio" aria-checked="false" aria-label="Botão padrão">Padrão</button>
  <button role="radio" aria-checked="true">Personalizado</button>
 </mat-button-toggle-group>
 <h3 id="style-section-title">Escolha o tamanho da resposta</h3>
 <mat-button-toggle-group role="radiogroup" formcontrolname="styleGuideButtonSelected"
  aria-labelledby="style-section-title" aria-disabled="false" id="length">
  <mat-button-toggle role="presentation"><button type="button" role="radio" data-size="default"
   aria-label="Botão padrão"><span> Padrão </span></button></mat-button-toggle>
  <mat-button-toggle role="presentation"><button type="button" role="radio" data-size="longer"
   aria-label="Botão do guia de estilo detalhado"><span> Mais longa </span></button></mat-button-toggle>
  <mat-button-toggle role="presentation"><button type="button" role="radio" data-size="shorter"
   aria-label="Botão do guia de estilo conciso"><span> Mais curta </span></button></mat-button-toggle>
 </mat-button-toggle-group>
 <button id="save" aria-label="[BACKUP_MESSAGE_ID: 123] Salvar configurações de conversa">Salvar</button>
</div></mat-dialog-container>
<button id="outside">Salvar</button>
<div class="single-source-container"><input type="checkbox" checked>Manual</div>
<div class="cover-subtitle-source-count">1 fonte</div>
<main></main>
<div>${appTrigger}<span>1 fonte</span><textarea class="query-box-input" placeholder="Faça uma pergunta ou crie algo"></textarea>
<button class="submit-button" aria-label="Enviar">Enviar</button></div>${appsMenu}</html>`;

function mount({ initial, fault, previous, sources, apps = { start: [true, true] } }) {
    const el = selector => document.querySelector(selector);
    const log = window.log = previous ?? { saved: initial, events: [], submits: [] };
    if (apps.modelMs !== undefined) log.probe ??= { mountedAt: performance.now() };
    const record = event => log.events.push(event);
    const menu = el('#actions'), settings = el('#settings'), question = el('textarea');
    if (sources) {
        const panel = document.createElement('aside');
        el('.single-source-container').replaceWith(panel);
        const active = previous && sources.reload ? sources.reload : sources.active;
        el('.cover-subtitle-source-count').textContent = sources.items.length + ' fontes';
        const master = document.createElement('input');
        master.type = 'checkbox';
        master.setAttribute('aria-label', 'Selecionar todas as fontes');
        master.onclick = () => record('wrong');
        panel.append(master);
        const update = () => {
            log.checked = [...panel.querySelectorAll('div input:checked')].map(box => box.parentElement.dataset.sourceId);
            master.checked = log.checked.length > 0 && log.checked.length === sources.items.length;
            master.indeterminate = log.checked.length > 0 && !master.checked;
            question.parentElement.querySelector(':scope > span').textContent = log.checked.length + ' fontes';
        };
        for (const [id, name] of sources.items) {
            const row = document.createElement('div');
            row.className = 'single-source-container';
            row.dataset.sourceId = id;
            const title = document.createElement('span');
            title.className = 'source-title';
            title.textContent = name;
            const box = document.createElement('input');
            box.type = 'checkbox';
            box.checked = active.includes(id);
            box.disabled = sources.disabled?.includes(id) ?? false;
            box.onchange = () => { record('toggle:' + id); update(); };
            row.append(title, box);
            panel.append(row);
        }
        update();
        if (sources.drift) question.addEventListener('input', () => {
            for (const box of panel.querySelectorAll('div input'))
                box.checked = sources.drift.includes(box.parentElement.dataset.sourceId);
            update();
        });
    }
    const trigger = el('button[aria-label="Abrir o menu de apps conectados"]');
    const panel = el('.toolsets-menu-content');
    const web = panel.children[0], drive = panel.children[1];
    const states = [web, drive].map(row => row.querySelector('[role=switch]'));
    const values = () => states.map(button => button.getAttribute('aria-checked') === 'true');
    log.apps ??= { opens: 0, changes: [], sent: [] };
    const closePanel = () => {
        panel.hidden = true;
        const closed = () => trigger.setAttribute('aria-expanded', 'false');
        if (apps.hydratePanel) setTimeout(closed, 140);
        else closed();
    };
    trigger.onclick = () => {
        log.apps.opens++;
        if (!previous && fault === 'replaceDuringProbe') {
            el('main [data-testid]').textContent = 'Outra pergunta';
        }
        if (!previous && fault === 'draftDuringProbe') question.value = 'Rascunho';
        if (!previous && fault === 'sourceDuringProbe') el('.single-source-container input').checked = false;
        panel.hidden = false;
        if (apps.hydratePanel) {
            drive.remove();
            setTimeout(() => trigger.setAttribute('aria-expanded', 'true'), 80);
            setTimeout(() => web.after(drive), 180);
        } else trigger.setAttribute('aria-expanded', 'true');
    };
    panel.onkeydown = e => { if (e.key === 'Escape') closePanel(); };
    panel.querySelector('a').onclick = e => { e.preventDefault(); record('wrong'); };
    states.forEach((button, index) => {
        button.setAttribute('aria-checked', String(apps.start[index]));
        button.onclick = () => {
            const next = !values()[index];
            log.apps.changes.push([index, next]);
            if (apps.fault === 'stuck') return;
            button.setAttribute('aria-checked', String(next));
            if (apps.autoClose) closePanel();
        };
    });
    if (apps.reversed) panel.prepend(drive);
    if (apps.fault === 'duplicate') panel.prepend(web.cloneNode(true));
    if (apps.fault === 'missing') drive.remove();
    if (apps.fault === 'unknown') states[0].setAttribute('aria-checked', 'mixed');
    if (apps.fault === 'disabled') states[1].disabled = true;
    if (apps.fault === 'trigger') trigger.remove();
    if (apps.fault === 'drift') question.addEventListener('input', () => states[0].setAttribute('aria-checked','true'));
    // A matching control in a source must not be used as a fallback.
    const decoy = trigger.cloneNode(true);
    decoy.onclick = () => record('wrong');
    if (apps.fault === 'spoof') {
        trigger.remove();
        el('.single-source-container').append(decoy);
    }
    const options = [...document.querySelectorAll('#length button')];
    const select = value => options.forEach(option =>
        option.setAttribute('aria-checked', String(option.dataset.size === value)));
    if (previous && fault === 'reset') log.saved = initial;
    if (fault === 'missing') el('#length').remove();
    if (fault === 'duplicate') el('#length').append(options[0].cloneNode(true));
    if (fault === 'disabled') el('#save').disabled = true;
    el('nb-icon-button button').onclick = () => { record('menu'); menu.hidden = false; };
    el('#configure').onclick = () => {
        record('read:' + log.saved);
        menu.hidden = true;
        settings.hidden = false;
        select(log.saved);
        if (fault === 'ambiguous') options[1].setAttribute('aria-checked', 'true');
    };
    el('[formcontrolname="goal"]').onclick = el('#outside').onclick = () => record('wrong');
    options.forEach(button => button.onclick = () => {
        record('select:' + button.dataset.size);
        select(button.dataset.size);
    });
    el('#save').onclick = () => {
        record('save');
        if (fault !== 'stale') log.saved = el('#length [aria-checked="true"]').dataset.size;
        settings.hidden = true;
    };
    // Exercise both the named close button and the standard dialog Escape handler.
    if (initial === 'shorter') {
        const close = document.createElement('button');
        close.setAttribute('aria-label', 'Fechar');
        close.textContent = '×';
        close.onclick = () => { record('close'); settings.hidden = true; };
        settings.querySelector('div').append(close);
    }
    settings.onkeydown = e => {
        if (e.key === 'Escape') { record('close'); settings.hidden = true; }
    };
    el('#clear').onclick = () => {
        if (apps.historyMs || apps.partialHistory) log.stableBeforeClearMs = performance.now() - log.pairReadyAt;
        record('clear');
        menu.hidden = true;
        el('#confirmation').hidden = false;
    };
    el('#delete').onclick = () => {
        record('delete');
        el('main').replaceChildren();
        el('#confirmation').hidden = true;
    };
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText() { record('wrong'); } } });
    const turn = (prompt, answer) => {
        const pair = document.createElement('section');
        pair.innerHTML = '<div class="from-user-container"><div data-testid="chat-message-text"></div></div>' +
            '<div class="to-user-container"><div data-testid="chat-message-text"></div>' +
            '<button aria-label="Copiar resposta de modelo para a área de transferência">' +
            '<mat-icon aria-hidden="true">copy</mat-icon></button></div>';
        const bodies = pair.querySelectorAll('[data-testid]');
        bodies[0].textContent = prompt;
        bodies[1].textContent = answer;
        pair.querySelector('button').onclick = () => { if (log.probe) log.probe.copiedAt = performance.now(); record('copy'); navigator.clipboard.writeText(answer); };
        el('main').append(pair);
    };
    window.addPriorTurn = () => {
        turn('Pergunta anterior', 'Resposta anterior');
        log.pairReadyAt = performance.now();
    };
    if (!previous && !apps.historyMs) turn('Pergunta anterior', 'Resposta anterior');
    if (previous && fault === 'replacedBeforeLoad') {
        question.value = 'Primeiro controle';
    }
    if (!previous && apps.partialHistory) {
        const answer = el('.to-user-container');
        const pair = answer.parentElement;
        answer.remove();
        setTimeout(() => { pair.append(answer); log.pairReadyAt = performance.now(); }, 650);
    }
    if (previous && fault === 'lateHistory') setTimeout(() => turn('Voltou', 'Resposta'), 1500);
    if (previous && fault === 'lateSources') setTimeout(() => {
        el('.single-source-container input').checked = false;
    }, 1700);
    if (apps.hydrateMs) {
        question.hidden = true;
        setTimeout(() => { question.hidden = false; }, apps.hydrateMs);
    }
    question.oninput = () => record('fill');
    el('.submit-button').onclick = () => {
        if (sources) log.sentSources = [...log.checked];
        log.apps.sent.push(values());
        log.submits.push({ length: log.saved, text: question.value, prior: document.querySelectorAll('section').length });
        record('send');
        const text = question.value;
        question.value = '';
        if (log.probe) log.probe.sentAt = performance.now();
        const done = () => {
            question.placeholder = 'Faça uma pergunta ou crie algo';
            turn(text, 'Resposta local.');
            if (log.probe) log.probe.readyAt = performance.now();
        };
        if (apps.modelMs) {
            question.placeholder = 'Respondendo…';
            setTimeout(done, apps.modelMs);
        } else done();
    };
}

let launches = 0;
chromium.launchPersistentContext = async (directory, options) => {
    assert.equal(directory, path.join(home, 'profile'));
    assert.equal(++launches, 1);
    const start = performance.now();
    const browser = await chromium.launch({
        ...(process.env.SMOKE_CHROMIUM ? { executablePath: process.env.SMOKE_CHROMIUM } : { channel: 'chrome' }),
        headless: true, chromiumSandbox: true, env: options.env,
        args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND'],
    });
    try {
        const context = await browser.newContext({ offline: true, serviceWorkers: 'block', acceptDownloads: false });
        let requests = 0, visits = 0;
        await context.route('**/*', route => { requests++; return route.abort(); });
        const page = await context.newPage();
        const opened = performance.now();
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        let documentReady;
        let wrong = false;
        let verification;
        let verificationAttempts = 0;
        const local = {
            context: () => ({
                async newPage() {
                    assert.equal(++verificationAttempts, 1);
                    const { sources } = fixture;
                    if (sources.verifyUnavailable) throw new Error('Cannot open verification tab');
                    const tab = await context.newPage();
                    verification = tab;
                    tab.on('pageerror', error => errors.push(error.message));
                    return {
                        url: () => target,
                        locator: tab.locator.bind(tab),
                        getByRole: tab.getByRole.bind(tab),
                        async goto(address) {
                            assert.equal(address, target);
                            assert(!page.isClosed());
                            const active = sources.persisted ?? await page.evaluate(() => window.log.checked);
                            await tab.setContent(html);
                            await tab.evaluate(mount, { ...fixture, sources: { ...sources, active } });
                        },
                    };
                },
            }),
            async waitForLoadState(state) {
                assert.equal(state, 'domcontentloaded');
                await documentReady;
            },
            async waitForFunction(...args) {
                if (fixture.apps?.partialHistory) assert.fail('Visible field must not need polling');
                return page.waitForFunction(...args);
            },
            locator: page.locator.bind(page),
            getByRole: page.getByRole.bind(page),
            url: () => wrong ? 'https://example.invalid/' : target,
            async goto(address, options) {
                assert.equal(address, target);
                assert(++visits <= 2);
                const previous = visits === 1 ? null : await page.evaluate(() => window.log);
                if (previous) assert.equal(previous.events.at(-1), 'delete');
                await page.setContent(html);
                await page.evaluate(mount, { ...fixture, previous });
                documentReady = (async () => {
                    if (fixture.apps?.documentMs) await new Promise(resolve => setTimeout(resolve, fixture.apps.documentMs));
                    await page.waitForLoadState('domcontentloaded');
                    if (previous && fixture.fault === 'wrongAfterLoad') wrong = true;
                    if (!previous && fixture.fault === 'duplicateComposer') {
                        await page.evaluate(() => {
                            const field = document.querySelector('textarea.query-box-input');
                            const copy = field.cloneNode(true);
                            copy.hidden = true;
                            field.after(copy);
                        });
                    }
                    if (previous && fixture.fault === 'replacedBeforeLoad') {
                        await page.evaluate(() => {
                            const old = document.querySelector('textarea');
                            const next = old.cloneNode(true);
                            next.value = 'Rascunho novo';
                            old.replaceWith(next);
                        });
                    }
                    if (!previous && fixture.apps?.historyMs) {
                        await page.evaluate(ms => setTimeout(() => window.addPriorTurn(), ms), fixture.apps.historyMs);
                    }
                })();
                if (options.waitUntil === 'domcontentloaded') await documentReady;
                if (previous && fixture.fault === 'sameDocument') { await documentReady; return null; }
                return {};
            },
        };
        return {
            pages: () => [local],
            async close() {
                try {
                    const data = await page.evaluate(() => window.log);
                    if (fixture.sources) data.verificationAttempts = verificationAttempts;
                    if (verification) {
                        const saved = await verification.evaluate(() => window.log);
                        data.persisted = saved.checked;
                        data.verificationEvents = saved.events;
                    }
                    if (data.probe) Object.assign(data.probe, {
                        launchMs: Math.round(opened - start), activeMs: Math.round(performance.now() - opened),
                    });
                    fs.writeFileSync(path.join(home, 'observed.json'), JSON.stringify({
                        ...data, visits, requests, launches, errors, url: page.url(),
                    }), { flag: 'wx' });
                } finally {
                    await browser.close();
                }
            },
        };
    } catch (error) {
        await browser.close();
        throw error;
    }
};
