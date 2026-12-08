import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import vm from 'vm';
import { CDN_HOSTS } from '../../scripts/stellarium-rewrite.mjs';

/**
 * The Stellarium engine (swe-*.wasm) carries URLs of its own, which stellarium-rewrite.mjs cannot reach: it rewrites
 * HTML, JS and CSS only. The satellites' TLE file was requested from Stellarium's CDN and blocked by the sky page's CSP
 * (nebulis-app/nebulis#137). nebulis-geo.js, loaded before the bundle on both sky pages, sends such requests to the copy.
 */

const SOURCE = fs.readFileSync(path.join(process.cwd(), 'scripts', 'stellarium-geo.js'), 'utf8');
const STELLARIUM = path.join(process.cwd(), 'public', 'stellarium');
const TLE = 'https://stellarium.sfo2.digitaloceanspaces.com/skysources/v4/tle_satellite.jsonl.gz';

/** Runs the script in a page-like context and returns the URLs that XMLHttpRequest.open and fetch were handed. */
function load() {
  const opened: string[] = [];
  const fetched: string[] = [];
  class XMLHttpRequest { open(_method: string, url: string) { opened.push(url); } }
  class Request { url: string; constructor(url: string) { this.url = url; } }
  const window: Record<string, unknown> = {};
  const context = {
    window, XMLHttpRequest, Request, URL, URLSearchParams,
    location: { search: '' }, navigator: {}, setTimeout,
    fetch: (input: unknown) => { fetched.push(typeof input === 'string' ? input : (input as Request).url); return Promise.resolve(null); },
  };
  window.fetch = context.fetch;
  vm.runInNewContext(SOURCE, context);
  const xhr = (url: string | URL) => new context.XMLHttpRequest().open('GET', url as string);
  const fetch = (input: unknown) => (window.fetch as (i: unknown) => Promise<unknown>)(input);
  return { opened, fetched, xhr, fetch, Request };
}

describe('nebulis-geo.js keeps the engine\'s downloads on the copy', () => {
  it('knows the same CDN hosts as the rewrite', () => {
    const hosts = /var CDN_HOSTS = (\[[^\]]*\])/.exec(SOURCE)?.[1];
    expect(JSON.parse((hosts ?? '[]').replace(/'/g, '"'))).toEqual(CDN_HOSTS);
  });

  it('sends a request for the TLE file to /stellarium/cdn/, through XMLHttpRequest or fetch', () => {
    const page = load();
    page.xhr(TLE);
    void page.fetch(TLE);
    void page.fetch(new page.Request(TLE));
    const local = '/stellarium/cdn/stellarium.sfo2.digitaloceanspaces.com/skysources/v4/tle_satellite.jsonl.gz';
    expect(page.opened).toEqual([local]);
    expect(page.fetched).toEqual([local, local]);
  });

  it('leaves every other address alone', () => {
    const page = load();
    const others = [
      '/stellarium/cdn/stellarium.sfo2.cdn.digitaloceanspaces.com/surveys/dss/v1/properties',
      'https://api.stellarium.com/api/v2/skysources/',
      'https://stellarium.sfo2.digitaloceanspaces.com.example.org/x',
      'http://stellarium.sfo2.digitaloceanspaces.com/x',
    ];
    for (const url of others) page.xhr(url);
    expect(page.opened).toEqual(others);
  });

  it('is the served copy, loaded before the bundle on both sky pages', () => {
    expect(fs.readFileSync(path.join(STELLARIUM, 'nebulis-geo.js'), 'utf8')).toBe(SOURCE);
    for (const page of ['index.html', 'embed.html']) {
      const html = fs.readFileSync(path.join(STELLARIUM, page), 'utf8');
      expect(html.indexOf('nebulis-geo.js'), page).toBeGreaterThan(0);
      expect(html.indexOf('nebulis-geo.js'), page).toBeLessThan(html.indexOf('<script type="module"'));
    }
  });

  it('covers a file the copy has: the TLE file is in the install list', () => {
    const files = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'scripts', 'stellarium-files.json'), 'utf8')) as Array<{ path: string }>
      | { files: Array<{ path: string }> };
    const list = Array.isArray(files) ? files : files.files;
    expect(list.map(f => f.path)).toContain('cdn/stellarium.sfo2.digitaloceanspaces.com/skysources/v4/tle_satellite.jsonl.gz');
  });
});
