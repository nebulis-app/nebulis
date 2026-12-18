import { defineConfig, type Plugin, type ProxyOptions } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import fs from 'node:fs'
import path from 'node:path'
import { resolveUnder, safeCdnRelPath } from './server/lib/stellariumCdnPath.ts'

const API_TARGET = process.env.NEBULIS_API_PROXY ?? 'http://localhost:3002'

/**
 * `npm run dev` starts Vite and the Express server side by side, and Express takes a few seconds to
 * boot (migrations, backfills). `tsx watch` also restarts it on every server edit. Any request that
 * lands in that gap used to log a full "http proxy error" stack trace, once per request, and hand the
 * browser an empty 502, so a tab that polls (telescope status) filled the terminal.
 *
 * A refused connection just means the API is not up yet. Answer it with a 503 + Retry-After, which
 * the client already retries, and log a single line per outage instead. Every other proxy error
 * (timeouts, resets on a live server) still goes through Vite's own handler untouched.
 *
 * Vite attaches its handler after `configure` runs, so it cannot be replaced from here; the
 * `emit` wrapper below is what keeps a refused connection from reaching it.
 */
function apiProxy(): ProxyOptions {
  return {
    target: API_TARGET,
    changeOrigin: true,
    configure: proxy => {
      let announced = false;
      proxy.on('proxyRes', () => { announced = false; });

      const emit = proxy.emit.bind(proxy) as (event: string, ...args: unknown[]) => boolean;
      proxy.emit = ((event: string, ...args: unknown[]) => {
        const [err, , res] = args as [NodeJS.ErrnoException, unknown, import('http').ServerResponse | undefined];
        if (event === 'error' && err?.code === 'ECONNREFUSED' && res && 'writeHead' in res) {
          if (!announced) {
            announced = true;
            console.log(`[vite] API at ${API_TARGET} is not up yet. Requests get a 503 until it is.`);
          }
          if (!res.headersSent && !res.writableEnded) {
            res.writeHead(503, { 'Content-Type': 'application/json', 'Retry-After': '2' })
              .end(JSON.stringify({ data: null, error: { code: 'SERVER_STARTING', message: 'The server is starting. Try again in a moment.' } }));
          }
          return true;
        }
        return emit(event, ...args);
      }) as typeof proxy.emit;
    },
  };
}

/**
 * The mirrored Stellarium page keeps its CDN URLs under `/stellarium/cdn/<host>/<path>`. The mirror only has the
 * files the page requested when it was captured; zooming in asks for more (the DSO asset packs, deeper star data),
 * and Vite would answer those with its SPA HTML. Fetch the missing files from the original CDN, cache them beside the
 * mirror, and serve them from our own origin so the page's survey imagery appears.
 */
function stellariumAssets(): Plugin {
  const allowed = new Set([
    'stellarium.sfo2.cdn.digitaloceanspaces.com',
    'stellarium.sfo2.digitaloceanspaces.com',
  ]);
  const root = path.resolve(process.cwd(), 'public/stellarium');
  // What the dev server fetches on demand goes here, never into public/stellarium: that folder is exactly the file list
  // (scripts/stellarium-files.json), and stray tiles in it would fail `stellarium-files.mjs --check` and the public sync.
  // It is the same folder the production route caches in (DATA_DIR/stellarium-cdn, server/index.ts), so Settings >
  // Storage > Cleanup measures and clears it in dev too. The dev server's data folder is ./data unless DATA_DIR says otherwise.
  const fetched = path.resolve(process.env.DATA_DIR ?? path.resolve(process.cwd(), 'data'), 'stellarium-cdn');
  return {
    name: 'stellarium-assets',
    configureServer(server) {
      // The sandboxed sky frame has an opaque origin; its own assets are cross-origin even in dev.
      server.middlewares.use((req, res, next) => {
        if (!(req.url ?? '').startsWith('/stellarium')) return next();
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
        next();
      });
      server.middlewares.use((req, res, next) => {
        const original = req.originalUrl ?? req.url ?? '';
        const match = original.match(/^\/stellarium\/cdn\/([^/]+)\/(.+)$/);
        if (!match) return next();
        const host = decodeURIComponent(match[1]);
        if (!allowed.has(host)) return next();
        const tail = match[2];
        // Same guard as the production route: the tail is attacker controlled (stellariumCdnPath.ts).
        const rel = safeCdnRelPath(tail);
        const mirrored = rel ? resolveUnder(path.join(root, 'cdn', host), rel) : null;
        const file = rel ? resolveUnder(path.join(fetched, host), rel) : null;
        if (!rel || !mirrored || !file) { res.statusCode = 400; res.end(); return; }
        if (fs.existsSync(mirrored)) return next();
        if (fs.existsSync(file)) { res.setHeader('Cache-Control', 'public, max-age=3600'); res.end(fs.readFileSync(file)); return; }
        const remote = `https://${host}/${tail}`;
        void (async () => {
          try {
            const upstream = await fetch(remote);
            if (!upstream.ok) {
              res.statusCode = upstream.status;
              res.end();
              return;
            }
            const body = Buffer.from(await upstream.arrayBuffer());
            res.setHeader('Content-Type', upstream.headers.get('content-type') ?? 'application/octet-stream');
            res.setHeader('Cache-Control', 'public, max-age=3600');
            res.end(body);
            fs.mkdir(path.dirname(file), { recursive: true }, () => {});
            fs.writeFile(file, body, () => {});
          } catch {
            res.statusCode = 502;
            res.end();
          }
        })();
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), stellariumAssets()],
  build: {
    outDir: 'releases/web',
  },
  server: {
    host: true,
    proxy: {
      '/api': apiProxy(),
      // Shared album pages. Anchored: a bare '/s' would also take /settings.
      '^/s/': apiProxy(),
      // Pre-generated catalog thumbnails are served directly by Express
      // (server/index.ts) as a static route outside /api, so it also needs
      // its own proxy entry here — otherwise Vite's dev server returns its
      // own SPA fallback HTML for these paths instead of the image.
      '/sky-cache': apiProxy(),
      // PixInsight update repository (/plugins/pixinsight/), served by Express.
      '/plugins': apiProxy(),
      // The sky view's search box, answered from the catalog.
      '/stellarium/api': apiProxy(),
      // The sky map's satellites file: Express adds current orbits to the shipped one.
      '/stellarium/cdn/stellarium.sfo2.digitaloceanspaces.com/skysources/v4/tle_satellite.jsonl.gz': apiProxy(),
    },
  },
})
