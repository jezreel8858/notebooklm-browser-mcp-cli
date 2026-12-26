import fs from 'node:fs';
import { randomUUID } from 'node:crypto';

export function hasErrorCode(error: unknown, code: string) {
    return !!error && typeof error === 'object' && 'code' in error && error.code === code;
}

// Chrome gets display, proxy and platform settings, never the MCP host's full environment.
export function browserEnvironment() {
    const allowed =
        /^(?:PATH|PATHEXT|SYSTEMROOT|WINDIR|SYSTEMDRIVE|COMSPEC|HOME|USERPROFILE|USER|USERNAME|HOMEDRIVE|HOMEPATH|APPDATA|LOCALAPPDATA|PROGRAMDATA|PROGRAMFILES(?:\(X86\))?|TEMP|TMP|TMPDIR|LANG|LANGUAGE|LC_.*|TZ|XDG_.*|SSL_CERT_(?:FILE|DIR)|DISPLAY|WAYLAND_DISPLAY|XAUTHORITY|DBUS_SESSION_BUS_ADDRESS|(?:HTTPS?|ALL|NO)_PROXY)$/i;
    return Object.fromEntries(Object.entries(process.env).filter(([k, v]) => v !== undefined && allowed.test(k)));
}

export function acquireLock(file: string, isProcessAlive: (pid: number) => boolean): () => void {
    const temporary = `${file}.${randomUUID()}.tmp`;
    const recovery = `${file}.recover`;
    const contents = `PID=${process.pid} TOKEN=${randomUUID()}\n`;
    const linkLock = () => fs.linkSync(temporary, file);
    try {
        // A hard link publishes the initialized owner record in one exclusive operation.
        fs.writeFileSync(temporary, contents, { flag: 'wx', mode: 0o600 });
        try {
            linkLock();
        } catch (err) {
            if (!hasErrorCode(err, 'EEXIST')) throw err;
            const assertStale = (owner: string): void => {
                const pid = Number(owner.match(/PID=(\d+)/)?.[1]);
                if (!pid) throw new Error('O lock existente não identifica o processo proprietário.');
                if (isProcessAlive(pid)) throw new Error(`O perfil já está em uso (PID=${pid}).`);
            };
            let observedOwner: string | undefined;
            try {
                observedOwner = fs.readFileSync(file, 'utf8');
            } catch (readError) {
                if (!hasErrorCode(readError, 'ENOENT')) throw readError;
            }
            if (observedOwner !== undefined) assertStale(observedOwner);
            fs.mkdirSync(recovery);
            try {
                let currentOwner: string | undefined;
                try {
                    currentOwner = fs.readFileSync(file, 'utf8');
                } catch (readError) {
                    if (!hasErrorCode(readError, 'ENOENT')) throw readError;
                }
                if (currentOwner !== undefined) {
                    assertStale(currentOwner);
                    fs.unlinkSync(file);
                }
                linkLock();
            } finally {
                fs.rmdirSync(recovery);
            }
        }
        return () => {
            if (fs.readFileSync(file, 'utf8') === contents) fs.unlinkSync(file);
        };
    } finally {
        fs.rmSync(temporary, { force: true });
    }
}
