/**
 * Every field has a name a screen reader can say: a label tied to it, a label around it, or an aria-label. A placeholder does not
 * count, since it goes away as soon as something is typed. tests/e2e/control-names.spec.ts checks the pages as drawn; this reads the
 * source, so it also covers the dialogs no page opens by itself.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import * as ts from 'typescript';

const SRC = join(__dirname, '../../src');
const files = (dir: string): string[] => readdirSync(dir).flatMap(name => {
  const path = join(dir, name);
  return statSync(path).isDirectory() ? files(path) : path.endsWith('.tsx') ? [path] : [];
});

const FIELDS = new Set(['input', 'textarea', 'select', 'Select', 'DateField']);
/** Fields named by whoever uses the component they are in. */
const NAMED_OUTSIDE = ['components/settings/SiteEditorModal.tsx MinutesInput'];

function unnamedFields(path: string): string[] {
  const text = readFileSync(path, 'utf8');
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const attributes = (node: ts.JsxOpeningElement | ts.JsxSelfClosingElement) => {
    const found = new Map<string, string>();
    for (const a of node.attributes.properties) found.set(ts.isJsxAttribute(a) ? a.name.getText() : '...', ts.isJsxAttribute(a) ? a.initializer?.getText() ?? 'true' : '');
    return found;
  };
  const labeled = new Set<string>();
  const collect = (node: ts.Node) => {
    if (ts.isJsxOpeningElement(node)) { const target = attributes(node).get('htmlFor'); if (target) labeled.add(target); }
    ts.forEachChild(node, collect);
  };
  collect(source);
  const found: string[] = [];
  const visit = (node: ts.Node, inLabel: boolean, owner: string) => {
    if (ts.isFunctionDeclaration(node) && node.name) owner = node.name.text;
    const within = inLabel || (ts.isJsxElement(node) && node.openingElement.tagName.getText() === 'label');
    if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && FIELDS.has(node.tagName.getText())) {
      const a = attributes(node);
      const named = within || ['...', 'aria-label', 'aria-labelledby', 'hidden', 'aria-hidden'].some(k => a.has(k)) || labeled.has(a.get('id') ?? '')
        // display: none, behind a button that opens the file picker
        || /(^|[\s"'`])hidden([\s"'`]|$)/.test(a.get('className') ?? '');
      const where = `${relative(SRC, path)} ${owner}`;
      if (!named && !NAMED_OUTSIDE.includes(where)) found.push(`${where}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}`);
    }
    ts.forEachChild(node, child => visit(child, within, owner));
  };
  visit(source, false, '');
  return found;
}

describe('field names', () => {
  it('every field in the source has a label or an aria-label', () => {
    expect(files(SRC).flatMap(unnamedFields)).toEqual([]);
  });
});
