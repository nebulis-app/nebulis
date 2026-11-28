import { describe, it, expect } from 'vitest';
import express from 'express';
import request from 'supertest';
import fs from 'fs';
import path from 'path';

import {
  LEGACY_SEESTAR_ALIASES,
  legacySeestarAlias,
  rewriteLegacySeestarPath,
} from '../../server/routes/seestarLegacy';

/**
 * Client-to-route contract.
 *
 * `openapiParity.test.ts` compares the spec to the routers. Neither it nor any
 * other gate compares a *client* to the routers, which is how three `/seestar/*`
 * paths that the iOS and Android sources still call became 404s without a single
 * failing test (2026-11-14 architecture review, finding B4).
 *
 * This file closes that class. For every path in `fixtures/clientPaths.json`
 * (each with the call site it came from) it asserts one of two things:
 *
 *   1. the path is a real route, or
 *   2. a declared `/seestar/*` alias rewrites it onto a real route.
 *
 * Anything else fails. When a client stops calling a path, delete its fixture row;
 * when a path becomes a real route, delete its alias. Both are forced here rather
 * than remembered.
 */

interface ClientPath {
  readonly method: string;
  readonly path: string;
  readonly client: string;
  readonly file: string;
  readonly line: number;
  readonly note: string;
}

interface InventoryRoute {
  readonly method: string;
  readonly path: string;
}

const ROOT = process.cwd();
const INVENTORY: InventoryRoute[] = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'tests', 'backend', 'fixtures', 'routeInventory.json'), 'utf8'),
);
const CLIENT_PATHS: ClientPath[] = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'tests', 'backend', 'fixtures', 'clientPaths.json'), 'utf8'),
);

/** `/library/:objectId` matches `/library/m42`; `{objectId}` is filled by the fixture. */
function routeMatches(inventoryPath: string, concretePath: string): boolean {
  const pattern = inventoryPath
    .split('/')
    .map((segment) => (segment.startsWith(':') ? '[^/]+' : segment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
    .join('/');
  return new RegExp(`^${pattern}$`).test(concretePath);
}

function findRoute(method: string, concretePath: string): InventoryRoute | undefined {
  return INVENTORY.find(
    (route) => route.method === method.toUpperCase() && routeMatches(route.path, concretePath),
  );
}

/** Fill every `{placeholder}` so the path can be matched; the value is irrelevant. */
function concretize(clientPath: string): string {
  return clientPath
    .replace(/\{[^}]+\}/g, 'sample-id')
    .replace(/\?.*$/, '');
}

/** The alias that owns this client path, if any. */
function aliasTarget(method: string, clientPath: string): string | null {
  return rewriteLegacySeestarPath(method, concretize(clientPath));
}

describe('client path contract', () => {
  it('holds at least one recorded client path', () => {
    expect(CLIENT_PATHS.length).toBeGreaterThan(0);
  });

  it.each(CLIENT_PATHS.map((entry) => [`${entry.method} ${entry.path}`, entry] as const))(
    'resolves %s',
    (_label, entry) => {
      const concrete = concretize(entry.path);
      const direct = findRoute(entry.method, concrete);
      const rewritten = aliasTarget(entry.method, entry.path);

      if (direct && rewritten) {
        // Both exist: the alias is now redundant and should be deleted with the
        // client release that no longer needs it.
        throw new Error(
          `${entry.method} ${entry.path} is a real route now, so its /seestar alias is dead weight. ` +
            `Remove the alias from server/routes/seestarLegacy.ts.`,
        );
      }

      if (direct) return;

      expect(
        rewritten,
        `${entry.method} ${entry.path} (${entry.client} ${entry.file}:${entry.line}) resolves to no route and no alias`,
      ).not.toBeNull();

      const target = findRoute(entry.method, rewritten as string);
      expect(
        target,
        `the alias for ${entry.method} ${entry.path} rewrites to ${rewritten}, which is not a route. ` +
          `It was renamed or deleted under /telescope; fix the alias or the fixture.`,
      ).toBeDefined();
    },
  );

  it('declares an alias only for a path that is still missing from the router', () => {
    for (const alias of LEGACY_SEESTAR_ALIASES) {
      // Every alias is a rewrite of a concrete client path, so it is covered by
      // the rows above. This test catches an alias added for a route that exists.
      const stillMissing = CLIENT_PATHS.some(
        (entry) => entry.method === alias.method && aliasTarget(entry.method, entry.path) !== null,
      );
      expect(stillMissing, `alias ${alias.method} ${alias.pattern} has no client path row`).toBe(true);
    }
  });
});

describe('rewriteLegacySeestarPath', () => {
  it('rewrites a thumbnail path', () => {
    expect(rewriteLegacySeestarPath('GET', '/seestar/objects/m42/thumbnail')).toBe(
      '/telescope/objects/m42/thumbnail',
    );
  });

  it('rewrites a sub-frame path', () => {
    expect(rewriteLegacySeestarPath('GET', '/seestar/objects/m42/subs')).toBe('/telescope/objects/m42/subs');
  });

  it('preserves the query string on a file delete', () => {
    expect(rewriteLegacySeestarPath('DELETE', '/seestar/files?path=%2Flibrary%2Fm42.fit')).toBe(
      '/telescope/files?path=%2Flibrary%2Fm42.fit',
    );
  });

  it('leaves the connection-key router alone', () => {
    expect(rewriteLegacySeestarPath('GET', '/seestar/connection-key')).toBeNull();
  });

  it('leaves a method it does not alias alone', () => {
    expect(rewriteLegacySeestarPath('POST', '/seestar/files')).toBeNull();
  });

  it('does not match a nested path under the prefix', () => {
    expect(rewriteLegacySeestarPath('GET', '/seestar/objects/m42/subs/extra')).toBeNull();
  });

  it('returns null outside the prefix', () => {
    expect(rewriteLegacySeestarPath('GET', '/telescope/objects/m42/subs')).toBeNull();
  });
});

describe('alias wiring on the /api/v1 stack', () => {
  // The rewrite has to happen on a layer with no mount path: Express restores the
  // trimmed prefix when a mounted layer calls next(), which would put /seestar back
  // in front of the rewritten URL. This test is the one that would catch that
  // mistake, because the unit test above passes either way.
  it('reaches the /telescope handler with the prefix already rewritten', async () => {
    const app = express();
    const v1 = express.Router();
    const telescope = express.Router();
    let seenUrl = '';
    telescope.use((req, res) => {
      seenUrl = req.url;
      res.json({ ok: true });
    });
    v1.use(legacySeestarAlias);
    v1.use('/telescope', telescope);
    app.use(['/api/v1', '/api'], v1);

    const res = await request(app)
      .delete('/api/seestar/files?path=%2Flibrary%2Fm42.fit')
      .expect(200);

    expect(res.body).toEqual({ ok: true });
    expect(seenUrl).toBe('/files?path=%2Flibrary%2Fm42.fit');
  });

  it('steps aside for the connection-key router', async () => {
    const app = express();
    const v1 = express.Router();
    const telescope = express.Router();
    telescope.use((_req, res) => res.json({ ok: true }));
    const key = express.Router();
    key.get('/', (_req, res) => res.json({ key: true }));
    v1.use(legacySeestarAlias);
    v1.use('/telescope', telescope);
    v1.use('/seestar/connection-key', key);
    app.use('/api/v1', v1);

    const res = await request(app).get('/api/v1/seestar/connection-key').expect(200);
    expect(res.body).toEqual({ key: true });
  });
});
