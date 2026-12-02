// @vitest-environment jsdom
import { describe, it, expect, beforeAll } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '../../src/i18n';
import { ThemeProvider } from '../../src/hooks/useTheme';
import { LibraryHeader } from '../../src/components/library/LibraryHeader';
import { summarizeLibrary } from '../../src/lib/librarySummary';
import { ObservationsHeader } from '../../src/components/observations/ObservationsHeader';
import { GalleryHeader } from '../../src/components/gallery/GalleryHeader';
import { summarizeGallery } from '../../src/components/gallery/galleryUtils';
import { CatalogsHeader } from '../../src/components/catalogs/CatalogsHeader';
import { CalibrationHeader } from '../../src/components/library/CalibrationHeader';
import { SettingsHeader } from '../../src/components/settings/SettingsHeader';
import { TelescopeCard } from '../../src/components/backup/TelescopeCard';
import { TonightPanel } from '../../src/components/objectDetail/TonightPanel';

// A page's list is `[]` until its request resolves. These headers must not turn that into
// "nothing here yet": the audit found a full library telling the user it was empty for seconds.

beforeAll(async () => {
  await i18n.changeLanguage('en');
});

const wrap = (el: React.ReactElement) => renderToStaticMarkup(
  <QueryClientProvider client={new QueryClient()}><ThemeProvider><MemoryRouter>{el}</MemoryRouter></ThemeProvider></QueryClientProvider>,
);

describe('LibraryHeader', () => {
  const render = (pending: boolean, objects: Parameters<typeof summarizeLibrary>[0]) => wrap(
    <LibraryHeader summary={summarizeLibrary(objects)} isDark filteredLabel={null} pending={pending} />,
  );

  it('says nothing is imported only when the list has arrived and is empty', () => {
    const emptyHint = i18n.t('libraryHero.emptyHint', { ns: 'library' }).replace(/'/g, '&#x27;');
    expect(render(false, [])).toContain(emptyHint);
    expect(render(true, [])).not.toContain(emptyHint);
  });

  it('shows the counts once the list has arrived', () => {
    const html = render(false, [{ sessionCount: 3, isFavorite: true }, { sessionCount: 2, isFavorite: false }] as Parameters<typeof summarizeLibrary>[0]);
    expect(html).toContain(i18n.t('libraryHero.stats.objects', { ns: 'library', count: 2 }));
    expect(html).toContain(i18n.t('libraryHero.stats.observations', { ns: 'library', count: 5 }));
  });
});

describe('ObservationsHeader', () => {
  const totals = { nights: 0, objects: 0, sessions: 0, files: 0, firstDate: null, lastDate: null };
  const header = (pending: boolean) => wrap(
    <ObservationsHeader pending={pending} totals={totals} isDark filteredLabel={null} />,
  );

  it('shows the empty hint only after the data arrived', () => {
    const hint = i18n.t('hero.emptyHint', { ns: 'observations' });
    expect(header(false)).toContain(hint);
    expect(header(true)).not.toContain(hint);
  });
});

describe('GalleryHeader', () => {
  it('does not show "0 images" while images load', () => {
    const zero = i18n.t('galleryHero.images', { ns: 'library', count: 0 });
    const render = (pending: boolean, images: Parameters<typeof summarizeGallery>[0]) => wrap(
      <GalleryHeader summary={summarizeGallery(images)} isDark onLaunchSlideshow={() => {}} canLaunchSlideshow={false} pending={pending} />,
    );
    expect(render(true, [])).not.toContain(zero);
    const settled = render(false, [{ objectId: 'M31', date: '2026-09-20' }, { objectId: 'M31', date: '2026-10-01' }]);
    expect(settled).toContain(i18n.t('galleryHero.images', { ns: 'library', count: 2 }));
    expect(settled).toContain(i18n.t('galleryHero.objects', { ns: 'library', count: 1 }));
  });
});

describe('CatalogsHeader', () => {
  const render = (loaded: boolean) => wrap(
    <CatalogsHeader
      isDark
      imaged={78}
      total={1048}
      loaded={loaded}
      accent="#fbbf24"
      catalogs={[]}
      hidden={new Set<string>()}
      onToggle={() => {}}
      onShowAll={() => {}}
      closest={{ label: 'Caldwell', pct: 25 }}
    />,
  );

  it('hides the totals until every program has loaded', () => {
    const imaged = i18n.t('catalogsHero.imaged', { ns: 'catalogs' });
    expect(render(false)).not.toContain(imaged);
    expect(render(true)).toContain(imaged);
    expect(render(true)).toContain('Caldwell 25%');
  });
});

describe('CalibrationHeader', () => {
  const render = (empty: boolean) => wrap(
    <CalibrationHeader isDark empty={empty} totalFiles={20} totalBytes={1024} frameTypeCount={1} />,
  );

  it('is a plain header, not a banner', () => {
    const html = render(false);
    expect(html).toContain('<header');
    expect(html).not.toContain('hero-panel');
  });

  it('shows no figures when there is nothing to count', () => {
    const frames = i18n.t('calibrations.stats.frames', { ns: 'library' });
    expect(render(false)).toContain(frames);
    expect(render(true)).not.toContain(frames);
  });
});

describe('SettingsHeader', () => {
  const render = () => wrap(<SettingsHeader isDark isAdmin subtitle="Appearance and units." />);

  it('is a plain header, not a banner', () => {
    const html = render();
    expect(html).toContain('<header');
    expect(html).not.toContain('hero-panel');
  });

  it('describes the tab instead of showing zero figures while the counts load', () => {
    const html = render();
    expect(html).toContain('Appearance and units.');
    // No data has arrived, so the labels must not appear beside a zero.
    expect(html).not.toContain(i18n.t('hero.telescopesOnline', { ns: 'settings' }));
  });
});

describe('TelescopeCard', () => {
  const base = {
    id: 't1', name: 'Seestar', online: true, kind: 'seestar', transportKind: 'smb', lastSyncAt: null,
  } as unknown as Parameters<typeof TelescopeCard>[0]['telescope'];
  const render = (lastSyncPending: boolean) => wrap(
    <TelescopeCard
      telescope={{ ...base, lastSyncPending }}
      isDark
      importRunning={false}
      runningTelescopeId={null}
      pending={false}
      onSync={() => {}}
    />,
  );

  it('says "Never synced" only once the history is known', () => {
    const never = i18n.t('telescopeCard.neverSynced', { ns: 'library' });
    expect(render(false)).toContain(never);
    expect(render(true)).not.toContain(never);
  });
});

describe('TonightPanel', () => {
  const render = (pending: boolean) => wrap(
    <TonightPanel variant="hero" raHours={null} decDegrees={null} site={undefined} pending={pending} />,
  );

  it('does not say the object has no coordinates while its catalog entry loads', () => {
    const msg = i18n.t('objectDetail.tonightPanel.noCoords', { ns: 'library' });
    expect(render(false)).toContain(msg);
    expect(render(true)).not.toContain(msg);
  });
});
