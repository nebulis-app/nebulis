/**
 * Finds the server's SQL that reads a whole per-file or per-event table, by asking SQLite for each query's plan.
 *
 * Every SQL string passed to `db.prepare(...)` under server/ is taken from the source, with its `${...}` parts filled in
 * from constants where they are known, and planned against the real schema. Used by sqlWholeLibraryReads.test.ts.
 */
import fs from 'fs';
import path from 'path';
import ts from 'typescript';
import type Database from 'better-sqlite3';

/** Tables with a row per file, per frame or per logged event: they reach hundreds of thousands of rows. */
export const LARGE_TABLES = new Set([
  'libraryFiles', 'subFrameHeaderCache', 'fitsHeaderCache', 'frameMetrics', 'frameMetricsDeleted', 'frameReview',
  'frameMeasureFailures', 'frameDarkLevels', 'fileWcs', 'fileGeometryEdits', 'fileSolveFailures', 'libraryDeletedFiles',
  'scopeLogSamples', 'scopeLogEvents', 'sessionImportLog', 'systemLog', 'asiairEvents', 'asiairGuideRuns',
]);

/** Columns that split a large table into a few huge parts, so an index on one still reads most of the table. */
const WIDE_COLUMNS = new Set(['telescopeId', 'sourceId', 'siteId', 'role', 'version', 'type', 'kind', 'parserVersion', 'level', 'source']);

export interface SqlSite { file: string; line: number; sql: string | null; raw: string }
export interface WholeRead { file: string; line: number; sql: string; table: string; step: string }

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === 'dist' || e.name === 'node_modules' ? [] : sourceFiles(p);
    return /\.ts$/.test(e.name) && !/\.d\.ts$/.test(e.name) ? [p] : [];
  });
}

/** Every `prepare(<sql>)` under `root`, a folder path from the repo root. `sql` is null when the text is only known at run time. */
export function collectSql(root: string): SqlSite[] {
  const parsed = sourceFiles(root).map(file => ({
    file, tree: ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true),
  }));
  // Constants by name. A name declared twice with different values is ambiguous across files, so its own file wins.
  const byFile = new Map<string, Map<string, ts.Expression>>();
  const global = new Map<string, ts.Expression>();
  for (const { file, tree } of parsed) {
    const own = new Map<string, ts.Expression>();
    byFile.set(file, own);
    const visit = (n: ts.Node): void => {
      if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer) {
        own.set(n.name.text, n.initializer);
        if (n.parent.parent.parent === tree) global.set(n.name.text, n.initializer);
      }
      ts.forEachChild(n, visit);
    };
    visit(tree);
  }
  const text = (e: ts.Expression, file: string, depth = 0): string | null => {
    if (depth > 6) return null;
    if (ts.isStringLiteralLike(e)) return e.text;
    if (ts.isNumericLiteral(e)) return e.text;
    if (ts.isAsExpression(e) || ts.isParenthesizedExpression(e)) return text(e.expression, file, depth + 1);
    if (ts.isConditionalExpression(e)) return text(e.whenTrue, file, depth + 1) || text(e.whenFalse, file, depth + 1);
    if (ts.isIdentifier(e)) {
      const init = byFile.get(file)?.get(e.text) ?? global.get(e.text);
      return init ? text(init, file, depth + 1) : null;
    }
    if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      const l = text(e.left, file, depth + 1), r = text(e.right, file, depth + 1);
      return l === null || r === null ? null : l + r;
    }
    if (ts.isTemplateExpression(e)) {
      let out = e.head.text;
      for (const span of e.templateSpans) {
        // What is left unknown is nearly always a list of placeholders.
        out += (text(span.expression, file, depth + 1) ?? '?') + span.literal.text;
      }
      return out;
    }
    return null;
  };
  const sites: SqlSite[] = [];
  for (const { file, tree } of parsed) {
    const visit = (n: ts.Node): void => {
      if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === 'prepare' && n.arguments[0]) {
        const arg = n.arguments[0];
        sites.push({ file: path.relative(process.cwd(), file), line: tree.getLineAndCharacterOfPosition(arg.getStart()).line + 1,
          sql: text(arg, file), raw: arg.getText() });
      }
      ts.forEachChild(n, visit);
    };
    visit(tree);
  }
  return sites;
}

const NOT_ALIASES = /^(where|on|using|left|inner|cross|join|group|order|limit|set|indexed|not|natural|union|values|select|as)$/i;

/** Alias (or name) to table, for the large tables a query names. */
function largeAliases(sql: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of sql.matchAll(/\b(\w+)\b(?=(?:\s+(?:AS\s+)?(\w+))?)/gi)) {
    if (!LARGE_TABLES.has(m[1]!)) continue;
    out.set(m[1]!, m[1]!);
    if (m[2] && !NOT_ALIASES.test(m[2])) out.set(m[2], m[1]!);
  }
  return out;
}

/** The steps of one query that read a large table from end to end, or a part of it that is most of it. Throws when it does not parse. */
export function wholeReads(db: Database.Database, sql: string): { table: string; step: string }[] {
  const aliases = largeAliases(sql);
  if (aliases.size === 0) return [];
  // A bound value does not change which index is used, so placeholders become a literal.
  const planned = sql.replace(/'(?:[^']|'')*'|\?\d*|[@:$][A-Za-z_]\w*/g, m => (m.startsWith("'") ? m : "'1'"));
  const plan = db.prepare<[], { detail: string }>(`EXPLAIN QUERY PLAN ${planned}`).all().map(r => r.detail);
  const sorts = plan.some(d => /TEMP B-TREE FOR (GROUP BY|ORDER BY|DISTINCT)/.test(d));
  // A LIMIT with no sort or total stops early: a page or a batch. Not when a scan also filters, because it then reads on
  // until enough rows match, which is the whole table when few do.
  const paged = /\bLIMIT\b[^()]*$/i.test(sql.trim()) && !sorts && !/\b(COUNT|SUM|AVG|MIN|MAX|TOTAL)\s*\(/i.test(sql);
  const filters = /\bWHERE\b/i.test(sql);
  const partial = new Set(db.prepare<[], { name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'index' AND sql LIKE '% WHERE %'").all().map(r => r.name));
  const out: { table: string; step: string }[] = [];
  for (const step of plan) {
    const m = /^(SCAN|SEARCH) (\w+)(?:.*?INDEX (\w+))?(?:.*\((\w+)[=<>])?/.exec(step);
    const table = m && aliases.get(m[2]!);
    if (!m || !table || (paged && (m[1] === 'SEARCH' || !filters)) || (m[3] && partial.has(m[3]))) continue;
    const two = / AND /.test(step);
    // MIN or MAX of a column with no index is called a SEARCH with nothing it searches by.
    const unkeyed = m[1] === 'SEARCH' && !step.includes('(') && !step.includes('INDEX');
    if (m[1] === 'SCAN' || unkeyed || (m[4] && WIDE_COLUMNS.has(m[4]) && !two)) out.push({ table, step });
  }
  return out;
}
