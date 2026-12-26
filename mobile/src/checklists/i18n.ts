// Texts of the checklist module: server catalog first (translation-service), then the bundled PL / EN texts, then
// the English fallback. `{name}` placeholders are replaced with plain strings (C30: never markup).
import { useCallback, useMemo } from "react";
import { useTranslation } from "../context/TranslationContext";
import { CHECKLIST_STRINGS } from "./strings";

/** Mobile-only texts (same keys on web where they exist). */
const MOBILE_STRINGS: Record<"en" | "pl", Record<string, string>> = {
  en: {
    "checklists.dashboard.title": "Checklists in progress",
    "checklists.dashboard.more": "+{n} more",
    "checklists.dashboard.open": "Open run \"{name}\", {progress}",
    "checklists.undo": "Undo",
    "checklists.cancel": "Cancel",
    "checklists.save": "Save",
    "checklists.close": "Close",
    "checklists.retry": "Try again",
    "checklists.edit": "Edit",
    "checklists.edit.title": "Edit checklist",
    "checklists.edit.done": "Done",
    "checklists.item.required": "Required",
    "checklists.item.addShort": "Add item",
    "checklists.section.title": "Section name",
    "checklists.section.delete": "Delete section \"{name}\"",
    "checklists.section.items": "Items in this section are deleted too.",
    "checklists.run.untitled": "Run",
    "checklists.run.check": "Mark as done: {name}",
    "checklists.run.uncheck": "Mark as to do: {name}",
    "checklists.run.abandon.confirm": "Abandon \"{name}\"?",
    "checklists.run.abandon.body": "The run ends without being completed. It stays in history.",
    "checklists.run.trash": "Move run to trash",
    "checklists.run.history": "History",
    "checklists.run.missingCount": "{n} required items are not done",
    "checklists.run.readOnly": "This run is finished.",
    "checklists.errors.clientOutdatedMobile": "This version of the app is out of date. Update it to keep syncing. Your changes are safe on this device.",
    "checklists.errors.notSaved": "Not saved on this device. Try again.",
    "checklists.accessLost.share": "Share texts",
    "checklists.share.search": "Search people",
    "checklists.share.add": "Share with {name}",
    "checklists.share.none": "No one to share with.",
    "checklists.trash.restoreName": "Restore {name}",
    "checklists.moduleLost": "You no longer have access to checklists in this space. Their data was removed from this device.",
    "sync.logout.cancel": "Cancel",
    "sync.logout.sendAndSignOut": "Send and sign out",
    "sync.logout.signOutDiscard": "Sign out and discard",
    "checklists.edit.changedElsewhere": "Changed on another device. Your text is kept until you save.",
    "sync.status.open": "Sync status: {state}. Open details",
  },
  pl: {
    "checklists.dashboard.title": "Checklisty w toku",
    "checklists.dashboard.more": "+{n} więcej",
    "checklists.dashboard.open": "Otwórz przebieg „{name}”, {progress}",
    "checklists.undo": "Cofnij",
    "checklists.cancel": "Anuluj",
    "checklists.save": "Zapisz",
    "checklists.close": "Zamknij",
    "checklists.retry": "Spróbuj ponownie",
    "checklists.edit": "Edytuj",
    "checklists.edit.title": "Edycja listy",
    "checklists.edit.done": "Gotowe",
    "checklists.item.required": "Wymagany",
    "checklists.item.addShort": "Dodaj punkt",
    "checklists.section.title": "Nazwa sekcji",
    "checklists.section.delete": "Usuń sekcję „{name}”",
    "checklists.section.items": "Punkty tej sekcji też zostaną usunięte.",
    "checklists.run.untitled": "Przebieg",
    "checklists.run.check": "Oznacz jako zrobione: {name}",
    "checklists.run.uncheck": "Oznacz jako do zrobienia: {name}",
    "checklists.run.abandon.confirm": "Porzucić „{name}”?",
    "checklists.run.abandon.body": "Przebieg skończy się bez zakończenia. Zostanie w historii.",
    "checklists.run.trash": "Przenieś przebieg do kosza",
    "checklists.run.history": "Historia",
    "checklists.run.missingCount": "Niezrobione wymagane punkty: {n}",
    "checklists.run.readOnly": "Ten przebieg jest zakończony.",
    "checklists.errors.clientOutdatedMobile": "Ta wersja aplikacji jest nieaktualna. Zaktualizuj ją, aby dalej synchronizować. Twoje zmiany są bezpieczne na tym urządzeniu.",
    "checklists.errors.notSaved": "Nie zapisano na urządzeniu. Spróbuj ponownie.",
    "checklists.accessLost.share": "Udostępnij teksty",
    "checklists.share.search": "Szukaj osób",
    "checklists.share.add": "Udostępnij: {name}",
    "checklists.share.none": "Brak osób do udostępnienia.",
    "checklists.trash.restoreName": "Przywróć {name}",
    "checklists.moduleLost": "Nie masz już dostępu do checklist w tej przestrzeni. Ich dane usunięto z tego urządzenia.",
    "sync.logout.cancel": "Anuluj",
    "sync.logout.sendAndSignOut": "Wyślij i wyloguj",
    "sync.logout.signOutDiscard": "Wyloguj i odrzuć",
    "checklists.edit.changedElsewhere": "Zmieniono na innym urządzeniu. Twój tekst zostaje do zapisania.",
    "sync.status.open": "Synchronizacja: {state}. Otwórz szczegóły",
  },
};

export type Params = Record<string, string | number | null | undefined>;
export type Translate = (key: string, params?: Params) => string;
export type TranslatePlural = (key: string, n: number, params?: Params) => string;

const langOf = (locale: string | null | undefined): "en" | "pl" => (String(locale ?? "").toLowerCase().startsWith("pl") ? "pl" : "en");

/** CLDR categories of pl and en (no Intl dependency on Hermes). */
export function pluralCategory(locale: string, n: number): "one" | "few" | "many" | "other" {
  const lang = langOf(locale);
  if (!Number.isInteger(n)) return "other";
  if (lang === "en") return n === 1 ? "one" : "other";
  if (n === 1) return "one";
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 >= 2 && mod10 <= 4 && !(mod100 >= 12 && mod100 <= 14)) return "few";
  return "many";
}

export function interpolate(text: string, params?: Params): string {
  if (!params) return text;
  return text.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = params[name];
    return value === undefined || value === null ? match : String(value);
  });
}

/** Pure lookup (tests, non-React callers). `server` = the translation-service catalog lookup. */
export function lookup(locale: string, key: string, server?: (key: string) => string | undefined): string {
  const fromServer = server?.(key);
  if (typeof fromServer === "string") return fromServer;
  const lang = langOf(locale);
  return MOBILE_STRINGS[lang][key] ?? CHECKLIST_STRINGS[lang][key] ?? MOBILE_STRINGS.en[key] ?? CHECKLIST_STRINGS.en[key] ?? key;
}

export function makeTranslate(locale: string, server?: (key: string) => string | undefined): { tx: Translate; tp: TranslatePlural } {
  const tx: Translate = (key, params) => interpolate(lookup(locale, key, server), params);
  const tp: TranslatePlural = (key, n, params) => {
    const category = pluralCategory(locale, n);
    const direct = `${key}.${category}`;
    const text = lookup(locale, direct, server);
    const chosen = text !== direct ? text : lookup(locale, `${key}.other`, server);
    return interpolate(chosen, { n, count: n, ...params });
  };
  return { tx, tp };
}

/** Hook for checklist screens. */
export function useChecklistText(): { tx: Translate; tp: TranslatePlural; locale: string } {
  const { t, locale } = useTranslation();
  const server = useCallback(
    (key: string) => {
      // `t(key, sentinel)` returns the sentinel when neither catalog has the key.
      const value = t(key, "\u0000");
      return value === "\u0000" ? undefined : value;
    },
    [t],
  );
  return useMemo(() => ({ ...makeTranslate(locale, server), locale }), [locale, server]);
}
