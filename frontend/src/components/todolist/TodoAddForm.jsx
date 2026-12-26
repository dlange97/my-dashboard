import React, { forwardRef, useState } from "react";
import { useTranslation } from "../../context/TranslationContext";
import { Button, Field, Input } from "../ui";

/**
 * Inline "add task" row. Enter adds; focus stays in the text field so a
 * series of tasks can be typed in a row.
 */
const TodoAddForm = forwardRef(function TodoAddForm({ onAdd }, inputRef) {
  const { t } = useTranslation();
  const [text, setText] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [saving, setSaving] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    const trimmed = text.trim();
    if (!trimmed) return;
    setSaving(true);
    try {
      await onAdd({ text: trimmed, dueDate: dueDate || null });
      setText("");
      setDueDate("");
    } catch {
      // the hook shows the error toast; keep the typed text
    } finally {
      setSaving(false);
      inputRef?.current?.focus();
    }
  };

  return (
    <form className="todo-add" onSubmit={submit}>
      <Field label={t("todo.input.label", "What needs doing?")} className="todo-add__text">
        <Input ref={inputRef} value={text} onChange={(e) => setText(e.target.value)} autoComplete="off" />
      </Field>
      <Field label={t("todo.due.label", "Due date")} optional className="todo-add__date">
        <Input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
      </Field>
      <Button type="submit" loading={saving} className="todo-add__submit">
        {t("todo.add.submit", "Add")}
      </Button>
    </form>
  );
});

export default TodoAddForm;
