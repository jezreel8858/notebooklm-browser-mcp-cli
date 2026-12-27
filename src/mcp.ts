#!/usr/bin/env node
import { allowlist } from './command.ts';

try {
    import.meta.resolve('@modelcontextprotocol/sdk/server/stdio.js');
    import.meta.resolve('zod');
} catch (error) {
    if (!(error instanceof Error) || !('code' in error) || error.code !== 'ERR_MODULE_NOT_FOUND') throw error;
    console.error('MCP requer @modelcontextprotocol/sdk e zod. Reinstale com npm install --include=optional notebooklm-browser-mcp-cli.');
    process.exit(1);
}

const { StdioServerTransport } = await import('@modelcontextprotocol/sdk/server/stdio.js');
const { server } = await import('./server.ts');
const mcp = server(allowlist(process.env.NOTEBOOKLM_BROWSER_IDS));
process.once('SIGINT', () => void mcp.close());
process.once('SIGTERM', () => void mcp.close());
await mcp.connect(new StdioServerTransport());
