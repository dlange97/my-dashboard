import { FALLBACK_MESSAGES, formatMessage, resolvePlural } from "../../i18n/locale";

/** English translator used by component tests (bundled EN → fallback → key). */
export function tEn(key, fallback, params) {
  return formatMessage(FALLBACK_MESSAGES.en[key] ?? fallback ?? key, params);
}

/** English plural translator (same lookup as the real `tn`). */
export function tnEn(key, count, fallback, params) {
  return resolvePlural({ key, locale: "en", remote: null, count, fallback, params });
}

const translation = { t: tEn, tn: tnEn, locale: "en", changeLocale: () => {}, loading: false };

/** Use as: vi.mock("../context/TranslationContext", () => import("./mocks/i18n")) */
export function useTranslation() {
  return translation;
}

export function TranslationProvider({ children }) {
  return children;
}
