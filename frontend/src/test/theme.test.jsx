import React from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ThemeProvider, useTheme } from "../theme/ThemeContext";

function ThemeSwitch() {
  const { preference, setPreference } = useTheme();
  return (
    <div>
      <p>current: {preference}</p>
      {["system", "light", "dark"].map((p) => (
        <button key={p} type="button" onClick={() => setPreference(p)}>
          {p}
        </button>
      ))}
    </div>
  );
}

describe("ThemeProvider", () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute("data-theme");
  });
  afterEach(() => document.documentElement.removeAttribute("data-theme"));

  it("applies the stored preference to <html data-theme>", () => {
    localStorage.setItem("dashboard_theme", "dark");
    render(
      <ThemeProvider>
        <ThemeSwitch />
      </ThemeProvider>,
    );
    expect(screen.getByText("current: dark")).toBeInTheDocument();
    expect(document.documentElement).toHaveAttribute("data-theme", "dark");
  });

  it("persists a choice and removes the attribute for the system theme", async () => {
    const user = userEvent.setup();
    render(
      <ThemeProvider>
        <ThemeSwitch />
      </ThemeProvider>,
    );
    await user.click(screen.getByRole("button", { name: "dark" }));
    expect(document.documentElement).toHaveAttribute("data-theme", "dark");
    expect(localStorage.getItem("dashboard_theme")).toBe("dark");

    await user.click(screen.getByRole("button", { name: "system" }));
    expect(document.documentElement).not.toHaveAttribute("data-theme");
    expect(localStorage.getItem("dashboard_theme")).toBe("system");
  });
});
