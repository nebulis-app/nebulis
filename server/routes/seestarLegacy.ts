import type { NextFunction, Request, Response } from 'express';

/**
 * Deprecated `/seestar/*` aliases for three paths that shipped clients still call.
 *
 * The handlers moved under `/telescope/...` and the old paths were left answering
 * 404 with nothing to catch it: `tests/backend/openapiParity.test.ts` compares the
 * spec to the routers, never a client to the routers, so a renamed route is
 * invisible to every gate. The 2026-11-14 architecture review found the break
 * (finding B4) and `tests/backend/clientContract.test.ts` is its tripwire.
 *
 * The rewrite runs on the `/api/v1` stack before the `/telescope` mount, so the
 * request keeps the envelope, the rate limiter, the auth middleware and the
 * handler's own admin guard. It is a redirect shim, not a second contract: nothing
 * is added to the OpenAPI spec, and each entry goes away with the client release
 * that stops calling it.
 *
 * The middleware is registered without a mount path on purpose. Express restores
 * the trimmed prefix when a mounted layer calls `next()`, which would undo a
 * rewrite performed inside `v1.use('/seestar', ...)`.
 */
export interface LegacySeestarAlias {
  /** Method the shipped client uses. */
  readonly method: 'GET' | 'DELETE';
  /** Matched against the path below `/seestar`, without the query string. */
  readonly pattern: RegExp;
  /** Replacement on the `/api/v1` stack, which must be a real route. */
  readonly target: string;
  /** The call site this exists for, so the next reader can delete it. */
  readonly client: string;
}

export const LEGACY_SEESTAR_ALIASES: readonly LegacySeestarAlias[] = [
  {
    method: 'GET',
    pattern: /^\/objects\/([^/]+)\/thumbnail$/,
    target: '/telescope/objects/$1/thumbnail',
    client: 'nebulis-apple/NebulisIOS/Services/APIClient.swift:286',
  },
  {
    method: 'GET',
    pattern: /^\/objects\/([^/]+)\/subs$/,
    target: '/telescope/objects/$1/subs',
    client: 'nebulis-apple/NebulisIOS/Services/APIClient.swift:500',
  },
  {
    method: 'DELETE',
    pattern: /^\/files$/,
    target: '/telescope/files',
    client: 'nebulis-apple/NebulisIOS/Services/APIClient.swift:506, nebulis-android/.../data/remote/ApiClient.kt:300',
  },
];

/** The only prefix this shim owns. `/seestar/connection-key` has its own router. */
const LEGACY_PREFIX = '/seestar';

/**
 * Map an incoming `/seestar/...` request onto its canonical `/telescope/...` path,
 * preserving the query string. Returns null for anything not on the alias list,
 * which is every other request that reaches the middleware.
 */
export function rewriteLegacySeestarPath(method: string, url: string): string | null {
  const queryAt = url.indexOf('?');
  const pathPart = queryAt === -1 ? url : url.slice(0, queryAt);
  const search = queryAt === -1 ? '' : url.slice(queryAt);

  if (pathPart !== LEGACY_PREFIX && !pathPart.startsWith(`${LEGACY_PREFIX}/`)) return null;
  const inner = pathPart.slice(LEGACY_PREFIX.length);
  const upperMethod = method.toUpperCase();

  for (const alias of LEGACY_SEESTAR_ALIASES) {
    if (alias.method !== upperMethod) continue;
    if (!alias.pattern.test(inner)) continue;
    return inner.replace(alias.pattern, alias.target) + search;
  }
  return null;
}

/** Rewrite and continue, or step aside. Registered on the `/api/v1` router. */
export function legacySeestarAlias(req: Request, res: Response, next: NextFunction): void {
  const target = rewriteLegacySeestarPath(req.method, req.url);
  if (!target) {
    next();
    return;
  }
  // The only signal an operator or a client gets that this path is on its way out.
  // A `Sunset` date joins it with the client release that stops calling it.
  res.setHeader('Deprecation', 'true');
  req.url = target;
  next();
}
