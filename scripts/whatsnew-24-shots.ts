/**
 * The pictures of the "What's new in Nebulis 2.4" reel (public/whatsnew/v2-4/).
 *
 *   DATA_DIR=$(mktemp -d) PORT=3399 npx tsx server/index.ts      an empty demo server, for everything worked out from a place
 *   npm run whatsnew:shots                                       capture into .whatsnew-shots/v2-4/ for review
 *   npm run whatsnew:shots -- --only home,books                  only these
 *   npm run whatsnew:shots -- --write                            also copy the results into public/whatsnew/v2-4/
 *
 * Runs inside capture-help-screenshots.ts (--reel v2-4), so it has the same protection: places come from the demo server,
 * every other answer is cleaned, and nothing is written to the real server. Look at every picture before --write all the same.
 *
 * alerts-phone.webp and alerts-choose.webp are not made here: they are put together by hand from an iPhone simulator's own screens.
 */
import type { Page } from '@playwright/test';
import { newDesign } from '../src/lib/bookDesign';
import { SAMPLE_BOOK } from './help-sample-shots';

export interface ReelTools {
  shot: (name: string, run: (page: Page) => Promise<void>) => void;
  go: (page: Page, url: string) => Promise<void>;
  /** Hides anything personal that is left, refuses the page if it cannot, then saves the window as it is. */
  capture: (page: Page, name: string) => Promise<void>;
  /** Runs a Help picture's steps without saving it, so the page is left in that state. */
  stage: (page: Page, helpShot: string) => Promise<void>;
  /** The real, cleaned answer of a call, changed before the page sees it. */
  patch: (page: Page, pattern: RegExp, change: (data: unknown) => unknown) => Promise<void>;
}

const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
/** The reel's pictures are all this size. */
export const REEL_SIZE = { width: 1440, height: 810 };

export function addReelShots({ shot: rawShot, go, capture, stage, patch }: ReelTools) {
  /** Every picture shows the Dark theme, whatever the library's owner uses, and only telescopes that are answering. */
  const shot: ReelTools['shot'] = (name, run) => rawShot(name, async p => {
    await patch(p, /\/api\/(v1\/)?preferences\/ui(\?|$)/, d => ({ ...(d as Record<string, unknown>), 'nebulis-theme': 'dark-neutral' }));
    await p.addInitScript(() => localStorage.setItem('nebulis-theme', 'dark-neutral'));
    await patch(p, /\/api\/(v1\/)?telescopes\/status\/all(\?|$)/, d => (d as { online: boolean }[]).filter(t => t.online));
    await run(p);
    if (!(await p.evaluate(() => document.documentElement.classList.contains('dark') && !document.documentElement.classList.contains('dark-classic')))) throw new Error('the page is not in the Dark theme');
    await capture(p, name);
  });
  /** Back to the reel's size after a Help picture that used another, at the top of the page. */
  async function settle(page: Page) {
    await page.setViewportSize(REEL_SIZE);
    await page.mouse.move(2, 2);
    await page.evaluate(() => { window.scrollTo(0, 0); (document.activeElement as HTMLElement | null)?.blur(); });
    await wait(1200);
  }
  const fromHelp = (name: string, helpShot: string) => shot(name, async p => { await stage(p, helpShot); await settle(p); });
  const answer = (data: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data }) });

  shot('process', async p => {
    await go(p, '/projects');
    const id = await p.evaluate(async () => {
      const list = (await (await fetch('/api/projects')).json()).data.projects as { id: string }[];
      for (const project of list) {
        const detail = (await (await fetch(`/api/projects/${encodeURIComponent(project.id)}`)).json()).data as { pictures?: { id: string; originalName?: string; path?: string }[] };
        const found = (detail.pictures ?? []).find(pic => /^M42 .*\.fit$/i.test(pic.originalName ?? pic.path?.split('/').pop() ?? ''));
        if (found) return found.id;
      }
      return null;
    });
    if (!id) throw new Error('no stack of M42 to process');
    await go(p, `/edit/${encodeURIComponent(id)}`);
    await wait(6000);
    // The look and the method are both in the Auto process menu. The built-in way: GraXpert can take ten minutes on a large stack.
    await p.getByRole('button', { name: /options/i }).last().click();
    await p.getByRole('group', { name: 'Look' }).getByRole('button', { name: 'Vivid', exact: true }).click();
    await p.getByRole('radio', { name: 'Built in' }).first().check();
    await p.keyboard.press('Escape');
    await p.getByRole('button', { name: /^Auto process/ }).first().click();
    await wait(4000);
    await p.getByText('Processing your picture').waitFor({ state: 'hidden', timeout: 300_000 });
    await p.getByText(/is working/).first().waitFor({ state: 'hidden', timeout: 300_000 });
    await wait(5000);
    await settle(p);
  });
  shot('forecast', async p => {
    await go(p, '/forecast?tab=tonight');
    await wait(4000);
    await settle(p);
  });
  fromHelp('project', 'projects/detail');
  fromHelp('stacking', 'stacking/modal');
  /** A library drive that is filling up does not put a warning in a picture of Home. */
  const roomyDrive = (page: Page) => patch(page, /\/api\/(v1\/)?storage\/system(\?|$)/, d => {
    const roomy = (disk: object | null) => disk && { ...disk, usedPercent: 62, freeFormatted: '760 GB' };
    const system = d as { disk: object | null; libraryDisk?: object | null };
    return { ...system, disk: roomy(system.disk), libraryDisk: roomy(system.libraryDisk ?? null) };
  });
  shot('home', async p => {
    await roomyDrive(p);
    await stage(p, 'home/dashboard');
    await settle(p);
  });
  // One page in both dark themes, for the card that shows them side by side. The theme changes on the open page, so only the
  // colors differ. `theme-dark` is saved by `shot` at the end, after the page is back in Dark.
  shot('theme-dark', async p => {
    await roomyDrive(p);
    await stage(p, 'home/dashboard');
    await settle(p);
    // A saved 'dark' means the navy Dark (classic): see useTheme.ts.
    const show = async (saved: string) => {
      await p.evaluate(([theme, hydrated]) => {
        localStorage.setItem('nebulis-theme', theme);
        window.dispatchEvent(new CustomEvent(hydrated));
      }, [saved, 'nebulis:ui-settings-hydrated']);
      await wait(600);
    };
    await show('dark');
    if (!(await p.evaluate(() => document.documentElement.classList.contains('dark-classic')))) throw new Error('the page is not in the Dark (classic) theme');
    await capture(p, 'theme-classic');
    await show('dark-neutral');
  });
  fromHelp('albums', 'albums/overview');
  shot('share-picture', async p => {
    await go(p, '/object/M42');
    await p.getByRole('button', { name: /^(Processed|Telescope) image/ }).first().click();
    await p.getByRole('dialog').first().waitFor();
    await wait(2000);
    await p.getByRole('dialog').first().getByRole('button', { name: 'Share', exact: true }).click();
    await p.getByRole('dialog', { name: 'Share picture' }).waitFor();
    await wait(6000);
  });

  /** The made-up book, with objects this library has. */
  const openBook = (page: Page) => page.route('**/api/books/b1', r => r.fulfill(answer({
    ...SAMPLE_BOOK, tone: 'dark', design: newDesign('photo'), objectIds: ['M42', 'M16', 'M31', 'M27', 'M33', 'M45', 'M81', 'M101', 'NGC2281', 'NGC7635'],
  })));
  shot('book-editor', async p => {
    await openBook(p);
    await go(p, '/library/books/b1');
    await wait(3000);
    await settle(p);
  });
  shot('book-pages', async p => {
    await openBook(p);
    await go(p, '/print/book/b1');
    await wait(3000);
    await p.getByRole('button', { name: 'Facing pages' }).click();
    for (let step = 0; step < 20 && !(await p.locator('[data-face="M42"]').first().isVisible().catch(() => false)); step++) {
      await p.keyboard.press('ArrowRight');
      await wait(600);
    }
    await wait(1500);
    await settle(p);
  });
  fromHelp('dwarf-send', 'dwarf/planner-run');
  fromHelp('dwarf-stored', 'dwarf/control');
  fromHelp('retrospective', 'season/season-page');
  shot('library-gallery', async p => {
    // One picture of each object, and none of a patch of sky without a name.
    await patch(p, /\/api\/(v1\/)?library\/all-images(\?|$)/, d => {
      const page = d as { items: { objectId: string; isProcessed: boolean }[] };
      const seen = new Set<string>();
      return { ...page, items: page.items.filter(i => i.isProcessed && !i.objectId.startsWith('Sky') && !seen.has(i.objectId) && !!seen.add(i.objectId)) };
    });
    await go(p, '/library/gallery');
    await wait(2500);
    await settle(p);
  });
  shot('go-to', async p => {
    await go(p, '/library');
    await p.keyboard.press(process.platform === 'darwin' ? 'Meta+k' : 'Control+k');
    await p.getByRole('dialog').first().waitFor();
    await p.keyboard.type('orion');
    await wait(1500);
  });
}
