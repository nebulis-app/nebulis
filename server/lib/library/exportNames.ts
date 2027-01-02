/**
 * Names for the lights of an export, from a template the user writes (nebulis-app/nebulis#216):
 * `{object}_{night}_{filter}_{exposure}_{n}` gives `NGC7000_2026-12-01_L-eNhance_300s_0001.fit`.
 * Only the copies in the ZIP, or the files the PixInsight connector downloads, are named this way:
 * the library's own files never change.
 */

export const MAX_NAME_TEMPLATE_LENGTH = 200;

/** What the dialog offers first: what most archives sort by. */
export const DEFAULT_NAME_TEMPLATE = '{object}_{night}_{filter}_{exposure}_{n}';

/** The tokens a template can use, in the order the dialog lists them. */
export const NAME_TOKENS = ['object', 'night', 'filter', 'exposure', 'gain', 'bin', 'temp', 'n', 'name'] as const;
export type NameToken = (typeof NAME_TOKENS)[number];

export interface LightNameFacts {
  object: string;
  night: string;
  filter: string | null;
  exposureSec: number | null;
  gain: number | null;
  binning: number | null;
  sensorTempC: number | null;
  /** The light's place in its group (night, filter, settings), from 1. */
  index: number;
  /** The file's own name, with its extension. */
  fileName: string;
}

const TOKEN_RE = /\{([a-z]+)\}/g;

/** Why a template cannot be used, or null when it can. Each name must be told apart: `{n}` or `{name}` is required. */
export function nameTemplateProblem(template: string): string | null {
  if (template.length > MAX_NAME_TEMPLATE_LENGTH) return `The template is longer than ${MAX_NAME_TEMPLATE_LENGTH} characters`;
  const unknown = [...template.matchAll(TOKEN_RE)].map(m => m[1]).filter(t => !(NAME_TOKENS as readonly string[]).includes(t));
  if (unknown.length) return `Unknown token {${unknown[0]}}`;
  if (!/\{(n|name)\}/.test(template)) return 'The template needs {n} or {name}, so each file gets a name of its own';
  return null;
}

/** A piece of a file name: anything but letters, digits, `.`, `+` and `-` becomes `_`. */
const part = (s: string) => s.replace(/[^\w.+-]+/g, '_').replace(/^_+|_+$/g, '');

const trimNumber = (n: number) => String(Number(n.toFixed(2)));

/** The light's name from the template, keeping its extension. Null or blank template: the file's own name. */
export function lightExportName(template: string | null | undefined, f: LightNameFacts): string {
  const t = template?.trim();
  if (!t) return f.fileName;
  const dot = f.fileName.lastIndexOf('.');
  const ext = dot > 0 ? f.fileName.slice(dot) : '';
  const stem = dot > 0 ? f.fileName.slice(0, dot) : f.fileName;
  const value = (token: NameToken): string => {
    switch (token) {
      case 'object': return f.object;
      case 'night': return f.night;
      case 'filter': return f.filter ?? 'NoFilter';
      case 'exposure': return f.exposureSec === null ? '' : `${trimNumber(f.exposureSec)}s`;
      case 'gain': return f.gain === null ? '' : `gain${trimNumber(f.gain)}`;
      case 'bin': return f.binning === null ? '' : `bin${f.binning}`;
      case 'temp': return f.sensorTempC === null ? '' : `${trimNumber(f.sensorTempC)}C`;
      case 'n': return String(f.index).padStart(4, '0');
      case 'name': return stem;
    }
  };
  const rendered = t.replace(TOKEN_RE, (whole, token: string) =>
    (NAME_TOKENS as readonly string[]).includes(token) ? part(value(token as NameToken)) : whole);
  // A token with no value leaves its separators behind: `a__b` and a trailing `_` go (a `-` can be a sign: kept).
  const name = part(rendered).replace(/_{2,}/g, '_').replace(/^_+|_+$/g, '');
  return `${name || stem}${ext}`;
}
