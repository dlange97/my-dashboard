import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import SetPasswordPage from "../pages/SetPasswordPage";
import { ApiError } from "../api/api";

const validateInviteMock = vi.fn();
const acceptInviteMock = vi.fn();

vi.mock("../context/TranslationContext", () => import("./mocks/i18n"));
vi.mock("../context/AuthContext", () => ({
  LAST_EMAIL_KEY: "dashboard_last_email",
  SESSION_NOTICE_EXPIRED: "expired",
  useAuth: () => ({}),
}));

vi.mock("../api/api", async (importOriginal) => ({
  ...(await importOriginal()),
  default: {
    validateInvite: (...args) => validateInviteMock(...args),
    acceptInvite: (...args) => acceptInviteMock(...args),
  },
}));

function renderPage() {
  return render(
    <MemoryRouter initialEntries={["/set-password/tok-1"]}>
      <Routes>
        <Route path="/set-password/:token" element={<SetPasswordPage />} />
        <Route path="/login" element={<div>Login screen</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("SetPasswordPage", () => {
  beforeEach(() => {
    validateInviteMock.mockReset();
    acceptInviteMock.mockReset();
  });

  it("shows an error when the invite token is invalid", async () => {
    validateInviteMock.mockResolvedValue({ valid: false });
    renderPage();

    expect(await screen.findByRole("heading", { name: "Invalid invitation" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go to sign in" })).toHaveAttribute("href", "/login");
    expect(acceptInviteMock).not.toHaveBeenCalled();
  });

  it("submits the new password for a valid invite", async () => {
    validateInviteMock.mockResolvedValue({ valid: true, email: "invitee@example.com" });
    acceptInviteMock.mockResolvedValue({ message: "ok" });
    renderPage();

    expect(await screen.findByText("Account: invitee@example.com")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("New password"), { target: { value: "SecurePass123" } });
    fireEvent.change(screen.getByLabelText("Repeat password"), { target: { value: "SecurePass123" } });
    fireEvent.click(screen.getByRole("button", { name: "Set password" }));

    await waitFor(() => {
      expect(acceptInviteMock).toHaveBeenCalledWith("tok-1", "SecurePass123");
    });
    expect(screen.getByRole("status")).toHaveTextContent("Password set. You can sign in now.");
  });

  it("blocks submission when passwords do not match and marks the field", async () => {
    validateInviteMock.mockResolvedValue({ valid: true, email: "x@y.pl" });
    renderPage();

    const password = await screen.findByLabelText("New password");
    fireEvent.change(password, { target: { value: "SecurePass123" } });
    const repeat = screen.getByLabelText("Repeat password");
    fireEvent.change(repeat, { target: { value: "Different123" } });
    fireEvent.click(screen.getByRole("button", { name: "Set password" }));

    await waitFor(() => expect(repeat).toHaveAttribute("aria-invalid", "true"));
    expect(repeat).toHaveAccessibleDescription("Passwords do not match.");
    expect(repeat).toHaveFocus();
    expect(acceptInviteMock).not.toHaveBeenCalled();
  });

  it("maps 422 violations to the password field", async () => {
    validateInviteMock.mockResolvedValue({ valid: true, email: "x@y.pl" });
    acceptInviteMock.mockRejectedValue(
      new ApiError({ status: 422, message: "Validation failed", violations: [{ propertyPath: "password", message: "Too weak." }] }),
    );
    renderPage();

    fireEvent.change(await screen.findByLabelText("New password"), { target: { value: "SecurePass123" } });
    fireEvent.change(screen.getByLabelText("Repeat password"), { target: { value: "SecurePass123" } });
    fireEvent.click(screen.getByRole("button", { name: "Set password" }));

    await waitFor(() => expect(screen.getByLabelText("New password")).toHaveAccessibleDescription("Too weak."));
  });
});
