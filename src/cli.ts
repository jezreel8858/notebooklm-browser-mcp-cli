#!/usr/bin/env node
import { createInterface } from 'node:readline/promises';
import { BrowserFailure, login } from './index.ts';
import { isResponseLength } from './contracts.ts';
import { InvalidInput, run } from './command.ts';
import { version } from './version.ts';

const usage =
    'nlm-browser login | check <uuid-ou-url> [--continue] | query <uuid-ou-url> [--continue] [--timeout 30..600] [--response-length default|longer|shorter] [--web-search] [--google-drive] < pergunta.txt' +
    '\nnlm-browser --version | -v' +
    '\nWeb e Google Drive ficam desligados por padrão em cada consulta. Use uma ou ambas as opções para ativar.' +
    '\n--response-length salva o tamanho no notebook (Padrão, Mais longa ou Mais curta). Sem a opção, mantém o atual.' +
    '\nquery exclui o histórico de conversa por padrão. --continue preserva e usa a conversa. check é somente leitura.';
async function stdin() {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const bytes of process.stdin) {
        size += bytes.length;
        if (size > 16384) throw new InvalidInput();
        chunks.push(bytes);
    }
    return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)).trim();
}
async function main() {
    const [cmd, id, ...args] = process.argv.slice(2);
    if ((cmd === '--version' || cmd === '-v') && id === undefined) {
        console.log(version);
        return;
    }
    if (cmd === '--help' || cmd === '-h') {
        console.log(usage);
        return;
    }
    if (cmd === 'login') {
        if (id !== undefined || !process.stdin.isTTY || !process.stdout.isTTY) throw new InvalidInput();
        const terminal = createInterface({ input: process.stdin, output: process.stderr });
        try {
            await login(async () => {
                await terminal.question(
                    'Entre manualmente na conta autorizada. Pressione Enter para fechar o Chrome. ',
                );
            });
        } finally {
            terminal.close();
        }
        console.log(JSON.stringify({ status: 'closed', authentication: 'not_verified' }));
        return;
    }
    if (!id || (cmd !== 'check' && cmd !== 'query')) throw new InvalidInput();
    const input: Record<string, unknown> = { notebookId: id };
    while (args.length) {
        const flag = args.shift();
        if (flag === '--continue' && input.history === undefined) input.history = 'continue';
        else if (cmd === 'query' && flag === '--web-search' && input.webSearch === undefined) input.webSearch = true;
        else if (cmd === 'query' && flag === '--google-drive' && input.googleDrive === undefined) input.googleDrive = true;
        else if (cmd === 'query' && flag === '--response-length' && input.responseLength === undefined) {
            const length = args.shift();
            if (!isResponseLength(length)) throw new InvalidInput();
            input.responseLength = length;
        } else if (
            cmd === 'query' &&
            flag === '--timeout' &&
            input.timeoutSeconds === undefined &&
            /^\d+$/.test(args[0] ?? '')
        )
            input.timeoutSeconds = Number(args.shift());
        else throw new InvalidInput();
    }
    if (cmd === 'query') input.question = await stdin();
    const reply = await run(cmd, input);
    console.log(JSON.stringify(reply));
    if (reply.status === 'error') process.exitCode = 1;
}
main().catch((error: unknown) => {
    const invalid = error instanceof InvalidInput;
    if (invalid) console.error(usage);
    console.log(
        JSON.stringify({
            status: 'error',
            category: invalid ? 'invalid_arguments' : error instanceof BrowserFailure ? error.category : 'browser_ui',
        }),
    );
    process.exitCode = invalid ? 2 : 1;
});
