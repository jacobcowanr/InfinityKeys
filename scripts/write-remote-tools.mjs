// Writes docs/remote-tools.json, the tool list the relay copies. Run it after changing src/core/remote-tools.js.
import fs from 'node:fs';
import { remoteToolsContract } from '../src/core/remote-tools.js';

fs.writeFileSync(new URL('../docs/remote-tools.json', import.meta.url), JSON.stringify(remoteToolsContract(), null, 2) + '\n');
