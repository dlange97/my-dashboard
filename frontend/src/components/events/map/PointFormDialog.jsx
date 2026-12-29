import React, { useState } from "react";
import Dialog from "../../ui/Dialog";

/** New / edit custom point form (name required, optional description) in a modal Dialog. */
export default function PointFormDialog({ point, onSave, onClose }) {
  const [name, setName] = useState(point.name ?? "");
  const [description, setDescription] = useState(point.description ?? "");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const formId = "map-point-form";

  const submit = async (event) => {
    event.preventDefault();
    setError("");
    const trimmed = name.trim();
    if (!trimmed) {
      setError("Podaj nazwę punktu.");
      return;
    }
    try {
      setSaving(true);
      await onSave({
        name: trimmed,
        description: description.trim(),
        lat: Number(point.lat),
        lon: Number(point.lon),
      });
    } catch (saveError) {
      setError(saveError.message || "Nie udało się zapisać punktu.");
      setSaving(false);
    }
  };

  return (
    <Dialog
      open
      size="sm"
      busy={saving}
      onClose={onClose}
      title={point.id ? "Edycja punktu" : "Nowy punkt"}
      description={`Współrzędne: ${Number(point.lat).toFixed(5)}, ${Number(point.lon).toFixed(5)}`}
      className="map-point-dialog"
      footer={
        <>
          <button type="button" className="map-popup-action-btn" onClick={onClose} disabled={saving}>
            Anuluj
          </button>
          <button
            type="submit"
            form={formId}
            className="map-popup-action-btn map-popup-action-btn-edit"
            disabled={!name.trim() || saving}
          >
            {saving ? "Zapisywanie..." : "Zapisz"}
          </button>
        </>
      }
    >
      <form id={formId} className="map-point-form" onSubmit={submit} noValidate>
        {error && (
          <div className="map-point-form-error" role="alert">
            {error}
          </div>
        )}
        <label>
          Nazwa
          <input
            type="text"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Np. Punkt zbiórki"
            required
            data-autofocus
          />
        </label>
        <label>
          Opis
          <textarea
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder="Dodatkowe informacje"
          />
        </label>
      </form>
    </Dialog>
  );
}
