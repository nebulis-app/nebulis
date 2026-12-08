import fs from 'fs';
import path from 'path';

/**
 * The PixInsight connector is two PJSR files: NebulisCore.js (settings, client, helpers) and
 * NebulisConnector.js (the dialog), which includes the core with `#include "NebulisCore.js"`.
 * Node cannot read PJSR `#directives`; turning them into comments lets it evaluate the rest.
 */

const DIR = path.join(process.cwd(), 'server', 'assets', 'pixinsight');

export const CORE_SOURCE = fs.readFileSync(path.join(DIR, 'NebulisCore.js'), 'utf8');
export const DIALOG_SOURCE = fs.readFileSync(path.join(DIR, 'NebulisConnector.js'), 'utf8');
/** Both files, core first, as PixInsight sees them once the include is resolved. */
export const CONNECTOR_SOURCE = `${CORE_SOURCE}\n${DIALOG_SOURCE}`;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function evalPjsr(code: string, globals: Record<string, unknown> = {}): any {
  const mod: { exports: Record<string, unknown> } = { exports: {} };
  const names = Object.keys(globals);
  new Function('module', 'exports', ...names, code.replace(/^#.*$/gm, '// pjsr directive'))(mod, mod.exports, ...names.map(n => globals[n]));
  return mod.exports;
}

/** The whole connector (core and dialog), with every export of both. */
export const loadConnector = () => evalPjsr(CONNECTOR_SOURCE);

/** The core alone, as another script includes it. */
export const loadCore = () => evalPjsr(CORE_SOURCE);
