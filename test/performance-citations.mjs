// H18 supplementary measurement for the optional cost of unique citation previews.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { inspectCitations } from '../dist/citations.js';

const browser = await chromium.launch({
    ...(process.env.SMOKE_CHROMIUM ? { executablePath: process.env.SMOKE_CHROMIUM } : { channel: 'chrome' }),
    headless: true, chromiumSandbox: true,
    args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND'],
});
try {
    const context = await browser.newContext({ offline: true, serviceWorkers: 'block' });
    let requests = 0;
    await context.route('**/*', route => { requests++; return route.abort(); });
    const page = await context.newPage();
    for (let round = 1; round <= 3; round++) for (const count of [0, 1, 3, 6]) {
        const groups = Array.from({ length: count }, (_, i) => i + 1);
        const refs = groups.flatMap(i => Array.from({ length: 2 }, () => ({ text: String(i), label: i + ': Fonte ' + i })));
        const sources = groups.map(i => '<div class="single-source-container"><span class="source-title">Fonte ' +
            i + '</span></div>').join('');
        const markers = refs.map(r => '<button class="citation-marker" aria-haspopup="dialog" panelclass="citation-tooltip-panel">' +
            '<span aria-label="' + r.label + '">' + r.text + '</span></button>').join('');
        await page.setContent('<!doctype html>' + sources + '<div class="to-user-container"><div data-testid="chat-message-text">' +
            markers + '</div></div><textarea class="query-box-input"></textarea>' +
            '<div hidden class="cdk-overlay-pane citation-tooltip-panel"><span class="citation-tooltip-title"></span>' +
            '<div class="citation-tooltip-text"></div></div>');
        await page.evaluate(() => {
            const panel = document.querySelector('.cdk-overlay-pane');
            document.querySelector('textarea').onmouseenter = () => panel.hidden = true;
            document.querySelectorAll('button').forEach(button => {
                button.onclick = () => document.body.dataset.wrong = '1';
                button.onmouseenter = () => {
                    panel.firstElementChild.textContent = 'Fonte ' + button.textContent;
                    panel.lastElementChild.textContent = 'Passagem ' + button.textContent;
                    panel.hidden = false;
                };
            });
        });
        const start = performance.now();
        const report = await inspectCitations(page, 0, refs, 18000);
        const ms = Math.round(performance.now() - start);
        assert.equal(report.citation_mapping, count ? 'UI_VERIFIED' : 'NOT_APPLICABLE');
        assert.deepEqual(report.citations.map(c => c.passage), groups.map(i => 'Passagem ' + i));
        assert.equal(await page.locator('body[data-wrong]').count(), 0);
        assert.equal(requests, 0);
        console.log(JSON.stringify({ round, count, references: refs.length, ms, requests }));
    }
} finally {
    await browser.close();
}
