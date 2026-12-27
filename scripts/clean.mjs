import { rmSync } from 'node:fs';

// Never accept a path from the caller. rm removes a symlink itself, not its target.
rmSync(new URL('../dist', import.meta.url), { recursive: true, force: true, maxRetries: 3 });
