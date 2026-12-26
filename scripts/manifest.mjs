import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { apiVersion } from '../dist/index.js';

const root = path.resolve(import.meta.dirname, '..');
const { version, dependencies } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const dist = path.join(root, 'dist');
const names = fs
    .readdirSync(dist)
    .filter((name) => name.endsWith('.js'))
    .sort();
const files = Object.fromEntries(
    names.map((name) => [
        name,
        createHash('sha256')
            .update(fs.readFileSync(path.join(dist, name)))
            .digest('hex'),
    ]),
);
console.log(JSON.stringify({ version, apiVersion, playwright: dependencies.playwright, files }, null, 4));
