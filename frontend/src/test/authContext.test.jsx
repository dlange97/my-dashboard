import React from "react";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import api from "../api/api";
import { AuthProvider, useAuth } from "../context/AuthContext";

function Probe() {
  const { isAuthenticated } = useAuth();
  return <div data-testid="auth-state">{isAuthenticated ? "yes" : "no"}</div>;
}

describe("AuthProvider", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("does not crash when dashboard_user contains invalid JSON", () => {
    localStorage.setItem("dashboard_token", "broken-token");
    localStorage.setItem("dashboard_user", "{invalid-json");

    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>,
    );

    expect(screen.getByTestId("auth-state")).toHaveTextContent("no");
    expect(localStorage.getItem("dashboard_user")).toBeNull();
    expect(localStorage.getItem("dashboard_token")).toBeNull();
  });

  it("hands out the profile of the page load once, and only for that very profile", async () => {
    localStorage.setItem("dashboard_user", JSON.stringify({ id: "u1", instanceId: "i1" }));
    localStorage.setItem("dashboard_instance_id", "i1");
    vi.spyOn(api, "me").mockResolvedValue({ user: { id: "u1", email: "a@example.com", dashboardLayout: { order: ["notes"] } } });
    const answers = [];
    // asks in its first effect, like the dashboard does
    function FirstScreen() {
      const { user, takeFreshProfile } = useAuth();
      React.useEffect(() => {
        answers.push(user.dashboardLayout, takeFreshProfile(user), takeFreshProfile(user));
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, []);
      return <p>first screen</p>;
    }
    const Gate = () => (useAuth().isReady ? <FirstScreen /> : null);
    render(
      <AuthProvider>
        <Gate />
      </AuthProvider>,
    );
    await screen.findByText("first screen");
    await waitFor(() => expect(answers).toEqual([{ order: ["notes"] }, true, false]));
    expect(api.me).toHaveBeenCalledTimes(1);
    vi.restoreAllMocks();
  });
});
