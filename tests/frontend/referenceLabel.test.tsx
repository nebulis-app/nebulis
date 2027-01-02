// @vitest-environment jsdom
// A catalog photo on an object's page says so; the user's own picture carries no label.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import i18n from '../../src/i18n';
import { ObjectHero } from '../../src/components/objectDetail/ObjectHero';
import { Highlights } from '../../src/components/season/LookBack';

vi.mock('../../src/hooks/useTheme', () => ({ useTheme: () => ({ isDark: true, isNight: false }) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeAll(async () => {
  await i18n.changeLanguage('en');
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
});
afterEach(() => { document.body.replaceChildren(); });

async function show(node: React.ReactNode) {
  const host = document.body.appendChild(document.createElement('div'));
  await act(async () => {
    createRoot(host).render(<MemoryRouter><QueryClientProvider client={new QueryClient()}>{node}</QueryClientProvider></MemoryRouter>);
  });
  return () => [...host.querySelectorAll('[data-reference-picture]')].map(l => l.textContent);
}

function hero(isReference: boolean, imageFailed = false) {
  const props = {
    displayName: 'Andromeda', eyebrow: '', imageSrc: '/m31.jpg', imageFailed, isReference, onImageError: () => {}, onEditImage: null,
    telescopes: [], metrics: [], accent: '#f59e0b', isFavorite: false, onToggleFavorite: () => {},
    processingStatus: null, onChangeProcessingStatus: null, onAddObservation: null, onCompare: null, onCombine: null,
    onStack: null, onStackingExport: null, onFraming: null, onDownloadAll: () => {}, onSyncAllSubframes: null,
    onPlan: null, onEditDetails: null, onDelete: null, onReclassify: null, objectId: 'M31',
  } as unknown as Parameters<typeof ObjectHero>[0];
  return <ObjectHero {...props} />;
}

describe('the reference picture label', () => {
  it('is on the object page only while a catalog photo is what it shows', async () => {
    expect((await show(hero(true)))()).toEqual(['Reference picture']);
    expect((await show(hero(false)))()).toEqual([]);
    expect((await show(hero(true, true)))()).toEqual([]);
  });

  it('is on the Retrospective tile with a catalog photo, not on the user\'s own', async () => {
    const tile = { objectName: 'x', url: '/a.jpg', previewUrl: '/b.jpg', favorite: false };
    const labels = await show(<Highlights tiles={[
      { ...tile, objectId: 'M31', kind: 'mostTime', exposureSec: 3600, isReference: true },
      { ...tile, objectId: 'M42', kind: 'mostNights', nights: 3, isReference: false },
    ]} />);
    expect(labels()).toEqual(['Reference picture']);
  });
});
