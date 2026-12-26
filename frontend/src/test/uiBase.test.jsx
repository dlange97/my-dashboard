import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  Avatar,
  Badge,
  Button,
  Checkbox,
  Field,
  IconButton,
  Input,
  ListSkeleton,
  Switch,
} from "../components/ui";

vi.mock("../context/TranslationContext", () => import("./mocks/i18n"));

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("Button", () => {
  it("keeps its label, is busy and disabled while loading", () => {
    render(<Button loading>Save</Button>);
    const button = screen.getByRole("button", { name: "Save" });
    expect(button).toHaveAttribute("aria-busy", "true");
    expect(button).toBeDisabled();
  });

  it("maps the deprecated muted variant to secondary and supports sizes", () => {
    render(
      <Button variant="muted" size="lg">
        Cancel
      </Button>,
    );
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveClass(
      "btn--secondary",
      "btn--lg",
    );
  });
});

describe("IconButton", () => {
  it("uses the label as the accessible name and tooltip", () => {
    render(<IconButton icon="delete" label="Delete Milk" />);
    const button = screen.getByRole("button", { name: "Delete Milk" });
    expect(button).toHaveAttribute("title", "Delete Milk");
  });

  it("warns in dev when the label is missing", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    render(<IconButton icon="delete" />);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("label"));
  });

  it("exposes the pressed state of toggle buttons", async () => {
    const user = userEvent.setup();
    function Toggle() {
      const [on, setOn] = React.useState(false);
      return <IconButton icon="lock" label="Bold" pressed={on} onClick={() => setOn(!on)} />;
    }
    render(<Toggle />);
    const button = screen.getByRole("button", { name: "Bold" });
    expect(button).toHaveAttribute("aria-pressed", "false");
    await user.click(button);
    expect(button).toHaveAttribute("aria-pressed", "true");
  });
});

describe("Field", () => {
  it("links the label, hint and error to the control", () => {
    render(
      <Field label="Password" hint="Min. 12 characters" error="Too short">
        <Input type="password" />
      </Field>,
    );
    const input = screen.getByLabelText("Password");
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveAccessibleDescription("Min. 12 characters Too short");
  });

  it("marks optional fields with text instead of an asterisk", () => {
    render(
      <Field label="First name" optional>
        <Input />
      </Field>,
    );
    expect(screen.getByLabelText("First name (optional)")).toBeInTheDocument();
  });

  it("renders a description list instead of a disabled input when read-only", () => {
    render(<Field label="Session TTL" readOnly readOnlyValue="900 s" />);
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.getByRole("term")).toHaveTextContent("Session TTL");
    expect(screen.getByRole("definition")).toHaveTextContent("900 s");
  });
});

describe("Checkbox and Switch", () => {
  it("are operable with the keyboard by their label", async () => {
    const user = userEvent.setup();
    render(
      <>
        <Checkbox label="Milk" />
        <Switch label="Notifications" />
      </>,
    );
    const checkbox = screen.getByRole("checkbox", { name: "Milk" });
    checkbox.focus();
    await user.keyboard(" ");
    expect(checkbox).toBeChecked();
    const toggle = screen.getByRole("switch", { name: "Notifications" });
    await user.click(toggle);
    expect(toggle).toBeChecked();
  });
});

describe("Badge, Avatar, Skeleton", () => {
  it("caps counters at 9+ and hides them from screen readers", () => {
    const { container } = render(<Badge count={12} />);
    expect(container.firstChild).toHaveTextContent("9+");
    expect(container.firstChild).toHaveAttribute("aria-hidden", "true");
  });

  it("renders initials", () => {
    render(<Avatar name="Anna Kowalska" label="Anna Kowalska" />);
    expect(screen.getByRole("img", { name: "Anna Kowalska" })).toHaveTextContent("AK");
  });

  it("announces loading immediately but shows the skeleton only after 200 ms", () => {
    vi.useFakeTimers();
    const { container } = render(<ListSkeleton rows={2} />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading…");
    expect(container.querySelector(".skeleton")).toBeNull();
    act(() => vi.advanceTimersByTime(200));
    expect(container.querySelectorAll(".skeleton-list__row")).toHaveLength(2);
  });
});
