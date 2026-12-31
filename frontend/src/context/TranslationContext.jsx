import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import api from "../api/api";
import { useAuth } from "./AuthContext";
import {
  LOCALE_STORAGE_KEY,
  SUPPORTED_LOCALES,
  detectInitialLocale,
  loadFallbackMessages,
  resolveMessage,
  resolvePlural,
} from "../i18n/locale";

const TranslationContext = createContext(null);

const PUBLIC_CACHE_PREFIX = "dashboard_public_i18n:";
// In-memory copy of the public catalogs: survives provider remounts, spares localStorage reads.
const publicCache = new Map();

function readPublicCache(locale) {
  if (publicCache.has(locale)) return publicCache.get(locale);
  try {
    const parsed = JSON.parse(localStorage.getItem(PUBLIC_CACHE_PREFIX + locale) ?? "null");
    if (parsed && typeof parsed.data === "object" && parsed.data !== null) {
      publicCache.set(locale, parsed);
      return parsed;
    }
  } catch {
    // corrupt or unavailable storage: treated as no cache
  }
  return null;
}

function writePublicCache(locale, entry) {
  publicCache.set(locale, entry);
  try {
    localStorage.setItem(PUBLIC_CACHE_PREFIX + locale, JSON.stringify(entry));
  } catch {
    // storage unavailable: memory cache only
  }
}

/** Test helper: forget the in-memory public catalogs. */
export function resetPublicTranslationCache() {
  publicCache.clear();
}

export function TranslationProvider({ children }) {
  const { user } = useAuth();
  const [locale, setLocale] = useState(detectInitialLocale);
  const [translations, setTranslations] = useState({});
  const [loading, setLoading] = useState(false);
  const loadedLocale = useRef(null);
  const localeSeq = useRef(0); // the last language chosen wins
  const requestSeq = useRef(0); // a newer load (locale/login change) invalidates older responses

  // WCAG 3.1.1: the page language follows the UI language.
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  const loadTranslations = useCallback(
    async (lang) => {
      if (loadedLocale.current === lang) return;
      const seq = ++requestSeq.current;
      // Before login (no instance): public catalog (ETag/304, cached) merged
      // over the bundled PL/EN fallbacks, which still work offline or on 404.
      if (!user?.instanceId) {
        const cached = readPublicCache(lang);
        if (cached) setTranslations(cached.data);
        try {
          const result = await api.getPublicTranslations(lang, cached?.etag ?? null);
          if (result?.data) {
            writePublicCache(lang, { etag: result.etag, data: result.data });
            if (seq === requestSeq.current) setTranslations(result.data);
          }
        } catch {
          // public catalog unavailable → bundled fallbacks stay in use
        }
        return;
      }
      setLoading(true);
      try {
        const data = await api.getTranslations(lang);
        if (seq === requestSeq.current && data && typeof data === "object" && !Array.isArray(data)) {
          setTranslations(data);
          loadedLocale.current = lang;
        }
      } catch {
        // translation-service unavailable → bundled fallbacks stay in use
      } finally {
        if (seq === requestSeq.current) setLoading(false);
      }
    },
    [user?.instanceId],
  );

  useEffect(() => {
    loadedLocale.current = null; // force reload on locale change
    loadTranslations(locale);
  }, [locale, loadTranslations]);

  const changeLocale = useCallback(
    async (newLocale) => {
      const seq = ++localeSeq.current;
      if (newLocale === locale || !SUPPORTED_LOCALES.includes(newLocale)) return;
      await loadFallbackMessages(newLocale);
      if (seq !== localeSeq.current) return;
      try {
        localStorage.setItem(LOCALE_STORAGE_KEY, newLocale);
      } catch {
        // storage unavailable — keep in memory only
      }
      setTranslations({});
      setLocale(newLocale);
    },
    [locale],
  );

  /**
   * Translate a key: service value → bundled PL/EN fallback → `fallback`
   * argument → key. `params` fills `{placeholder}` tokens.
   */
  const t = useCallback(
    (key, fallback, params) =>
      resolveMessage({ key, locale, remote: translations, fallback, params }),
    [translations, locale],
  );

  /**
   * Plural form of `key` for `count` (Intl.PluralRules): `tn("sync.status.pending", 5)` →
   * "5 zmian czeka". Catalog keys `<key>.one|few|many|other`, `{n}` = formatted count.
   */
  const tn = useCallback(
    (key, count, fallback, params) =>
      resolvePlural({ key, locale, remote: translations, count, fallback, params }),
    [translations, locale],
  );

  const value = useMemo(
    () => ({ locale, changeLocale, t, tn, loading, translations }),
    [locale, changeLocale, t, tn, loading, translations],
  );

  return (
    <TranslationContext.Provider value={value}>
      {children}
    </TranslationContext.Provider>
  );
}

/**
 * Outside a provider (isolated component tests, portals rendered by tests)
 * components get the bundled English translator instead of crashing.
 */
const STANDALONE = {
  locale: "en",
  changeLocale: async () => {},
  t: (key, fallback, params) =>
    resolveMessage({ key, locale: "en", remote: null, fallback, params }),
  tn: (key, count, fallback, params) =>
    resolvePlural({ key, locale: "en", remote: null, count, fallback, params }),
  loading: false,
  translations: {},
};

export function useTranslation() {
  return useContext(TranslationContext) ?? STANDALONE;
}
