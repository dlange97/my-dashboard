import React, { useState } from "react";
import {
  Avatar,
  Badge,
  Button,
  CardSkeleton,
  Checkbox,
  Field,
  IconButton,
  Input,
  ListSkeleton,
  Select,
  Spinner,
  Switch,
  Textarea,
} from "../components/ui";
import { useTheme } from "../theme/ThemeContext";
import "./ui-gallery.css";

/**
 * Dev-only component gallery (route `/__ui`, mounted only when
 * import.meta.env.DEV). Shows variants and states in both themes.
 */
export default function UiGalleryPage() {
  const { preference, setPreference } = useTheme();
  const [checked, setChecked] = useState(true);
  const [on, setOn] = useState(false);
  const [pressed, setPressed] = useState(false);

  return (
    <main id="main" className="ui-gallery" tabIndex={-1}>
      <h1>UI gallery</h1>
      <fieldset className="ui-gallery__theme">
        <legend>Theme</legend>
        {["system", "light", "dark"].map((p) => (
          <label key={p}>
            <input
              type="radio"
              name="theme"
              value={p}
              checked={preference === p}
              onChange={() => setPreference(p)}
            />{" "}
            {p}
          </label>
        ))}
      </fieldset>

      <section aria-labelledby="g-buttons">
        <h2 id="g-buttons">Button</h2>
        {["sm", "md", "lg"].map((size) => (
          <div className="ui-gallery__row" key={size}>
            {["primary", "secondary", "ghost", "danger", "danger-ghost"].map((v) => (
              <Button key={v} variant={v} size={size}>
                {`${v} ${size}`}
              </Button>
            ))}
            <Button size={size} disabled>
              Disabled
            </Button>
            <Button size={size} loading>
              Saving
            </Button>
          </div>
        ))}
      </section>

      <section aria-labelledby="g-icon">
        <h2 id="g-icon">IconButton</h2>
        <div className="ui-gallery__row">
          {Object.keys(IconButton.ICONS).map((icon) => (
            <IconButton key={icon} icon={icon} label={icon} variant="ghost" />
          ))}
          <IconButton icon="delete" label="Delete (danger)" variant="danger" size="md" />
          <IconButton
            icon="lock"
            label="Toggle"
            variant="secondary"
            pressed={pressed}
            onClick={() => setPressed((p) => !p)}
          />
        </div>
      </section>

      <section aria-labelledby="g-fields">
        <h2 id="g-fields">Field</h2>
        <div className="ui-gallery__grid">
          <Field label="E-mail" hint="We never share it.">
            <Input type="email" autoComplete="email" />
          </Field>
          <Field label="Name" optional>
            <Input />
          </Field>
          <Field label="Password" error="At least 12 characters.">
            <Input type="password" autoComplete="new-password" />
          </Field>
          <Field label="Disabled">
            <Input disabled defaultValue="Read me" />
          </Field>
          <Field label="Category">
            <Select defaultValue="b">
              <option value="a">Dairy</option>
              <option value="b">Bakery</option>
            </Select>
          </Field>
          <Field label="Message">
            <Textarea />
          </Field>
          <Field label="Session TTL (read-only)" readOnly readOnlyValue="900 s" />
        </div>
        <div className="ui-gallery__row">
          <Checkbox
            label="Milk 2 l"
            checked={checked}
            onChange={(e) => setChecked(e.target.checked)}
          />
          <Checkbox label="Disabled" disabled />
          <Switch label="E-mail notifications" checked={on} onChange={(e) => setOn(e.target.checked)} />
        </div>
      </section>

      <section aria-labelledby="g-display">
        <h2 id="g-display">Badge, Avatar, Spinner, Skeleton</h2>
        <div className="ui-gallery__row">
          {["neutral", "primary", "success", "warning", "danger", "info"].map((v) => (
            <Badge key={v} variant={v}>
              {v}
            </Badge>
          ))}
          <Badge count={3} />
          <Badge count={12} />
          <Avatar name="Anna Kowalska" label="Anna Kowalska" />
          <Avatar name="Jan Kowalski" size={40} label="Jan Kowalski" />
          <Spinner label="Loading" />
        </div>
        <div className="ui-gallery__grid">
          <ListSkeleton rows={3} delay={0} />
          <CardSkeleton delay={0} />
        </div>
      </section>
    </main>
  );
}
