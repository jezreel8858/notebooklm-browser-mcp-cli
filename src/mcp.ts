#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { allowlist } from './command.ts';
import { server } from './server.ts';

const mcp = server(allowlist(process.env.NOTEBOOKLM_BROWSER_IDS));
process.once('SIGINT', () => void mcp.close());
process.once('SIGTERM', () => void mcp.close());
await mcp.connect(new StdioServerTransport());
