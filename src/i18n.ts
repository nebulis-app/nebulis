/**
 * i18next setup.
 *
 * English is bundled with the app; the other five languages (German, Spanish,
 * French, Dutch, Italian) are loaded on demand, one chunk per namespace, when the user's
 * language is not English. Every language used to be bundled for every user,
 * which put 2.61 MiB (0.80 MiB gzip) of translations in the initial payload and
 * made it 2.5 times the rest of the app (the web performance audit).
 *
 * English stays bundled because it is `fallbackLng`: a missing key in any
 * language resolves through it, so it must always be present.
 *
 * Import this module once, before anything calls useTranslation() — done in
 * main.tsx. `initLanguage()` resolves the language the detector found before the
 * first render, so a German user does not see one frame of English.
 * `loadLanguage()` is what every later switch must use (the language picker and
 * the language saved on the server, applied at sign-in); calling
 * `i18n.changeLanguage()` directly skips the load and leaves the app on English
 * or on raw keys, depending on the namespace.
 */
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import LanguageDetector from 'i18next-browser-languagedetector';

import enCommon from './locales/en/common.json';
import enSettings from './locales/en/settings.json';
import enLibrary from './locales/en/library.json';
import enPlanner from './locales/en/planner.json';
import enForecast from './locales/en/forecast.json';
import enObservations from './locales/en/observations.json';
import enCatalogs from './locales/en/catalogs.json';
import enErrors from './locales/en/errors.json';
import enHelp from './locales/en/help.json';
import enOnboarding from './locales/en/onboarding.json';
import enTour from './locales/en/tour.json';
import enHome from './locales/en/home.json';
import enProjects from './locales/en/projects.json';

export const SUPPORTED_LANGUAGES = [
  { code: 'en', label: 'English' },
  { code: 'de', label: 'Deutsch' },
  { code: 'es', label: 'Español' },
  { code: 'fr', label: 'Français' },
  { code: 'nl', label: 'Nederlands' },
  { code: 'it', label: 'Italiano' },
  { code: 'pl', label: 'Polski' },
  { code: 'pt', label: 'Português (Brasil)' },
] as const;
export type SupportedLanguage = (typeof SUPPORTED_LANGUAGES)[number]['code'];

/** Matches the 'nebulis-theme' localStorage convention in useTheme.ts. */
export const LANGUAGE_STORAGE_KEY = 'nebulis-language';

/** One file per feature, so a translator can claim one (src/locales/CONTRIBUTING-TRANSLATIONS.md). */
export const NS_LIST = [
  'common', 'settings', 'library', 'planner', 'forecast', 'observations',
  'catalogs', 'errors', 'help', 'onboarding', 'tour', 'home', 'projects',
] as const;
type Namespace = (typeof NS_LIST)[number];

const ENGLISH: Record<Namespace, Record<string, unknown>> = {
  common: enCommon,
  settings: enSettings,
  library: enLibrary,
  planner: enPlanner,
  forecast: enForecast,
  observations: enObservations,
  catalogs: enCatalogs,
  errors: enErrors,
  help: enHelp,
  onboarding: enOnboarding,
  tour: enTour,
  home: enHome,
  projects: enProjects,
};

void i18n
  .use(LanguageDetector)
  .use(initReactI18next)
  .init({
    resources: { en: ENGLISH },
    fallbackLng: 'en',
    defaultNS: 'common',
    ns: NS_LIST,
    interpolation: {
      escapeValue: false, // React already escapes interpolated values.
    },
    detection: {
      order: ['localStorage', 'navigator'],
      caches: ['localStorage'],
      lookupLocalStorage: LANGUAGE_STORAGE_KEY,
    },
    returnNull: false,
  });

/**
 * Every non-English locale file in the build, one chunk each. A language the user
 * never picks is never fetched, so this is what keeps the other five out of the
 * initial payload while still knowing them at build time (no locale file missing
 * from a bundle).
 *
 * English is excluded on purpose: a dynamic import would make those files shared
 * modules of their own, emitted as separate chunks and preloaded one by one.
 * Left out of the glob they stay inside the entry, which is eleven fewer requests
 * on every first visit.
 */
const localeFiles = import.meta.glob<{ default: Record<string, unknown> }>([
  './locales/*/*.json',
  '!./locales/en/*.json',
]);

/** Loads in flight, so two clicks on the same language wait on one fetch set. */
const inFlight = new Map<string, Promise<void>>();

/** 'de-DE' and 'de' are the same shipped language; a language the app does not ship is English. */
export function normalizeLanguage(code: string | null | undefined): SupportedLanguage {
  const base = (code ?? '').split('-')[0].toLowerCase();
  const match = SUPPORTED_LANGUAGES.find(l => l.code === base);
  return match ? match.code : 'en';
}

/**
 * Loads a language's namespaces if they are not loaded yet, then switches to it.
 * Resolves false, and stays in English, when a chunk cannot be fetched: an
 * offline phone or a tab whose locale chunks the server no longer has (the
 * `vite:preloadError` handler in main.tsx reloads that tab) must not be left on
 * raw translation keys.
 */
export async function loadLanguage(language: string): Promise<boolean> {
  const code = normalizeLanguage(language);
  if (code !== 'en' && !i18n.hasResourceBundle(code, 'common')) {
    let task = inFlight.get(code);
    if (!task) {
      task = Promise.all(NS_LIST.map(async ns => {
        const load = localeFiles[`./locales/${code}/${ns}.json`];
        if (!load) return; // an older build without that namespace: English covers it
        const mod = await load();
        i18n.addResourceBundle(code, ns, mod.default, true, true);
      })).then(() => undefined);
      inFlight.set(code, task);
    }
    try {
      await task;
    } catch (err) {
      inFlight.delete(code);
      console.error(`[i18n] could not load ${code}; staying in English`, err);
      return false;
    }
  }
  await i18n.changeLanguage(code);
  // The document's language decides how a screen reader pronounces the page, and
  // index.html ships lang="en". Set it wherever the language actually changes, so
  // a German user does not get German text read as English.
  if (typeof document !== 'undefined') document.documentElement.lang = code;
  return true;
}

/**
 * Resolves the language the detector picked before the first render. English
 * (the default, and the only bundled language) returns without a network
 * request.
 */
export async function initLanguage(): Promise<void> {
  const wanted = normalizeLanguage(i18n.language);
  if (wanted === 'en') {
    if (typeof document !== 'undefined') document.documentElement.lang = 'en';
    return;
  }
  if (!(await loadLanguage(wanted))) await i18n.changeLanguage('en');
}

/**
 * Re-runs detection and loads whatever it finds. Used when the language saved on
 * the server is cleared (the previous account on a shared browser), which used to
 * be `i18n.changeLanguage()` with no argument.
 */
export async function reloadLanguageFromBrowser(): Promise<void> {
  const detector = i18n.services.languageDetector as unknown as
    { detect?: () => string | readonly string[] | undefined } | undefined;
  const found = detector?.detect?.();
  const first = Array.isArray(found) ? found[0] : found;
  if (!(await loadLanguage(first ?? 'en'))) await i18n.changeLanguage('en');
}

export default i18n;
