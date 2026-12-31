import React, { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  ConfirmDialog,
  Dialog,
  ErrorState,
  Menu,
  QueryBoundary,
  Tabs,
  ToastProvider,
  useToast,
  DataList,
} from "../components/ui";
import { ApiError } from "../api/api";

vi.mock("../context/TranslationContext", () => import("./mocks/i18n"));

afterEach(() => vi.useRealTimers());

function DialogHarness() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open dialog
      </button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="Edit list"
        footer={<button type="button">Save list</button>}
      >
        <label>
          Name <input />
        </label>
      </Dialog>
    </>
  );
}

describe("Dialog", () => {
  it("traps Tab, closes on Esc and returns focus to the trigger", async () => {
    const user = userEvent.setup();
    render(<DialogHarness />);
    const trigger = screen.getByRole("button", { name: "Open dialog" });
    await user.click(trigger);

    const dialog = screen.getByRole("dialog", { name: "Edit list" });
    expect(screen.getByLabelText("Name")).toHaveFocus();

    screen.getByRole("button", { name: "Save list" }).focus();
    await user.tab();
    expect(screen.getByRole("button", { name: "Close" })).toHaveFocus();
    expect(dialog).toContainElement(document.activeElement);

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(trigger).toHaveFocus();
  });
});

describe("ConfirmDialog", () => {
  it("focuses Cancel first for destructive actions and names the effect", () => {
    render(
      <ConfirmDialog
        open
        title="Delete list “Groceries”?"
        confirmLabel="Delete list"
        onConfirm={() => {}}
        onCancel={() => {}}
      />,
    );
    expect(screen.getByRole("dialog", { name: "Delete list “Groceries”?" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();
    expect(screen.getByRole("button", { name: "Delete list" })).toBeInTheDocument();
  });
});

function ToastTrigger({ options }) {
  const toast = useToast();
  return (
    <button type="button" onClick={() => toast.show(options)}>
      Fire
    </button>
  );
}

describe("Toast", () => {
  it("announces errors via role=alert and offers a retry action", async () => {
    const retry = vi.fn();
    render(
      <ToastProvider>
        <ToastTrigger
          options={{ message: "Couldn't save changes.", variant: "error", action: { label: "Try again", onClick: retry } }}
        />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Fire" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't save changes.");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalled();
    expect(screen.getByRole("alert")).toBeEmptyDOMElement();
  });

  it("pauses the timer while hovered and reports the close reason", () => {
    vi.useFakeTimers();
    const onClose = vi.fn();
    render(
      <ToastProvider>
        <ToastTrigger options={{ message: "Deleted “Milk”.", action: { label: "Undo" }, onClose }} />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Fire" }));
    const toast = screen.getByText("Deleted “Milk”.").closest(".toast");

    fireEvent.mouseEnter(toast);
    act(() => vi.advanceTimersByTime(20000));
    expect(screen.getByText("Deleted “Milk”.")).toBeInTheDocument();

    fireEvent.mouseLeave(toast);
    act(() => vi.advanceTimersByTime(8000));
    expect(screen.queryByText("Deleted “Milk”.")).toBeNull();
    expect(onClose).toHaveBeenCalledWith("timeout");
  });
});

describe("QueryBoundary", () => {
  it("does not show a skeleton for requests faster than 200 ms", () => {
    vi.useFakeTimers();
    const { container, rerender } = render(
      <QueryBoundary query={{ isLoading: true }}>{() => <p>Data</p>}</QueryBoundary>,
    );
    act(() => vi.advanceTimersByTime(150));
    expect(container.querySelector(".skeleton")).toBeNull();
    rerender(<QueryBoundary query={{ isLoading: false, data: [1] }}>{() => <p>Data</p>}</QueryBoundary>);
    expect(screen.getByText("Data")).toBeInTheDocument();
  });

  it("renders an error state with retry and an empty state", async () => {
    const refetch = vi.fn();
    const { rerender } = render(
      <QueryBoundary query={{ error: new ApiError({ status: 0, message: "x" }), refetch }}>
        {() => null}
      </QueryBoundary>,
    );
    expect(screen.getByRole("heading", { name: "Can't reach the server" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(refetch).toHaveBeenCalled();

    rerender(
      <QueryBoundary query={{ data: [] }} empty={<p>Nothing here</p>}>
        {() => null}
      </QueryBoundary>,
    );
    expect(screen.getByText("Nothing here")).toBeInTheDocument();
  });

  it("shows the network error for a query paused offline before its first load, and keeps data loaded earlier", () => {
    const { rerender } = render(
      <QueryBoundary query={{ isLoading: false, error: null, fetchStatus: "paused", data: undefined }}>
        {(data) => <p>{data.items.length} users</p>}
      </QueryBoundary>,
    );
    expect(screen.getByRole("heading", { name: "Can't reach the server" })).toBeInTheDocument();

    rerender(
      <QueryBoundary query={{ isLoading: false, error: null, fetchStatus: "paused", data: { items: [1, 2] } }}>
        {(data) => <p>{data.items.length} users</p>}
      </QueryBoundary>,
    );
    expect(screen.getByText("2 users")).toBeInTheDocument();
  });
});

describe("ErrorState", () => {
  it.each([
    [403, "No access"],
    [404, "Page not found"],
    [500, "Something went wrong"],
  ])("maps status %s to human copy", (status, title) => {
    render(<ErrorState error={new ApiError({ status, message: "raw" })} />);
    expect(screen.getByRole("heading", { name: title })).toBeInTheDocument();
    expect(screen.queryByText("raw")).toBeNull();
  });
});

describe("Menu", () => {
  it("supports arrows, Home/End and Esc with focus back on the trigger", async () => {
    const user = userEvent.setup();
    const onEdit = vi.fn();
    render(
      <Menu
        label="Actions for Milk"
        items={[
          { id: "edit", label: "Edit", onSelect: onEdit },
          { id: "share", label: "Share" },
          { type: "separator" },
          { id: "delete", label: "Delete…", danger: true },
        ]}
      />,
    );
    const trigger = screen.getByRole("button", { name: "Actions for Milk" });
    await user.click(trigger);
    expect(screen.getByRole("menuitem", { name: "Edit" })).toHaveFocus();
    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("menuitem", { name: "Share" })).toHaveFocus();
    await user.keyboard("{End}");
    expect(screen.getByRole("menuitem", { name: "Delete…" })).toHaveFocus();
    await user.keyboard("{Home}");
    expect(screen.getByRole("menuitem", { name: "Edit" })).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).toBeNull();
    expect(trigger).toHaveFocus();

    await user.click(trigger);
    await user.keyboard("{Enter}");
    expect(onEdit).toHaveBeenCalled();
  });
});

describe("Tabs", () => {
  it("activates tabs with arrow keys", async () => {
    const user = userEvent.setup();
    function Harness() {
      const [value, setValue] = useState("a");
      return (
        <Tabs
          label="Sections"
          value={value}
          onChange={setValue}
          tabs={[
            { id: "a", label: "First", panel: <p>Panel A</p> },
            { id: "b", label: "Second", panel: <p>Panel B</p> },
          ]}
        />
      );
    }
    render(<Harness />);
    screen.getByRole("tab", { name: "First" }).focus();
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("tab", { name: "Second" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("Panel B")).toBeInTheDocument();
  });
});

describe("DataList", () => {
  const columns = [
    { key: "name", header: "User", primary: true },
    { key: "email", header: "E-mail" },
  ];
  const rows = [{ id: 1, name: "Jan Kowalski", email: "jan@example.com" }];

  it("renders a table on wide screens and cards on narrow ones", async () => {
    const { rerender } = render(<DataList columns={columns} rows={rows} forceLayout="table" />);
    expect(screen.getByRole("columnheader", { name: "E-mail" })).toBeInTheDocument();
    rerender(
      <DataList
        columns={columns}
        rows={rows}
        forceLayout="list"
        rowActions={() => [{ id: "edit", label: "Edit" }]}
        actionsLabel={(row) => `Actions for ${row.name}`}
      />,
    );
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getByRole("listitem")).toHaveTextContent("jan@example.com");
    expect(screen.getByRole("button", { name: "Actions for Jan Kowalski" })).toBeInTheDocument();
  });
});
