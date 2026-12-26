import React from "react";
import { useTranslation } from "../../context/TranslationContext";
import { IconButton } from "../ui";
import { TILE_SIZES } from "../../hooks/useDashboardLayout";

/**
 * Keyboard alternative to drag & resize (WCAG 2.5.7): move up/down,
 * size S/M/L (radio group, hidden on phones where tiles are full width)
 * and hide.
 */
export default function TileControls({ id, title, size, isFirst, isLast, onMove, onSize, onHide }) {
  const { t } = useTranslation();
  return (
    <div className="dash-tile-controls">
      <IconButton
        icon="up"
        size="sm"
        variant="secondary"
        data-tile-control={`${id}-up`}
        disabled={isFirst}
        label={t("dashboard.tile.moveUp", "Move {tile} up", { tile: title })}
        onClick={() => onMove(-1)}
      />
      <IconButton
        icon="down"
        size="sm"
        variant="secondary"
        data-tile-control={`${id}-down`}
        disabled={isLast}
        label={t("dashboard.tile.moveDown", "Move {tile} down", { tile: title })}
        onClick={() => onMove(1)}
      />
      <fieldset className="dash-tile-controls__size">
        <legend>{t("dashboard.tile.size", "Size")}</legend>
        {TILE_SIZES.map((option) => (
          <label key={option} className="dash-tile-controls__size-option">
            <input
              type="radio"
              name={`tile-size-${id}`}
              value={option}
              checked={size === option}
              onChange={() => onSize(option)}
            />
            {option}
          </label>
        ))}
      </fieldset>
      <IconButton
        icon="eyeOff"
        size="sm"
        variant="ghost"
        label={t("dashboard.tile.hide", "Hide {tile}", { tile: title })}
        onClick={onHide}
      />
    </div>
  );
}
