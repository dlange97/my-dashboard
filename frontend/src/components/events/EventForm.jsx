import React, { useState } from "react";
import LocationPicker from "./LocationPicker";
import { useLiveDraft } from "../../live/useLiveDraft";
import { useTranslation } from "../../context/TranslationContext";
import { Button, Dialog, Field, Input, RemoteChangeNotice, Textarea } from "../ui";
import { cleanDisplayName } from "../../utils/geocoding";

function pad(n) {
  return String(n).padStart(2, "0");
}

/** Local date/time parts of a seed (slot click in the calendar). */
function seedParts(value) {
  if (!value) return { date: "", time: "" };
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return { date: "", time: "" };
  return {
    date: `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`,
    time: date.getHours() === 0 && date.getMinutes() === 0 ? "" : `${pad(date.getHours())}:${pad(date.getMinutes())}`,
  };
}

/** Local date and time of a stored instant (the API answers in UTC), for the date/time inputs. */
function localParts(value) {
  const date = value ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) return { date: "", time: "" };
  return {
    date: `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`,
    time: `${pad(date.getHours())}:${pad(date.getMinutes())}`,
  };
}

/** The inputs hold local time; the API needs the instant (a value without a zone would be read as UTC). */
function toInstant(date, time) {
  return new Date(`${date}T${time}:00`).toISOString();
}

/**
 * GEO-28: the API rejects a `display_name` over 255 characters or with control characters (422), also
 * for an old event saved before that rule; coordinates go only as finite numbers.
 */
function locationForSave(location) {
  if (!location) return null;
  const displayName = cleanDisplayName(location.display_name);
  const lat = location.lat === null || location.lat === undefined || location.lat === "" ? null : Number(location.lat);
  const lon = location.lon === null || location.lon === undefined || location.lon === "" ? null : Number(location.lon);
  const hasCoords = Number.isFinite(lat) && Number.isFinite(lon);
  if (!displayName && !hasCoords) return null;
  return { display_name: displayName, lat: hasCoords ? lat : null, lon: hasCoords ? lon : null };
}

function initialForm(initial, seedStartAt, seedLocation, seedTitle, seedDescription) {
  if (initial) {
    const start = localParts(initial.startAt);
    const end = localParts(initial.endAt);
    return {
      title: initial.title ?? "",
      description: initial.description ?? "",
      startDate: start.date,
      startTime: start.time,
      endDate: end.date,
      endTime: end.time,
      location: initial.location ?? null,
    };
  }
  const seed = seedParts(seedStartAt);
  return {
    title: seedTitle ?? "",
    description: seedDescription ?? "",
    startDate: seed.date,
    startTime: seed.time,
    endDate: "",
    endTime: "",
    location: seedLocation ?? null,
  };
}

/**
 * Create / edit an event in a Dialog. `onSave(payload)` may throw — the
 * dialog stays open (busy state ends) and the caller shows the error toast.
 * `initial` is the live event (callers resolve it with findLive): a change
 * made elsewhere replaces an untouched form in place and only shows a notice
 * once the user edited it; `removed`: the event was deleted elsewhere. `seed*` only fill a new form;
 * `seedNotice` says what to check in them.
 */
export default function EventForm({ initial, removed = false, seedLocation = null, seedTitle = "", seedDescription = "", seedNotice = null, seedStartAt = null, onSave, onCancel, onShare, canShare = false }) {
  const { t } = useTranslation();
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const live = useLiveDraft(initial, (event) => initialForm(event, seedStartAt, seedLocation, seedTitle, seedDescription), { paused: saving });
  const form = live.draft;
  const setForm = live.setDraft;
  const set = (field) => (eventOrValue) =>
    setForm((f) => ({ ...f, [field]: eventOrValue?.target ? eventOrValue.target.value : eventOrValue }));

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (removed) return;
    const nextErrors = {};
    if (!form.title.trim()) nextErrors.title = t("events.form.titleRequired", "Enter the event title.");
    if (!form.startDate) nextErrors.startDate = t("events.form.startRequired", "Choose the start date.");
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length) return;
    setSaving(true);
    try {
      await onSave({
        title: form.title.trim(),
        description: form.description.trim(),
        startAt: toInstant(form.startDate, form.startTime || "00:00"),
        endAt: form.endDate ? toInstant(form.endDate, form.endTime || "23:59") : null,
        location: locationForSave(form.location),
      });
    } catch {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open
      onClose={onCancel}
      busy={saving}
      size="md"
      title={initial ? t("events.form.editTitle", "Edit event") : t("events.form.createTitle", "New event")}
      footer={
        <>
          {initial && canShare && (
            <Button variant="ghost" onClick={() => onShare?.(initial)} className="event-form__share">
              {t("events.share", "Share")}
            </Button>
          )}
          <Button variant="secondary" onClick={onCancel} disabled={saving}>
            {t("common.cancel", "Cancel")}
          </Button>
          <Button type="submit" form="event-form" loading={saving} disabled={removed}>
            {initial ? t("common.save", "Save") : t("events.add", "Add event")}
          </Button>
        </>
      }
    >
      <form id="event-form" className="event-form" onSubmit={handleSubmit} noValidate>
        <RemoteChangeNotice stale={live.stale} removed={removed} onReload={live.reload} resourceType="event" resourceId={initial?.id} />
        <Field label={t("events.form.titleLabel", "Title")} error={errors.title} required>
          <Input value={form.title} onChange={set("title")} data-autofocus />
        </Field>
        <Field label={t("events.form.descriptionLabel", "Description")} optional>
          <Textarea value={form.description} onChange={set("description")} rows={3} />
        </Field>
        <div className="event-form__row">
          <Field label={t("events.form.startDateLabel", "Start date")} error={errors.startDate} required>
            <Input type="date" value={form.startDate} onChange={set("startDate")} />
          </Field>
          <Field label={t("events.form.startTimeLabel", "Start time")} optional>
            <Input type="time" value={form.startTime} onChange={set("startTime")} />
          </Field>
        </div>
        <div className="event-form__row">
          <Field label={t("events.form.endDateLabel", "End date")} optional>
            <Input type="date" value={form.endDate} onChange={set("endDate")} min={form.startDate || undefined} />
          </Field>
          <Field label={t("events.form.endTimeLabel", "End time")} optional>
            <Input type="time" value={form.endTime} onChange={set("endTime")} />
          </Field>
        </div>
        <Field
          label={t("events.form.locationLabel", "Location")}
          hint={seedNotice || t("events.form.locationHint", "An address or a town, no personal data.")}
          optional
        >
          <LocationPicker value={form.location} onChange={set("location")} />
        </Field>
      </form>
    </Dialog>
  );
}
