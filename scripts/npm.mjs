import { execFileSync } from 'node:child_process';

// npm run exposes npm-cli.js, including on Windows. No shell or quoting of paths required.
export function npm(args, options = {}) {
    return execFileSync(process.execPath, [process.env.npm_execpath, ...args], {
        encoding: 'utf8',
        stdio: ['pipe', 'pipe', 'inherit'],
        ...options,
    });
}
