import React, { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "../../context/TranslationContext";
import { useAuth } from "../../context/AuthContext";
import { useGeocodeSuggestions } from "../../hooks/useGeocodeSuggestions";
import { DISPLAY_NAME_MAX, cleanDisplayName, geocodeLang } from "../../utils/geocoding";
import { hasValidCoords } from "./coords";
import { Button } from "../ui";

/** Seconds left of a pause, at least 1. */
const secondsUntil = (until) => Math.max(1, Math.ceil((until - Date.now()) / 1000));

/**
 * Event location: free text plus address search through our geocoding proxy (G2, events.manage only;
 * only on Enter or the search button, never while typing) with the results as an ARIA 1.2 combobox: ↓/↑ move through suggestions, Enter picks, Esc closes. `id` /
 * `aria-describedby` come from <Field>, so the input has a real label.
 *
 * Typed text is the location name (cleaned: ≤ 255 characters, no control characters). Coordinates are
 * set only by picking a suggestion or on the map (GEO-P13): typing keeps the current ones, and once the name
 * differs from the one that came with them a note says so and offers to remove them (G2-fix, G23-06).
 * Clearing the field clears the location. Without events.manage, or when geocoding is off or unavailable, the field is plain text.
 */
export default function LocationPicker({ value, onChange, id, placeholder, "aria-describedby": describedBy, ...inputProps }) {
  const { t, locale } = useTranslation();
  const { hasPermission } = useAuth();
  const canGeocode = hasPermission("events.manage");
  const [query, setQuery] = useState(value?.display_name ?? "");
  // Text of the last explicit search ("" after typing), for the "nothing found" note.
  const [searchText, setSearchText] = useState("");
  const [active, setActive] = useState(-1);
  const emittedRef = useRef(value?.display_name ?? null);
  // Name that came together with the current coordinates (pick, map click, saved event).
  const coordsNameRef = useRef(hasValidCoords(value) ? value.display_name ?? null : null);
  const wrapperRef = useRef(null);
  const inputRef = useRef(null);
  const baseId = useId().replace(/:/g, "");
  const listId = `${baseId}-locations`;
  const noticeId = `${baseId}-notice`;

  const suggestions = useGeocodeSuggestions({ enabled: canGeocode, lang: geocodeLang(locale) });
  const { items, status, reason, pausedUntil, attribution, search, clear } = suggestions;
  const open = items.length > 0;

  useEffect(() => {
    // Only when the value changes from outside (e.g. a map click), not for our own emissions.
    const name = value?.display_name ?? null;
    if (name && name !== emittedRef.current) {
      emittedRef.current = name;
      coordsNameRef.current = hasValidCoords(value) ? name : null;
      setQuery(name);
      setSearchText("");
    }
  }, [value]);

  useEffect(() => {
    const handler = (e) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target)) {
        setSearchText("");
        clear();
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [clear]);

  useEffect(() => {
    setActive(-1);
  }, [items]);

  const emit = (location) => {
    emittedRef.current = location?.display_name ?? null;
    onChange(location);
  };

  const handleInput = (raw) => {
    setQuery(raw);
    setSearchText("");
    clear();
    const name = cleanDisplayName(raw);
    if (!name) {
      emit(null);
      return;
    }
    emit({ display_name: name, lat: value?.lat ?? null, lon: value?.lon ?? null });
  };

  const select = (item) => {
    setQuery(item.displayName);
    setSearchText("");
    clear();
    coordsNameRef.current = item.displayName;
    emit({ display_name: item.displayName, lat: item.lat, lon: item.lon });
  };

  const removeCoords = () => {
    coordsNameRef.current = null;
    emit({ display_name: value?.display_name ?? cleanDisplayName(query), lat: null, lon: null });
    inputRef.current?.focus(); // the button disappears: keep the focus in the field
  };

  // G23-06: the typed name no longer matches the place the coordinates were taken for.
  const renamedWithCoords =
    hasValidCoords(value) && coordsNameRef.current !== null && (value?.display_name ?? null) !== coordsNameRef.current;

  const close = () => {
    setSearchText("");
    clear();
  };

  const runSearch = () => {
    setSearchText(query);
    search(query);
  };

  // A picked or saved place needs no search: Enter then submits the form as usual.
  const settled = hasValidCoords(value) && query === coordsNameRef.current;

  const onKeyDown = (event) => {
    if (event.key === "Enter" && !(open && active >= 0)) {
      if (canGeocode && status !== "manual" && !settled && query.trim()) {
        event.preventDefault();
        runSearch();
      }
      return;
    }
    if (!open) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive((i) => (i + 1) % items.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((i) => (i <= 0 ? items.length - 1 : i - 1));
    } else if (event.key === "Enter") {
      event.preventDefault();
      select(items[active]);
    } else if (event.key === "Escape") {
      // Closes the list only; the dialog stays open.
      event.stopPropagation();
      close();
    } else if (event.key === "Tab") {
      close();
    }
  };

  let notice = "";
  if (status === "loading") notice = t("events.form.locationSearching", "Searching…");
  else if (status === "manual" && reason === "geocoding_disabled") {
    notice = t("events.form.locationManual", "Address suggestions are off. Type the location yourself.");
  } else if (status === "paused" && reason === "geocoding_unavailable") {
    notice = t("events.form.locationUnavailable", "Address suggestions are unavailable for {seconds} s. You can type the location yourself.", {
      seconds: secondsUntil(pausedUntil),
    });
  } else if (status === "paused" && reason === "rate_limited") {
    notice = t("events.form.locationRateLimited", "Too many searches. Suggestions are paused for {seconds} s; you can keep typing.", {
      seconds: secondsUntil(pausedUntil),
    });
  } else if (status === "ready" && !open && searchText.trim()) {
    notice = t("events.form.locationNoResults", "No suggestions. You can keep the typed name.");
  }

  const describedByIds = [describedBy, canGeocode ? noticeId : null].filter(Boolean).join(" ") || undefined;

  return (
    <div className="location-picker" ref={wrapperRef}>
      <div className="location-search">
        <input
          {...inputProps}
          ref={inputRef}
          id={id}
          className="input"
          type="text"
          maxLength={DISPLAY_NAME_MAX}
          {...(canGeocode
            ? {
                role: "combobox",
                "aria-expanded": open,
                "aria-controls": listId,
                "aria-autocomplete": "list",
                "aria-activedescendant": active >= 0 ? `${listId}-${active}` : undefined,
              }
            : {})}
          aria-describedby={describedByIds}
          value={query}
          onChange={(e) => handleInput(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder={placeholder ?? t("events.form.locationPlaceholder", "City or address")}
          autoComplete="off"
        />
        {canGeocode && status !== "manual" && (
          <Button variant="secondary" size="sm" type="button" onClick={runSearch} disabled={!query.trim() || status === "loading"}>
            {t("events.form.locationSearch", "Search address")}
          </Button>
        )}
      </div>
      {canGeocode && (
        <>
          <div className="location-popup" hidden={!open}>
            <ul id={listId} role="listbox" aria-label={t("events.form.locationSuggestions", "Address suggestions")} className="location-suggestions">
              {items.map((item, index) => (
                <li
                  key={`${item.lat},${item.lon},${index}`}
                  id={`${listId}-${index}`}
                  role="option"
                  aria-selected={index === active}
                  className={`location-suggestion-item${index === active ? " is-active" : ""}`}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    select(item);
                  }}
                >
                  {item.displayName}
                </li>
              ))}
            </ul>
            {open && attribution && (
              <p className="location-attribution">
                <a href={attribution.url} target="_blank" rel="noopener noreferrer">
                  {attribution.text}
                </a>
              </p>
            )}
          </div>
          <p id={noticeId} className="location-notice" role="status" aria-live="polite">
            {notice}
          </p>
        </>
      )}
      {renamedWithCoords && (
        <div className="location-coords">
          <p className="location-coords__text">
            {t("events.form.locationCoordsKept", "The map point stays where it was ({lat}, {lon}). Remove it if the new name is a different place.", {
              lat: Number(value.lat).toFixed(5),
              lon: Number(value.lon).toFixed(5),
            })}
          </p>
          <Button variant="ghost" size="sm" type="button" onClick={removeCoords}>
            {t("events.form.locationCoordsRemove", "Remove map point")}
          </Button>
        </div>
      )}
    </div>
  );
}
