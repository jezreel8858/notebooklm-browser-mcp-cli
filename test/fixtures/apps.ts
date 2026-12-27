// Trimmed from the operator's markup. No external images, dynamic IDs, or tracking attributes.
function tool(name: string) {
    return `<div role="menuitem" class="toolset-row">
        <img alt="${name}"><span class="toolset-name">${name}</span>
        <mat-slide-toggle class="mat-mdc-slide-toggle toolset-toggle">
            <div class="mdc-form-field">
                <button role="switch" type="button" aria-checked="false" aria-labelledby="empty-${name.length}">
                    <span class="mdc-switch__track"></span>
                </button>
                <label id="empty-${name.length}"></label>
            </div>
        </mat-slide-toggle>
    </div>`;
}

export const appTrigger = `<button type="button" aria-label="Abrir o menu de apps conectados"
    aria-expanded="false" aria-haspopup="menu"><mat-icon aria-hidden="true">tune</mat-icon></button>`;
export const appsMenu = `<div hidden class="toolsets-menu-content">
    ${tool('Web')}${tool('Google Drive')}
    <mat-divider role="separator"></mat-divider>
    <a class="manage-toolsets-item" role="menuitem" href="/apps">Conectar um app</a>
</div>`;

// The existing DOM regressions use both tools off and must never click either switch.
export const disabledApps = appTrigger.replace('<button', `<button id="appsTrigger"
    onclick="this.setAttribute('aria-expanded','true'); document.getElementById('appsPanel').hidden=false"`) +
    appsMenu.replace('<div hidden', `<div hidden id="appsPanel"
        onkeydown="if(event.key==='Escape'){this.hidden=true;document.getElementById('appsTrigger').setAttribute('aria-expanded','false')}"`);
