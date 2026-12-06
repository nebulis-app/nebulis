/**
 * Thin wrapper over the i18next singleton (src/i18n.ts), in the same shape as
 * useTheme.ts: a lazily-initialized value, a setter, and an effect that keeps
 * a document attribute in sync. Persistence and browser-language detection
 * are handled by i18next-browser-languagedetector, not hand-rolled here —
 * unlike theme, which predates i18next and does it manually.
 */
import { useCallback, useEffect, useState } from 'react';
import i18n, { SUPPORTED_LANGUAGES, loadLanguage, normalizeLanguage, type SupportedLanguage } from '../i18n';

export function useLanguage() {
  const [language, setLanguageState] = useState<SupportedLanguage>(() => normalizeLanguage(i18n.language));

  useEffect(() => {
    const handleChange = (lng: string) => setLanguageState(normalizeLanguage(lng));
    i18n.on('languageChanged', handleChange);
    return () => { i18n.off('languageChanged', handleChange); };
  }, []);

  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);

  // loadLanguage, not i18n.changeLanguage: the other languages are fetched on
  // demand, and switching to a language whose namespaces were never loaded would
  // leave the page on English.
  const setLanguage = useCallback((code: SupportedLanguage) => {
    void loadLanguage(code);
  }, []);

  return { language, setLanguage, languages: SUPPORTED_LANGUAGES };
}
