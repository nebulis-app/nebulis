/**
 * Everything a visitor can reach: share pages and their pictures, mounted at
 * `/s` on the app's own port, with no API, sign-in or library behind them.
 * `shareOnlyGate` makes the public name serve nothing else.
 */
import express, { type Express, type Request, type RequestHandler, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { SHARE_CSS, SHARE_JS } from './assets.js';
import { readShare, shareDir, sweepExpiredShares, type PublishedShare } from './files.js';
import { renderGallery, renderImagePage, type PageContext } from './pages.js';
import { isShareOnlyRequest, sharingOn } from './settings.js';
import { activeSiteTimeZone } from '../siteTimeZone.js';
import { countShareView, getShareSettings } from './store.js';

const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const PICTURES = new Set(['image.jpg', 'thumb.jpg', 'card.jpg', 'full.jpg']);
const FONT = /^(inter-latin(-ext)?-(400|600)-normal|space-grotesk-latin(-ext)?-700-normal)\.woff2$/;
const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
const SWEEP_MS = 6 * 60 * 60 * 1000;

/** The page fonts are the web app's own: hashed names in a build, plain ones in a checkout. */
function fontFile(name: string): string | null {
  const here = typeof __dirname === 'string' ? __dirname : path.dirname(fileURLToPath(import.meta.url));
  const built = 'pkg' in process ? path.resolve(path.dirname(process.execPath), 'dist') : path.resolve(here, '../../../dist');
  const source = path.resolve(here, '../../../src/assets/fonts/files', name);
  if (fs.existsSync(source)) return source;
  const stem = name.slice(0, -'.woff2'.length);
  const assets = path.join(built, 'assets');
  const hashed = fs.existsSync(assets)
    ? fs.readdirSync(assets).find(file => file.startsWith(`${stem}-`) && file.endsWith('.woff2'))
    : undefined;
  return hashed ? path.join(assets, hashed) : null;
}

function gone(res: Response): void {
  res.status(404).type('text/plain').send('This link does not exist or has expired.');
}

function context(req: Request, token: string, share: PublishedShare, lang: string): PageContext {
  const { publicUrl } = getShareSettings();
  const origin = publicUrl || `http://${req.get('host') ?? 'localhost'}`;
  const base = publicUrl ? new URL(publicUrl).pathname.replace(/\/+$/, '') : '';
  return { origin, base, token, lang, expiresAt: share.expiresAt, timeZone: activeSiteTimeZone() };
}

export function createShareApp(): Express {
  const app = express();
  app.disable('x-powered-by');
  // Generous: behind a tunnel or proxy every visitor arrives from one address.
  app.use(rateLimit({ windowMs: 60_000, limit: 1200, standardHeaders: false, legacyHeaders: false, validate: false }));
  app.use((req, res, next) => {
    res.set({
      'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'self'; script-src 'self'; font-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'X-Robots-Tag': 'noindex',
      'Cache-Control': 'no-store',
    });
    if ((req.method !== 'GET' && req.method !== 'HEAD') || !sharingOn()) return gone(res);
    next();
  });

  app.get('/_app/app.css', (_req, res) => { res.set('Cache-Control', 'public, max-age=300').type('text/css').send(SHARE_CSS); });
  app.get('/_app/app.js', (_req, res) => { res.set('Cache-Control', 'public, max-age=300').type('application/javascript').send(SHARE_JS); });
  app.get('/_app/fonts/:name', (req, res) => {
    const name = String(req.params.name);
    const file = FONT.test(name) ? fontFile(name) : null;
    if (!file) return gone(res);
    res.set('Cache-Control', 'public, max-age=86400').type('font/woff2').sendFile(file, { dotfiles: 'allow', cacheControl: false });
  });

  /** The link a request names, or null after answering 404. */
  const open = async (req: Request, res: Response): Promise<{ token: string; share: PublishedShare } | null> => {
    const token = String(req.params.token);
    const share = TOKEN.test(token) ? await readShare(token) : null;
    if (!share) gone(res);
    return share ? { token, share } : null;
  };

  const picture = async (req: Request, res: Response, place: number, file: string): Promise<void> => {
    const found = await open(req, res);
    if (!found) return;
    const { token, share } = found;
    const known = Number.isInteger(place) && place >= 1 && place <= share.manifest.images.length
      && PICTURES.has(file) && (file !== 'full.jpg' || share.manifest.fullSize);
    if (!known) return gone(res);
    res.set('Cache-Control', 'private, max-age=300').type('image/jpeg')
      // The data folder may sit under a dot folder, which sendFile refuses by default.
      .sendFile(path.join(shareDir(token), String(place), file), { dotfiles: 'allow', cacheControl: false });
  };

  const page = async (req: Request, res: Response, lang: string, place: number | null): Promise<void> => {
    const found = await open(req, res);
    if (!found) return;
    const { token, share } = found;
    if (lang !== 'en' && lang !== share.manifest.lang) return gone(res);
    if (place !== null && !(Number.isInteger(place) && place >= 1 && place <= share.manifest.images.length)) return gone(res);
    const ctx = context(req, token, share, lang);
    res.type('html').send(place === null ? renderGallery(share.manifest, ctx) : renderImagePage(share.manifest, ctx, place));
  };

  // Ahead of the page routes, which would read `v` as a link's token.
  app.get('/v/:token', async (req, res) => {
    const found = await open(req, res);
    if (!found) return;
    if (found.share.manifest.countViews) countShareView(found.share.linkId);
    res.type('image/gif').send(GIF);
  });

  app.get('/:token', (req, res) => page(req, res, 'en', null));
  app.get('/:token/card.jpg', async (req, res) => {
    const share = TOKEN.test(String(req.params.token)) ? await readShare(String(req.params.token)) : null;
    await picture(req, res, (share?.manifest.cover ?? 0) + 1, 'card.jpg');
  });
  app.get('/:token/i/:place', (req, res) => page(req, res, 'en', Number(req.params.place)));
  app.get('/:token/i/:place/:file', (req, res) => picture(req, res, Number(req.params.place), String(req.params.file)));
  app.get('/:token/:lang', (req, res) => page(req, res, String(req.params.lang), null));
  app.get('/:token/:lang/i/:place', (req, res) => page(req, res, String(req.params.lang), Number(req.params.place)));

  app.use((_req, res) => gone(res));
  // Express knows an error handler by its four arguments.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  app.use((err: unknown, _req: Request, res: Response, _next: express.NextFunction) => {
    console.error('[share] request failed:', err);
    if (!res.headersSent) res.status(500).type('text/plain').send('Something went wrong.');
  });
  return app;
}

/** At the public name, only `/s/` exists. Mount before everything else. */
export const shareOnlyGate: RequestHandler = (req, res, next) => {
  if (req.url.startsWith('/s/') || !isShareOnlyRequest(req.headers)) return next();
  gone(res);
};

/** Clears expired links now and every few hours. */
export function startShareSweeper(): void {
  void sweepExpiredShares();
  setInterval(() => void sweepExpiredShares(), SWEEP_MS).unref();
}
