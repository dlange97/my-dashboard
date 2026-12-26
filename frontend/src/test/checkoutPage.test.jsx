import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import CheckoutPage from "../pages/CheckoutPage";

const apiMock = vi.hoisted(() => ({ validateCheckout: vi.fn(), checkout: vi.fn() }));
const loginMock = vi.hoisted(() => vi.fn());

vi.mock("../api/api", async (importOriginal) => ({ ...(await importOriginal()), default: apiMock }));
vi.mock("../context/AuthContext", () => ({ useAuth: () => ({ login: loginMock }) }));
vi.mock("../context/TranslationContext", () => import("./mocks/i18n"));

function renderPage() {
  return render(
    <MemoryRouter initialEntries={["/checkout/abc"]}>
      <Routes>
        <Route path="/checkout/:hash" element={<CheckoutPage />} />
        <Route path="/" element={<p>Dashboard home</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("CheckoutPage (web checkout sets cookies, no token)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    apiMock.validateCheckout.mockResolvedValue({ valid: true });
    loginMock.mockResolvedValue({});
  });

  it("signs in with the returned user and instance after creating the instance", async () => {
    const user = userEvent.setup();
    const admin = { id: "u9", email: "admin@acme.test", permissions: ["dashboard.view"] };
    apiMock.checkout.mockResolvedValue({ message: "Created", instanceId: "inst-9", subdomain: "acme", user: admin });
    renderPage();

    const inputs = await screen.findAllByRole("textbox");
    await user.type(inputs[0], "Acme");
    await user.type(inputs[1], "acme");
    await user.type(screen.getByLabelText(/e-?mail/i), "admin@acme.test");
    await user.type(screen.getByLabelText(/^password/i), "secret123");
    await user.click(screen.getByRole("button", { name: /create|set up/i }));

    await user.click(await screen.findByRole("button", { name: "Open the dashboard" }));
    expect(loginMock).toHaveBeenCalledWith({ user: admin, instanceId: "inst-9" });
    expect(await screen.findByText("Dashboard home")).toBeInTheDocument();
    expect(apiMock.checkout).toHaveBeenCalledWith("abc", expect.objectContaining({ instanceSubdomain: "acme", adminEmail: "admin@acme.test" }));
  });

  it("maps 422 violations to the subdomain field", async () => {
    const user = userEvent.setup();
    apiMock.checkout.mockRejectedValue(
      Object.assign(new Error("Validation failed"), {
        status: 422,
        violations: [{ propertyPath: "instanceSubdomain", message: "Subdomain is already taken." }],
      }),
    );
    renderPage();
    const inputs = await screen.findAllByRole("textbox");
    await user.type(inputs[0], "Acme");
    await user.type(inputs[1], "acme");
    await user.type(screen.getByLabelText(/e-?mail/i), "admin@acme.test");
    await user.type(screen.getByLabelText(/^password/i), "secret123");
    await user.click(screen.getByRole("button", { name: /create|set up/i }));

    expect(await screen.findByText("Subdomain is already taken.")).toBeInTheDocument();
    expect(screen.getByLabelText(/^subdomain/i)).toHaveAttribute("aria-invalid", "true");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("shows the invalid invite state", async () => {
    apiMock.validateCheckout.mockResolvedValue({ valid: false, reason: "Already used." });
    renderPage();
    expect(await screen.findByText("Already used.")).toBeInTheDocument();
    await waitFor(() => expect(apiMock.checkout).not.toHaveBeenCalled());
  });
});
