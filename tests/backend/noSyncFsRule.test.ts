import { describe, it } from 'vitest';
import { RuleTester } from 'eslint';
import rule from '../../eslint-rules/no-sync-fs.js';

// RuleTester calls describe/it itself; point it at vitest's.
RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const tester = new RuleTester({ languageOptions: { ecmaVersion: 2022, sourceType: 'module' } });

describe('local/no-sync-fs', () => {
  tester.run('no-sync-fs', rule, {
    valid: [
      "import fs from 'fs'; await fs.promises.stat(p);",
      "import { promises as fsp } from 'node:fs'; await fsp.readdir(p);",
      "import fsp from 'fs/promises'; await fsp.statSync;",
      "import fs from 'fs'; fs.createReadStream(p);",
      // Not the fs module, so a method that happens to end in Sync is none of our business.
      "import db from './db'; db.runSync();",
      "const fs = makeFakeFs(); fs.statSync(p);",
    ],
    invalid: [
      { code: "import fs from 'fs'; fs.statSync(p);", errors: [{ messageId: 'syncFs', data: { name: 'fs.statSync' } }] },
      { code: "import fs from 'node:fs'; fs.existsSync(p) && fs.readFileSync(p);", errors: [{ messageId: 'syncFs' }, { messageId: 'syncFs' }] },
      { code: "import * as nodeFs from 'fs'; nodeFs.readdirSync(p);", errors: [{ messageId: 'syncFs', data: { name: 'fs.readdirSync' } }] },
      // A named import is reported at every use, so a second call raises the count.
      { code: "import { statSync, readFileSync } from 'fs'; statSync(a); statSync(b); readFileSync(c);", errors: [{ messageId: 'syncFs' }, { messageId: 'syncFs' }, { messageId: 'syncFs' }] },
      { code: "import { statSync as st } from 'node:fs'; st(a);", errors: [{ messageId: 'syncFs', data: { name: 'statSync' } }] },
    ],
  });
});
