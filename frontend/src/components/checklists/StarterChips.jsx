import React from "react";
import { STARTERS, starterItems, starterTitle } from "../../checklists/starters";
import { useTranslation } from "../../context/TranslationContext";

/** Ready-made lists: a click fills the composer, nothing is saved yet. */
export default function StarterChips({ onPick }) {
  const { t } = useTranslation();
  return (
    <ul className="checklists-starters">
      {STARTERS.map((starter) => (
        <li key={starter.id}>
          <button type="button" className="checklists-chip" onClick={() => onPick({ title: starterTitle(t, starter.id), items: starterItems(t, starter) })}>
            {starterTitle(t, starter.id)}
          </button>
        </li>
      ))}
    </ul>
  );
}
