import React, { useState } from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { ThemeProvider } from "../theme/ThemeContext";
import UiGalleryPage from "../pages/UiGalleryPage";
import {
  ConfirmDialog,
  DataList,
  Dialog,
  Field,
  Input,
  Menu,
  PageHeader,
  ToastProvider,
  useToast,
  Button,
} from "../components/ui";
import { axeComponent } from "./utils/axe";

vi.mock("../context/TranslationContext", () => import("./mocks/i18n"));

function Providers({ children }) {
  return (
    <ThemeProvider>
      <MemoryRouter>
        <ToastProvider>{children}</ToastProvider>
      </MemoryRouter>
    </ThemeProvider>
  );
}

// The first axe run in a worker is cold (5-6 s on a loaded host); a timeout there leaves axe running and fails the
// next tests with "Axe is already running". Same budget as routesA11y.
describe("a11y (axe) – base components", { timeout: 20_000 }, () => {
  it("the axe setup does report real violations", async () => {
    const { container } = render(<button type="button" />);
    expect(await axeComponent(container)).not.toHaveNoViolations();
  });

  it.each(["light", "dark"])("UI gallery has no violations in the %s theme", async (theme) => {
    document.documentElement.dataset.theme = theme;
    const { container } = render(<UiGalleryPage />, { wrapper: Providers });
    expect(await axeComponent(container)).toHaveNoViolations();
  });

  it("open Dialog with a form has no violations", async () => {
    render(
      <Dialog open onClose={() => {}} title="Edit task" footer={<Button>Save</Button>}>
        <Field label="Title" hint="Shown in the list" error="Required">
          <Input />
        </Field>
      </Dialog>,
      { wrapper: Providers },
    );
    expect(await axeComponent(document.body)).toHaveNoViolations();
  });

  it("ConfirmDialog has no violations", async () => {
    render(
      <ConfirmDialog open title="Delete note “Plan”?" message="This cannot be undone." onConfirm={() => {}} onCancel={() => {}} />,
      { wrapper: Providers },
    );
    expect(await axeComponent(document.body)).toHaveNoViolations();
  });

  it("open Menu has no violations", async () => {
    const user = userEvent.setup();
    const { container } = render(
      <Menu
        label="Actions"
        items={[
          { id: "edit", label: "Edit", onSelect: () => {} },
          { type: "separator" },
          { id: "delete", label: "Delete", danger: true, onSelect: () => {} },
        ]}
      />,
      { wrapper: Providers },
    );
    await user.click(screen.getByRole("button", { name: "Actions" }));
    expect(await axeComponent(container)).toHaveNoViolations();
  });

  it("toasts, PageHeader and DataList have no violations", async () => {
    const user = userEvent.setup();
    function Demo() {
      const toast = useToast();
      const [rows] = useState([{ id: 1, name: "Anna", email: "anna@example.com" }]);
      return (
        <>
          <PageHeader title="Users" actions={<Button onClick={() => toast.show({ message: "Saved.", action: { label: "Undo", onClick: () => {} } })}>Notify</Button>} />
          <DataList
            caption="Users"
            rows={rows}
            columns={[
              { key: "name", header: "Name", primary: true },
              { key: "email", header: "E-mail" },
            ]}
            rowActions={() => [{ id: "edit", label: "Edit", onSelect: () => {} }]}
            actionsLabel={(row) => `Actions for ${row.name}`}
            forceLayout="table"
          />
        </>
      );
    }
    render(<Demo />, { wrapper: Providers });
    await user.click(screen.getByRole("button", { name: "Notify" }));
    expect(await axeComponent(document.body)).toHaveNoViolations();
  });
});
