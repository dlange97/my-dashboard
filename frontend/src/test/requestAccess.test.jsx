import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { ApiError } from "../api/api";
import RequestAccess from "../components/auth/RequestAccess";

const hostMock = vi.hoisted(() => ({ value: "" }));
const requestAccessMock = vi.fn();

vi.mock("../context/TranslationContext", () => import("./mocks/i18n"));
vi.mock("../utils/hostSubdomain", () => ({ hostSubdomain: () => hostMock.value }));
vi.mock("../api/api", async (importOriginal) => ({
  ...(await importOriginal()),
  default: { requestAccess: (...args) => requestAccessMock(...args) },
}));

function renderPage() {
  return render(
    <MemoryRouter>
      <RequestAccess />
    </MemoryRouter>,
  );
}

describe("Request access (K9)", () => {
  beforeEach(() => {
    hostMock.value = "";
    requestAccessMock.mockReset().mockResolvedValue({ message: "ok" });
  });

  it("asks for the workspace on a host without a subdomain and sends it", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.type(screen.getByLabelText(/Workspace name \(subdomain\)/), "Ac-Me_1");
    await user.type(screen.getByLabelText("Email"), "jan@example.com");
    await user.click(screen.getByRole("button", { name: "Send request" }));
    await waitFor(() => expect(requestAccessMock).toHaveBeenCalledTimes(1));
    expect(requestAccessMock.mock.calls[0][0]).toMatchObject({ email: "jan@example.com", subdomain: "ac-me1" });
    expect(await screen.findByRole("status")).toHaveTextContent("jan@example.com");
  });

  it("hides the workspace field and omits subdomain on a tenant host", async () => {
    hostMock.value = "acme";
    const user = userEvent.setup();
    renderPage();
    expect(screen.queryByLabelText(/Workspace name/)).not.toBeInTheDocument();
    await user.type(screen.getByLabelText("Email"), "jan@example.com");
    await user.click(screen.getByRole("button", { name: "Send request" }));
    await waitFor(() => expect(requestAccessMock).toHaveBeenCalledTimes(1));
    expect(requestAccessMock.mock.calls[0][0]).not.toHaveProperty("subdomain");
  });

  it("shows a 422 for subdomain next to the field", async () => {
    requestAccessMock.mockRejectedValue(
      new ApiError({
        status: 422,
        message: "Validation failed",
        violations: [{ propertyPath: "subdomain", message: "The workspace (subdomain) is required on this host." }],
      }),
    );
    const user = userEvent.setup();
    renderPage();
    await user.type(screen.getByLabelText(/Workspace name/), "x");
    await user.type(screen.getByLabelText("Email"), "jan@example.com");
    await user.click(screen.getByRole("button", { name: "Send request" }));
    const field = screen.getByLabelText(/Workspace name/);
    await waitFor(() => expect(field).toHaveAttribute("aria-invalid", "true"));
    expect(screen.getByText("The workspace (subdomain) is required on this host.")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
