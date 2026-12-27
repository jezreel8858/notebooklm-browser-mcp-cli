import type { browserChatDom } from './dom.ts';

export type CopyResult =
    | { status: 'COPIED'; text: string; method: 'writeText' | 'write' | 'copy' }
    | { status: 'UNAVAILABLE' | 'AMBIGUOUS' | 'TIMEOUT' | 'EMPTY' | 'TOO_LARGE' };

interface CopyOptions {
    selectors: typeof browserChatDom;
    timeout: number;
    maxBytes: number;
}

/** Serialized by Playwright. Capture the application's new write, never the OS clipboard. */
export async function copyResponseInPage(container: HTMLElement, options: CopyOptions): Promise<CopyResult> {
    const { selectors, timeout, maxBytes } = options;
    const label = new RegExp(selectors.copyLabel, 'i');
    const buttons = Array.from(container.querySelectorAll('button')).filter((button) => {
        if (button.closest('pre, code, [hidden], [aria-hidden="true"], ' + selectors.thinking + ', ' + selectors.body))
            return false;
        if (button.disabled || button.getAttribute('aria-disabled') === 'true' || !button.getClientRects().length)
            return false;
        const name = (button.getAttribute('aria-label') ?? button.getAttribute('title') ??
            button.getAttribute('mattooltip') ?? button.innerText).trim();
        return label.test(name) && getComputedStyle(button).visibility === 'visible';
    });
    if (buttons.length !== 1) return { status: buttons.length ? 'AMBIGUOUS' : 'UNAVAILABLE' };

    // Use the button already resolved in this turn. Never re-resolve a global locator on click.
    const button = buttons[0]!;
    const clipboard = navigator.clipboard;
    let finish!: (result: CopyResult) => void;
    const result = new Promise<CopyResult>((resolve) => { finish = resolve; });
    const receive = (text: string, method: 'writeText' | 'write' | 'copy') => {
        if (typeof text !== 'string' || !text.trim()) finish({ status: 'EMPTY' });
        else if (text.length > maxBytes || new TextEncoder().encode(text).length > maxBytes)
            finish({ status: 'TOO_LARGE' });
        else finish({ status: 'COPIED', text, method });
    };
    const writeText = async (text: string) => receive(text, 'writeText');
    const write = async (items: ClipboardItem[]) => {
        try {
            const item = items.find((entry) => entry.types.includes('text/plain'));
            if (!item) return finish({ status: 'EMPTY' });
            const blob = await item.getType('text/plain');
            if (blob.size > maxBytes) return finish({ status: 'TOO_LARGE' });
            receive(await blob.text(), 'write');
        } catch {
            finish({ status: 'UNAVAILABLE' });
        }
    };
    // Angular CDK can create, select and remove a temporary textarea in the same event.
    const existing = new Set(document.querySelectorAll('textarea, input'));
    const onCopy = (event: ClipboardEvent) => {
        event.preventDefault();
        const field = document.activeElement;
        const selected = (field instanceof HTMLTextAreaElement || field instanceof HTMLInputElement) &&
            !existing.has(field) && field.selectionStart === 0 && field.selectionEnd === field.value.length
            ? field.value : '';
        const data = event.clipboardData;
        queueMicrotask(() => receive(data?.getData('text/plain') || selected, 'copy'));
    };
    const saved = new Map<string, PropertyDescriptor | undefined>();
    const timer = setTimeout(() => finish({ status: 'TIMEOUT' }), timeout);
    try {
        if (clipboard) {
            for (const [name, value] of Object.entries({ writeText, write })) {
                const previous = Object.getOwnPropertyDescriptor(clipboard, name);
                Object.defineProperty(clipboard, name, { configurable: true, value });
                saved.set(name, previous);
            }
        }
        window.addEventListener('copy', onCopy, true);
        button.click();
        return await result;
    } catch {
        return { status: 'UNAVAILABLE' };
    } finally {
        clearTimeout(timer);
        window.removeEventListener('copy', onCopy, true);
        for (const [name, previous] of saved) {
            if (previous) Object.defineProperty(clipboard, name, previous);
            else Reflect.deleteProperty(clipboard, name);
        }
    }
}
