import React, { cloneElement, isValidElement, useId } from "react";
import { useTranslation } from "../../context/TranslationContext";
import "./Field.css";

/**
 * Form field wrapper: always-visible <label>, hint and error wired through
 * aria-describedby, aria-invalid on the control. With `readOnly` the field
 * renders a description list (label: value) instead of a disabled input —
 * readable contrast, selectable text (settings view-only mode).
 *
 *   <Field label="E-mail" error={errors.email}><Input type="email" /></Field>
 *   <Field label="TTL" readOnly readOnlyValue="900 s" />
 */
export default function Field({
  label,
  hint,
  error,
  optional = false,
  required = false,
  readOnly = false,
  readOnlyValue,
  id: idProp,
  className = "",
  children,
}) {
  const { t } = useTranslation();
  const autoId = useId();
  const id = idProp ?? `field-${autoId.replace(/:/g, "")}`;
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;

  if (readOnly) {
    return (
      <dl className={`field-ro ${className}`.trim()}>
        <dt className="field-ro__label">{label}</dt>
        <dd className="field-ro__value">
          {readOnlyValue === undefined || readOnlyValue === null || readOnlyValue === ""
            ? "—"
            : readOnlyValue}
        </dd>
      </dl>
    );
  }

  const describedBy = [hintId, errorId].filter(Boolean).join(" ") || undefined;
  const control = isValidElement(children)
    ? cloneElement(children, {
        id,
        "aria-describedby": describedBy,
        "aria-invalid": error ? true : undefined,
        required: required || children.props.required,
      })
    : children;

  return (
    <div className={`field${error ? " field--invalid" : ""} ${className}`.trim()}>
      <label className="field__label" htmlFor={id}>
        {label}
        {optional && (
          <span className="field__optional"> {t("common.optional", "(optional)")}</span>
        )}
      </label>
      {control}
      {hint && (
        <p className="field__hint" id={hintId}>
          {hint}
        </p>
      )}
      {error && (
        <p className="field__error" id={errorId}>
          <span aria-hidden="true">⚠ </span>
          {error}
        </p>
      )}
    </div>
  );
}
