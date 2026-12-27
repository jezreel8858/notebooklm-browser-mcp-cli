import { type ResponseLength, responseLengths } from './contracts.ts';
import { BrowserFailure } from './core.ts';
import { browserChatDom } from './dom.ts';
import type { Page } from './ui.ts';

type Locator = ReturnType<Page['locator']>;
export const notebookSettings =
    'nb-icon-button[fonticonname="more_vert"] button[aria-haspopup="menu"][aria-expanded="false"]:is([aria-label="Configuração do notebook" i],[aria-label="Notebook settings" i]):visible';
export const visibleDialogs = '[role="dialog"]:visible, [role="alertdialog"]:visible, mat-dialog-container:visible';

/** Do not follow controls supplied by a source, a model answer or a confirmation dialog. */
export async function chatControl(control: Locator, menu = false) {
    if ((await control.count()) !== 1 || !(await control.isVisible()) || !(await control.isEnabled({ timeout: 1500 }))) return false;
    return control.evaluate((el, args) => {
        if (el.closest(args.turns + ', ' + args.body + ', [hidden], [role="dialog"], [role="alertdialog"], ' +
            'mat-dialog-container, .source-panel, .single-source-container, .source-list, [data-source-id], ' +
            'thinking-chain-view, .chat-history-menu-item') || el.querySelector('.chat-history-menu-item')) return false;
        if (el.tagName !== 'BUTTON' && el.getAttribute('role') !== 'button' && el.getAttribute('role') !== 'menuitem') return false;
        return !args.menu || !!el.closest('[role="menu"], .mat-mdc-menu-content');
    }, { turns: browserChatDom.turns, body: browserChatDom.body, menu });
}
const configure = /^(?:Configurar as conversas|Configurar (?:o )?chat|Configure chat|Chat settings)$/i;
const lengthGroup = 'mat-button-toggle-group[formcontrolname="styleGuideButtonSelected"][role="radiogroup"]:visible';
const labels: Record<ResponseLength, RegExp> = {
    default: /^\s*(?:Padrão|Default)\s*$/i,
    longer: /^\s*(?:Mais longa|Longer)\s*$/i,
    shorter: /^\s*(?:Mais curta|Shorter)\s*$/i,
};
const timeout = 5000;
const fail = () => new BrowserFailure('browser_response_length');

export interface LengthChange {
    requested: ResponseLength;
    previous: ResponseLength;
    state: 'saving' | 'verified' | 'unverified';
}
export type TrackLength = (change: LengthChange) => void;

// Both sections offer "Padrão". Only the styleGuideButtonSelected group controls length.
// Accessible names describe the style (e.g. "guia de estilo detalhado"), so use the visible labels.
async function selection(group: Locator): Promise<ResponseLength> {
    if ((await group.count()) !== 1 || await group.evaluate(el => el.getAttribute('aria-disabled') === 'true'))
        throw fail();
    const options = await group.locator('button[role="radio"]:visible').evaluateAll(nodes => nodes.map(el => ({
        label: el.innerText.trim(),
        checked: el.getAttribute('aria-checked'),
    })));
    if (options.length !== responseLengths.length) throw fail();
    let current: ResponseLength | undefined;
    for (const length of responseLengths) {
        const matches = options.filter(option => labels[length].test(option.label));
        const checked = matches[0]?.checked;
        if (matches.length !== 1 || (checked !== 'false' && checked !== 'true')) throw fail();
        if (checked === 'true') {
            if (current) throw fail();
            current = length;
        }
    }
    if (!current) throw fail();
    return current;
}

export async function syncResponseLength(
    page: Page,
    requested: ResponseLength,
    guard: () => void,
    track?: TrackLength,
    verifyOnly = false,
) {
    const trigger = page.locator(notebookSettings);
    const menus = page.locator('.mat-mdc-menu-content:visible, [role="menu"]:visible:not(:has(.mat-mdc-menu-content))');
    const dialogs = page.locator(visibleDialogs);
    const dialog = dialogs.filter({ hasNot: dialogs });
    const group = dialog.locator(lengthGroup);
    const target = group.locator('button[role="radio"]:visible').filter({ hasText: labels[requested] });
    const open = async () => {
        await trigger.waitFor({ state: 'visible', timeout });
        if (await dialogs.count() || await menus.count() || !(await chatControl(trigger))) throw fail();
        guard();
        await trigger.click({ timeout });
        const item = menus.getByRole('menuitem', { name: configure });
        await item.waitFor({ state: 'visible', timeout });
        if (await dialogs.count() || (await menus.count()) !== 1 || !(await chatControl(item, true))) throw fail();
        guard();
        await item.click({ timeout });
        await group.waitFor({ state: 'visible', timeout });
        if ((await dialog.count()) !== 1 || !(await dialog.evaluate((el, turns) =>
            !el.closest(turns + ', .source-panel, [data-source-id], .single-source-container, [role="alertdialog"]'),
            browserChatDom.turns))) throw fail();
        guard();
        return selection(group);
    };

    try {
        const previous = await open();
        if (previous !== requested) {
            if (verifyOnly || (await target.count()) !== 1 || !(await target.isEnabled({ timeout }))) throw fail();
            guard();
            await target.click({ timeout });
            await group.locator('button[role="radio"][aria-checked="true"]').filter({ hasText: labels[requested] })
                .waitFor({ state: 'visible', timeout });
            // Some deployments prefix the accessible label with a BACKUP_MESSAGE_ID.
            // Require a unique visible Save in this settings dialog, independent of localization IDs.
            const save = dialog.locator('button:visible:not([role="radio"])').filter({ hasText: /^\s*(?:Salvar|Save)\s*$/i });
            if ((await dialog.count()) !== 1 || (await save.count()) !== 1 ||
                !(await save.isEnabled({ timeout })) || (await selection(group)) !== requested) throw fail();
            guard();
            track?.({ requested, previous, state: 'saving' });
            await save.click({ timeout });
            await dialog.waitFor({ state: 'hidden', timeout });
            // Re-open instead of trusting the optimistically checked radio. Never retry a save.
            if ((await open()) !== requested) throw fail();
        }
        const close = dialog.getByRole('button', { name: /^(?:Fechar|Close)$/i });
        if ((await close.count()) === 1) {
            guard();
            await close.click({ timeout });
        } else {
            guard();
            await target.press('Escape', { timeout });
        }
        await dialog.waitFor({ state: 'hidden', timeout });
        guard();
        if (!verifyOnly) track?.({ requested, previous, state: 'verified' });
    } catch (error) {
        if (error instanceof BrowserFailure) throw error;
        throw fail();
    }
}
