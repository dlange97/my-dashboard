import React, { useState } from "react";
import "../events/events.css";
import EventForm from "../events/EventForm";
import { useEvents } from "../../hooks/useEvents";
import { useTodos } from "../../hooks/useTodos";
import { useTranslation } from "../../context/TranslationContext";
import { Alert, Button, Dialog, Field, Input, useToast } from "../ui";
import { formatPrice } from "../../utils/tracking";
import { eventSeed, todoSeed } from "../../utils/trackingPlan";

/** Prefilled forms only: nothing is created before "Save" (SR-ZA01) and nothing goes through the address (SR-ZA02). */
export function PlanEvent({ item, property, onClose }) {
  const { t, locale } = useTranslation();
  const { save } = useEvents();
  const [seed] = useState(() => eventSeed(item, { property, t, price: item.price ? formatPrice(locale, item.price, item.currency) : null }));
  return (
    <EventForm
      {...seed}
      seedNotice={seed.seedLocation && t("tracking.plan.placeHint", "The place comes from the listing. Change it to the exact address.")}
      onCancel={onClose}
      onSave={async (payload) => {
        await save(null, payload);
        onClose();
      }}
    />
  );
}

export function PlanTodo({ item, property, onClose }) {
  const { t } = useTranslation();
  const toast = useToast();
  const { add } = useTodos();
  const [text, setText] = useState(() => todoSeed(item, { property, t }));
  const [dueDate, setDueDate] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    if (!text.trim()) return;
    setBusy(true);
    try {
      await add({ text: text.trim(), dueDate });
      toast.success(t("tracking.plan.todoSaved", "Task added."));
      onClose();
    } catch {
      setBusy(false); // the hook has shown why
    }
  };

  return (
    <Dialog
      open
      busy={busy}
      onClose={onClose}
      title={t("tracking.plan.todo", "Add a task")}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>{t("common.cancel", "Cancel")}</Button>
          <Button type="submit" form="tracking-todo" loading={busy} disabled={!text.trim()}>{t("common.save", "Save")}</Button>
        </>
      }
    >
      <form id="tracking-todo" className="tracking-form" onSubmit={submit} noValidate>
        <Field label={t("tracking.plan.todoText", "Task")}>
          <Input value={text} maxLength={500} onChange={(event) => setText(event.target.value)} />
        </Field>
        <Field label={t("tracking.plan.due", "Due date")} optional>
          <Input type="date" value={dueDate} onChange={(event) => setDueDate(event.target.value)} />
        </Field>
        <Alert variant="info">{t("tracking.plan.private", "Only you see it, until you share it.")}</Alert>
      </form>
    </Dialog>
  );
}
