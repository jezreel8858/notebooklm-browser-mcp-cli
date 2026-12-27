import { readFileSync } from 'node:fs';

// Both src/ and dist/ live one level below the installed package manifest.
export const { name, version }: { name: string; version: string } = JSON.parse(
    readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
);
