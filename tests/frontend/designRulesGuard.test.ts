/**
 * Design rules for selection looks. Selected looks come from components/filters/selection.ts, so a page
 * cannot grow its own. These catch the spellings that used to drift.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import * as ts from 'typescript';

const SRC = join(__dirname, '../../src');
const files = (dir: string): string[] => readdirSync(dir).flatMap(name => {
  const path = join(dir, name);
  return statSync(path).isDirectory() ? files(path) : path.endsWith('.tsx') ? [path] : [];
});
const sources = files(SRC).map(path => ({ path: relative(SRC, path), text: readFileSync(path, 'utf8') }));
const offenders = (pattern: RegExp) => sources
  .flatMap(({ path, text }) => text.split('\n').flatMap((line, i) => pattern.test(line) ? [`${path}:${i + 1}`] : []));

describe('selected states follow one rule set', () => {
  it('no solid amber fill marks a selected label', () => {
    // A ternary whose chosen branch fills the control with amber and sets text on it.
    const found = offenders(/\?\s*'bg-accent-500 text-white/).map(at => at.replace(/:\d+$/, ''));
    expect(found.sort()).toEqual([]);
  });

  it('underline tabs take their color from tab-active, not from a per-page amber', () => {
    expect(offenders(/'border-accent-500 text-accent-500'/)).toEqual([]);
    for (const path of ['components/observationDetail/ObservationTabs.tsx', 'components/objectMedia/MediaToolbar.tsx', 'components/telescopeControl/ops/OpsTabs.tsx']) {
      expect(sources.find(s => s.path === path)!.text, path).toContain('TAB_ACTIVE');
    }
  });

  it('the neutral selected look is written in one place', () => {
    expect(offenders(/'(chip-selected )?bg-slate-100 text-slate-900( ring-slate-100)?' : 'bg-slate-800 text-white/)).toEqual([]);
  });
});

describe('dropdowns use the shared Select', () => {
  it('no page writes a bare <select>', () => {
    // A native select keeps the browser's look, which Safari draws about 22px tall whatever the padding says.
    // ui/Select.tsx turns that off and draws the input look of docs/DESIGN.md section 6.
    const found = offenders(/<select\b/).map(at => at.replace(/:\d+$/, ''));
    expect([...new Set(found)].sort()).toEqual([
      // The primitive itself.
      'components/ui/Select.tsx',
      // Draws its own look with a leading icon (appearance-none plus its own chevron): the Observations
      // toolbar's telescope filter.
      'components/observations/ObservationsToolbar.tsx',
    ].sort());
  });
});


describe('shared form controls', () => {
  it('no page writes a bare date input', () => {
    // Dates go through ui/DateField.tsx so the browser chrome is replaced by the app's input look and calendar mark.
    const found = offenders(/\btype="date"/).map(at => at.replace(/:\d+$/, ''));
    expect([...new Set(found)].sort()).toEqual(['components/ui/DateField.tsx']);
  });

  it('visible file inputs use the shared FileInput', () => {
    // Hidden inputs behind a button are the platform file picker and stay allowed; these remaining visible ones
    // are the baseline while they move to ui/FileInput.tsx. Shrink this list as files migrate, never add to it.
    const found = [...new Set(offenders(/\btype="file"/).map(at => at.replace(/:\d+$/, '')))].sort();
    expect(found).toEqual([
      'components/GalleryImageModal.tsx',
      'components/ImportModal.tsx',
      'components/UploadProcessedModal.tsx',
      'components/UploadProjectArchiveModal.tsx',
      'components/explore/ExploreWishlist.tsx',
      'components/objectDetail/ObjectProcessedSection.tsx',
      'components/objectDetail/ObjectProjectArchivesSection.tsx',
      'components/objectMedia/ObjectMediaView.tsx',
      'components/observations/NewObservationForm.tsx',
      'components/settings/SitePhotosSection.tsx',
      'components/settings/TelescopePhotoEditor.tsx',
      'components/telescopeControl/ops/KeyLanding.tsx',
      'components/telescopeControl/ops/KeyManager.tsx',
      'components/ui/FileInput.tsx',
    ].sort());
  });


describe('icon-only controls', () => {
  it('icon-only controls use Tip, never a native title', () => {
    // A native title tooltip is desktop-only and does not appear in page screenshots or on touch.
    // Icon-only buttons and links carry aria-label and use ui/Tip for the hover hint. Text controls may still use title.
    const found: string[] = [];
    const expressionVisible = (e: ts.Expression | undefined): boolean => {
      if (!e) return false;
      if (ts.isConditionalExpression(e)) return expressionVisible(e.whenTrue) || expressionVisible(e.whenFalse);
      if (ts.isParenthesizedExpression(e)) return expressionVisible(e.expression);
      if (ts.isJsxElement(e) || ts.isJsxFragment(e)) return nodeVisible(e);
      if (ts.isJsxSelfClosingElement(e)) return false;
      return ts.isCallExpression(e) || ts.isIdentifier(e) || ts.isPropertyAccessExpression(e)
        || ts.isBinaryExpression(e) || ts.isTemplateExpression(e) || ts.isStringLiteral(e) || ts.isNumericLiteral(e);
    };
    const hasVisibleText = (node: ts.Node): boolean => {
      if (ts.isJsxText(node)) return node.text.trim().length > 0;
      if (ts.isJsxExpression(node)) return expressionVisible(node.expression);
      if (ts.isJsxElement(node) || ts.isJsxFragment(node)) return nodeVisible(node);
      return false;
    };
    const nodeVisible = (node: ts.JsxElement | ts.JsxFragment): boolean => node.children.some(hasVisibleText);
    for (const { path, text } of sources) {
      const sf = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
      const visit = (node: ts.Node) => {
        if (ts.isJsxElement(node)) {
          const tag = node.openingElement.tagName.getText(sf);
          if (tag === 'button' || tag === 'a') {
            const attrs = node.openingElement.attributes.properties;
            const hasTitle = attrs.some(a => ts.isJsxAttribute(a) && a.name.getText(sf) === 'title');
            if (hasTitle && !hasVisibleText(node)) {
              found.push(`${path}:${sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1}`);
            }
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(sf);
    }
    expect(found).toEqual([]);
  });
});

  it('file inputs outside FileInput are hidden behind their own button', () => {
    const violations: string[] = [];
    for (const { path, text } of sources) {
      if (path === 'components/ui/FileInput.tsx') continue;
      const sf = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
      const visit = (node: ts.Node) => {
        if ((ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) && node.tagName.getText(sf) === 'input') {
          const attrs = node.attributes.properties;
          const typeAttr = attrs.find(a => ts.isJsxAttribute(a) && a.name.getText(sf) === 'type');
          const isFile = typeAttr && ts.isJsxAttribute(typeAttr) && typeAttr.initializer && ts.isStringLiteral(typeAttr.initializer) && typeAttr.initializer.text === 'file';
          if (isFile) {
            const hiddenAttr = attrs.some(a => ts.isJsxAttribute(a) && a.name.getText(sf) === 'hidden');
            const classAttr = attrs.find(a => ts.isJsxAttribute(a) && ['className', 'class'].includes(a.name.getText(sf)));
            const classText = classAttr && ts.isJsxAttribute(classAttr) ? classAttr.initializer?.getText(sf) ?? '' : '';
            if (!hiddenAttr && !/\bhidden\b|\bsr-only\b/.test(classText)) {
              violations.push(`${path}:${sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1}`);
            }
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(sf);
    }
    expect(violations).toEqual([]);
  });

  it('no page writes a native checkbox outside ui/Checkbox', () => {
    // Checkboxes go through ui/Checkbox.tsx so the mark, focus ring and hit area are shared.
    // The lookahead ignores the CSS selector [type="checkbox"] in the processing keyboard helper.
    const found = [...new Set(offenders(/type="checkbox"(?!\])/).map(at => at.replace(/:\d+$/, '')))].filter(p => p !== 'components/ui/Checkbox.tsx').sort();
    expect(found).toEqual([]);
  });
});
