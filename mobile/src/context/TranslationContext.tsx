import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import * as SecureStore from 'expo-secure-store';
import AsyncStorage from '@react-native-async-storage/async-storage';
import api from '../api/api';
import { useAuth } from './AuthContext';

interface TranslationContextValue {
  locale: string;
  changeLocale: (newLocale: string) => Promise<void>;
  t: (key: string, fallback?: string) => string;
  loading: boolean;
  translations: Record<string, string>;
}

const TranslationContext = createContext<TranslationContextValue | null>(null);

const STORAGE_KEY = 'dashboard_lang';
const DEFAULT_LOCALE = 'en';
const PUBLIC_CACHE_PREFIX = 'dashboard_public_i18n_';

interface PublicCache {
  etag: string | null;
  data: Record<string, string>;
}

async function readPublicCache(locale: string): Promise<PublicCache | null> {
  try {
    const raw = await AsyncStorage.getItem(PUBLIC_CACHE_PREFIX + locale);
    const parsed = raw ? (JSON.parse(raw) as PublicCache) : null;
    return parsed && parsed.data && typeof parsed.data === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

export function TranslationProvider({ children }: { children: ReactNode }) {
  const { isAuthenticated } = useAuth();
  const [locale, setLocale] = useState(DEFAULT_LOCALE);
  const [translations, setTranslations] = useState<Record<string, string>>({});
  const [publicTranslations, setPublicTranslations] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const loadedLocale = useRef<string | null>(null);

  // Load stored locale on mount
  useEffect(() => {
    SecureStore.getItemAsync(STORAGE_KEY).then((stored) => {
      if (stored) setLocale(stored);
    });
  }, []);

  // Screens before login: the public catalog (auth., common., login.,
  // setPassword., checkout.), cached with its ETag so a later start costs a 304.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const cached = await readPublicCache(locale);
      if (cancelled) return;
      setPublicTranslations(cached?.data ?? {});
      try {
        const result = await api.getPublicTranslations(locale, cached?.etag ?? null);
        if (cancelled || !result || result.notModified) return;
        setPublicTranslations(result.data);
        AsyncStorage.setItem(
          PUBLIC_CACHE_PREFIX + locale,
          JSON.stringify({ etag: result.etag, data: result.data }),
        ).catch(() => {});
      } catch {
        // keep the cached or bundled text
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [locale]);

  const loadTranslations = useCallback(async (lang: string) => {
    if (loadedLocale.current === lang) return;
    setLoading(true);
    try {
      const data = await api.getTranslations(lang);
      if (data && typeof data === 'object' && !Array.isArray(data)) {
        setTranslations(data);
        loadedLocale.current = lang;
      }
    } catch {
      // silently fall back to the public catalog / keys if the service is unavailable
    } finally {
      setLoading(false);
    }
  }, []);

  // The full catalog needs a session; the public one covers the time before it.
  useEffect(() => {
    if (!isAuthenticated) return;
    loadedLocale.current = null;
    loadTranslations(locale);
  }, [locale, isAuthenticated, loadTranslations]);

  const changeLocale = useCallback(
    async (newLocale: string) => {
      if (newLocale === locale) return;
      await SecureStore.setItemAsync(STORAGE_KEY, newLocale);
      setLocale(newLocale);
    },
    [locale],
  );

  const t = useCallback(
    (key: string, fallback?: string): string => {
      if (translations[key] !== undefined) return translations[key];
      if (publicTranslations[key] !== undefined) return publicTranslations[key];
      return fallback !== undefined ? fallback : key;
    },
    [translations, publicTranslations],
  );

  return (
    <TranslationContext.Provider value={{ locale, changeLocale, t, loading, translations }}>
      {children}
    </TranslationContext.Provider>
  );
}

export function useTranslation(): TranslationContextValue {
  const ctx = useContext(TranslationContext);
  if (!ctx) throw new Error('useTranslation must be used inside <TranslationProvider>');
  return ctx;
}
