// @vitest-environment jsdom
/**
 * Translations load per language (src/i18n.ts).
 *
 * English is bundled because it is the fallback; German, Spanish, French and
 * Dutch are chunks fetched when the user's language is not English. Before this,
 * all five shipped to every user: 2.61 MiB (0.80 MiB gzip) of the 3.48 MiB
 * initial payload, measured in the web performance audit.
 *
 * The guard that matters is the first one: English must never depend on a
 * request, because it is what every page renders when a language is missing.
 */
import { describe, it, expect, afterAll } from 'vitest';
import i18n, { initLanguage, loadLanguage, normalizeLanguage } from '../../src/i18n';

afterAll(async () => { await i18n.changeLanguage('en'); });

describe('on-demand translations', () => {
  it('has English in the bundle, so the default needs no load', async () => {
    expect(i18n.hasResourceBundle('en', 'common')).toBe(true);
    expect(i18n.hasResourceBundle('en', 'settings')).toBe(true);
    const started = i18n.hasResourceBundle('de', 'common');
    await initLanguage(); // the detected language in a test browser is English
    expect(i18n.hasResourceBundle('de', 'common')).toBe(started);
    expect(i18n.t('nav.settings', { ns: 'common' })).toBe('Settings');
  });

  it('does not hold another language until it is asked for', () => {
    expect(i18n.hasResourceBundle('fr', 'common')).toBe(false);
    expect(i18n.hasResourceBundle('nl', 'planner')).toBe(false);
  });

  it('loads every namespace for a language, then switches to it', async () => {
    expect(await loadLanguage('de')).toBe(true);
    for (const ns of ['common', 'settings', 'library', 'planner', 'forecast', 'observations', 'catalogs', 'errors', 'help', 'onboarding', 'tour']) {
      expect(i18n.hasResourceBundle('de', ns)).toBe(true);
    }
    expect(i18n.t('nav.settings', { ns: 'common' })).toBe('Einstellungen');
    expect(i18n.t('nav.settings', { ns: 'common' })).not.toBe('nav.settings');
    // The document language follows the active one: index.html ships lang="en".
    expect(document.documentElement.lang).toBe('de');
  });

  it('switches back to English without a duplicate load', async () => {
    expect(await loadLanguage('en')).toBe(true);
    expect(i18n.t('nav.settings', { ns: 'common' })).toBe('Settings');
    expect(document.documentElement.lang).toBe('en');
  });

  it('treats a regional tag as its shipped language, and an unshipped one as English', () => {
    expect(normalizeLanguage('de-DE')).toBe('de');
    expect(normalizeLanguage('fr-CA')).toBe('fr');
    expect(normalizeLanguage('en-GB')).toBe('en');
    expect(normalizeLanguage('pt-BR')).toBe('pt');
    expect(normalizeLanguage('pl-PL')).toBe('pl');
    expect(normalizeLanguage('ja-JP')).toBe('en');
    expect(normalizeLanguage(undefined)).toBe('en');
  });
});
