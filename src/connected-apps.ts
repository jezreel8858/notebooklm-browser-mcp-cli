import { setTimeout as delay } from 'node:timers/promises';
import { BrowserFailure } from './core.ts';
import type { ConsultationRequest } from './contracts.ts';
import { browserChatDom } from './dom.ts';
import { chatControl, visibleDialogs } from './settings.ts';
import type { Page } from './ui.ts';

const timeout = 3000;
const fail = () => new BrowserFailure('browser_external_sources');
const triggerSelector = 'button[type="button"][aria-haspopup="menu"]:visible' +
    ':is([aria-label="Abrir o menu de apps conectados" i],[aria-label="Open connected apps menu" i])';
const tools = [
    { key: 'webSearch', name: /^\s*Web\s*$/i },
    { key: 'googleDrive', name: /^\s*Google Drive\s*$/i },
] as const;

/** Probe before destructive actions, apply to the final composer, then verify again after filling. */
export async function connectedApps(
    page: Page,
    request: ConsultationRequest,
    mode: 'probe' | 'apply' | 'verify',
    guard: () => void,
) {
    const trigger = page.locator(triggerSelector);
    const menu = page.locator('.toolsets-menu-content:visible');
    const dialogs = page.locator(visibleDialogs);
    // Material points aria-labelledby to an empty label. Match the sibling name, never an index or icon.
    const items = tools.map(({ key, name }) => {
        const label = page.locator('.toolset-name:visible').filter({ hasText: name });
        const row = menu.locator('.toolset-row[role="menuitem"]:visible').filter({ has: label });
        const selector = 'mat-slide-toggle.toolset-toggle button[type="button"][role="switch"]:visible';
        return { row, toggle: row.locator(selector), selector, desired: request[key] === true };
    });
    const open = async () => {
        await trigger.waitFor({ state: 'visible', timeout });
        const [openDialogs, openMenus, safe] = await Promise.all([dialogs.count(), menu.count(), chatControl(trigger)]);
        if (openDialogs || openMenus || !safe) throw fail();
        const scoped = await trigger.evaluate((button, turns) => {
            if (button.getAttribute('aria-expanded') !== 'false' ||
                button.querySelector('mat-icon')?.textContent?.trim() !== 'tune') return false;
            let scope = button.parentElement;
            for (let i = 0; scope && i < 10; i++, scope = scope.parentElement) {
                if (scope.matches('body,html') || scope.querySelector(turns)) return false;
                if (scope.querySelector('textarea.query-box-input')) return scope.querySelectorAll('textarea').length === 1;
            }
            return false;
        }, browserChatDom.turns);
        if (!scoped) throw fail();
        guard();
        await trigger.click({ timeout });
        await menu.waitFor({ state: 'visible', timeout });
        if (!(await menu.evaluate((el, turns) =>
            !el.closest(turns + ', [data-source-id], .source-panel, .single-source-container, [role="dialog"], ' +
                '[role="alertdialog"], thinking-chain-view, .message-text-content, [data-testid="chat-message-text"]'),
            browserChatDom.turns))) throw fail();
    };
    const snapshot = async () => {
        // Read independent controls together. All changes and the subsequent checks stay sequential.
        const [menus, dialogsOpen, expanded, result] = await Promise.all([
            menu.count(), dialogs.count(), trigger.evaluate(el => el.getAttribute('aria-expanded') === 'true'),
            Promise.all(items.map(async ({ row, toggle, desired }) => {
                const [unique, states] = await Promise.all([
                    row.evaluateAll(rows => {
                        if (!rows.length) return undefined;
                        if (rows.length > 1 || rows[0]!.querySelectorAll('.toolset-name').length !== 1) return false;
                        const switches = rows[0]!.querySelectorAll('[role="switch"]').length;
                        return switches ? switches === 1 : undefined;
                    }),
                    toggle.evaluateAll(nodes => nodes.map(el => el.getAttribute('aria-checked'))),
                ]);
                if (unique === false || states.length > 1) throw fail();
                if (!unique || !states.length) return undefined;
                const checked = states[0];
                if (checked !== 'true' && checked !== 'false') throw fail();
                const matches = (checked === 'true') === desired;
                if (!matches && !(await toggle.isEnabled({ timeout }))) throw fail();
                return matches;
            })),
        ]);
        if (menus !== 1 || dialogsOpen) throw fail();
        guard();
        if (expanded && result.every((value): value is boolean => value !== undefined)) return result;
        return undefined;
    };
    // Material can expose the panel before both rows and aria-expanded are ready.
    // Only repeat observations. Never replay a click or accept an ambiguous state.
    const read = async () => {
        const deadline = performance.now() + timeout;
        do {
            const result = await snapshot();
            if (result) return result;
            await delay(40);
        } while (performance.now() < deadline);
        throw fail();
    };

    try {
        await open();
        let matches = await read();
        if (mode === 'apply') {
            // Disable unrequested access before enabling an explicitly requested app.
            for (const desired of [false, true]) {
                for (const [index, item] of items.entries()) {
                    if (item.desired !== desired || matches[index]) continue;
                    guard();
                    // Include the old state in the locator to avoid reversing a concurrent change.
                    await item.row.locator(item.selector + '[aria-checked="' + !desired + '"]').click({ timeout });
                    if (await trigger.evaluate(el => el.getAttribute('aria-expanded') === 'false')) {
                        await menu.waitFor({ state: 'hidden', timeout });
                        await open();
                    }
                    await item.row.locator(item.selector + '[aria-checked="' + desired + '"]')
                        .waitFor({ state: 'visible', timeout });
                    matches = await read();
                }
            }
        }
        if (mode !== 'probe' && !matches.every(Boolean)) throw fail();
        guard();
        await items[0]!.toggle.press('Escape', { timeout });
        await menu.waitFor({ state: 'hidden', timeout });
        await page.locator(triggerSelector + '[aria-expanded="false"]').waitFor({ state: 'visible', timeout });
        const [dialogsLeft, menusLeft, triggers] = await Promise.all([dialogs.count(), menu.count(), trigger.count()]);
        if (dialogsLeft || menusLeft || triggers !== 1) throw fail();
        guard();
    } catch (error) {
        if (error instanceof BrowserFailure) throw error;
        throw fail();
    }
}
