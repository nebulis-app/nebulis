/**
 * Keeps synchronous filesystem calls (`fs.statSync`, `readdirSync`, `existsSync`, ...) out of the request path.
 *
 * Nebulis runs on one event loop, and the library may live on a NAS or an SMB share. One slow `stat` there stalls every
 * request, `/health` and the telescope status included. That froze real installs on 2026-12-02 (an integration route,
 * 7 to 24 s) and again on 2026-12-05. Use `fs.promises` (or `fs/promises`) and give a network path a timeout.
 *
 * The rule runs on `server/routes/**` and `server/lib/library/**`. Existing calls are held by the bulk suppressions in
 * `eslint-suppressions.json`, so the count can only fall: converting a file lowers its number, and a new call fails lint.
 * After converting calls, run `npx eslint --prune-suppressions` to take the lowered counts into the file.
 *
 * Code that really runs once and before the server listens (a boot migration, a CLI step) or on a local path that a
 * network library never touches keeps the call with
 * `// eslint-disable-next-line local/no-sync-fs -- <why it cannot block a request>`.
 */

const FS_MODULES = new Set(['fs', 'node:fs']);
const SYNC_NAME = /Sync$/;

export default {
  meta: {
    type: 'problem',
    docs: { description: 'Ban synchronous fs calls in routes and the library layer' },
    schema: [],
    messages: {
      syncFs: '`{{name}}` blocks the event loop, and the library may be on a network share. Use the async `fs.promises` version, or disable with a reason if this only runs at boot.',
    },
  },
  create(context) {
    const sourceCode = context.sourceCode;
    // Local names bound to the whole fs module: `import fs from 'fs'`, `import * as fs from 'node:fs'`.
    const moduleNames = new Set();

    return {
      ImportDeclaration(node) {
        if (!FS_MODULES.has(node.source.value)) return;
        for (const spec of node.specifiers) {
          if (spec.type === 'ImportDefaultSpecifier' || spec.type === 'ImportNamespaceSpecifier') {
            moduleNames.add(spec.local.name);
          } else if (spec.type === 'ImportSpecifier' && SYNC_NAME.test(spec.imported.name ?? spec.imported.value)) {
            // `import { statSync } from 'fs'`: report every use, so a second call is counted too.
            const [variable] = sourceCode.getDeclaredVariables(spec);
            for (const ref of variable?.references ?? []) {
              context.report({ node: ref.identifier, messageId: 'syncFs', data: { name: spec.imported.name } });
            }
          }
        }
      },
      MemberExpression(node) {
        if (node.computed || node.object.type !== 'Identifier' || node.property.type !== 'Identifier') return;
        if (!moduleNames.has(node.object.name) || !SYNC_NAME.test(node.property.name)) return;
        context.report({ node, messageId: 'syncFs', data: { name: `fs.${node.property.name}` } });
      },
    };
  },
};
