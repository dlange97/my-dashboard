/**
 * Tests for LoginScreen
 */
import React from "react";
import { fireEvent, waitFor, act } from "@testing-library/react-native";
import { renderWithProviders } from "./helpers";
import LoginScreen from "../screens/LoginScreen";
import { ApiError } from "../api/errors";

// Mock the api module
jest.mock("../api/api", () => ({
  __esModule: true,
  default: {
    login: jest.fn(),
    logout: jest.fn().mockResolvedValue(null),
    getMyInstances: jest.fn().mockResolvedValue([]),
    requestAccess: jest.fn(),
    me: jest.fn().mockResolvedValue(null),
  },
  setOnSessionExpired: jest.fn(),
  setOnInstanceInvalid: jest.fn(),
  refreshSession: jest.fn().mockResolvedValue(false),
  refreshSessionOutcome: jest.fn().mockResolvedValue('rejected'),
}));

import api from "../api/api";
const mockLogin = api.login as jest.Mock;
const mockRequestAccess = api.requestAccess as jest.Mock;

jest.setTimeout(60000);

beforeEach(() => {
  jest.clearAllMocks();
});

describe("LoginScreen – render", () => {
  it("shows brand title and sign in subtitle", async () => {
    const { getByText } = await renderWithProviders(<LoginScreen />);
    expect(getByText("My Dashboard")).toBeTruthy();
    expect(getByText("Sign in to your account")).toBeTruthy();
  });

  it("renders Email and Password labels", async () => {
    const { getByText } = await renderWithProviders(<LoginScreen />);
    expect(getByText("Email")).toBeTruthy();
    expect(getByText("Password")).toBeTruthy();
  });

  it("shows Sign In and Request Access buttons", async () => {
    const { getByText } = await renderWithProviders(<LoginScreen />);
    expect(getByText("Sign In")).toBeTruthy();
    expect(getByText("Request Access")).toBeTruthy();
  });
});

describe("LoginScreen – login flow", () => {
  it("calls api.login with entered credentials on submit", async () => {
    mockLogin.mockResolvedValue({ token: "tok", user: { email: "a@b.com" } });
    const { getByPlaceholderText, getByText } = await renderWithProviders(
      <LoginScreen />,
    );

    fireEvent.changeText(getByPlaceholderText("you@example.com"), "a@b.com");
    fireEvent.changeText(getByPlaceholderText("••••••••"), "secret123");
    await act(async () => {
      fireEvent.press(getByText("Sign In"));
    });

    expect(mockLogin).toHaveBeenCalledWith("a@b.com", "secret123");
  });

  it("shows error message when login fails", async () => {
    mockLogin.mockRejectedValue(new Error("Bad credentials"));
    const { getByPlaceholderText, getByText, findByText } = await renderWithProviders(
      <LoginScreen />,
    );

    fireEvent.changeText(getByPlaceholderText("you@example.com"), "a@b.com");
    fireEvent.changeText(getByPlaceholderText("••••••••"), "wrong");
    await act(async () => {
      fireEvent.press(getByText("Sign In"));
    });

    await findByText("Bad credentials");
  });

  it("shows network error when server is unreachable", async () => {
    mockLogin.mockRejectedValue(
      new Error("Cannot reach server at http://10.0.2.2"),
    );
    const { getByPlaceholderText, getByText, findByText } = await renderWithProviders(
      <LoginScreen />,
    );

    fireEvent.changeText(getByPlaceholderText("you@example.com"), "a@b.com");
    fireEvent.changeText(getByPlaceholderText("••••••••"), "pass");
    await act(async () => {
      fireEvent.press(getByText("Sign In"));
    });

    await findByText(/Cannot reach server/);
  });
});

describe("LoginScreen – request access flow", () => {
  it("switches to request access view and back", async () => {
    const { getByText, queryByText } = await renderWithProviders(<LoginScreen />);
    fireEvent.press(getByText("Request Access"));
    expect(getByText("← Back to login")).toBeTruthy();
    fireEvent.press(getByText("← Back to login"));
    expect(queryByText("← Back to login")).toBeNull();
  });

  it("shows error when request access is submitted without email", async () => {
    const { getByText, findByText } = await renderWithProviders(<LoginScreen />);
    fireEvent.press(getByText("Request Access"));
    await act(async () => {
      fireEvent.press(getByText("Send Request"));
    });
    await findByText(/Enter your email/i);
  });
});

describe("LoginScreen – request access (K9)", () => {
  async function openRequestForm() {
    const utils = await renderWithProviders(<LoginScreen />);
    fireEvent.press(utils.getByText("Request Access"));
    return utils;
  }

  it("always shows the workspace (subdomain) field", async () => {
    const { getByText, getByPlaceholderText } = await openRequestForm();
    expect(getByText("Workspace name *")).toBeTruthy();
    expect(getByPlaceholderText("acme")).toBeTruthy();
  });

  it("requires the workspace name before sending", async () => {
    const { getByText, getByPlaceholderText, findByText } = await openRequestForm();
    fireEvent.changeText(getByPlaceholderText("you@example.com"), "a@b.com");
    await act(async () => {
      fireEvent.press(getByText("Send Request"));
    });
    await findByText("Enter the workspace name.");
    expect(mockRequestAccess).not.toHaveBeenCalled();
  });

  it("sends the normalised subdomain and shows a neutral message", async () => {
    mockRequestAccess.mockResolvedValue({ message: "ok" });
    const { getByText, getByPlaceholderText, findByText } = await openRequestForm();
    fireEvent.changeText(getByPlaceholderText("you@example.com"), "a@b.com");
    fireEvent.changeText(getByPlaceholderText("acme"), "  ACME ");
    await act(async () => {
      fireEvent.press(getByText("Send Request"));
    });
    expect(mockRequestAccess).toHaveBeenCalledWith(
      expect.objectContaining({ email: "a@b.com", subdomain: "acme" }),
    );
    await findByText(/If the workspace exists/);
  });

  it("maps 422 violations to the fields", async () => {
    const { ApiError } = jest.requireActual("../api/errors");
    mockRequestAccess.mockRejectedValue(
      new ApiError({
        status: 422,
        message: "Validation failed",
        violations: [
          { propertyPath: "email", message: "This value is not a valid email address." },
          { propertyPath: "subdomain", message: "This value is not valid." },
        ],
      }),
    );
    const { getByText, getByPlaceholderText, findByText } = await openRequestForm();
    fireEvent.changeText(getByPlaceholderText("you@example.com"), "a@b.com");
    fireEvent.changeText(getByPlaceholderText("acme"), "acme");
    await act(async () => {
      fireEvent.press(getByText("Send Request"));
    });
    await findByText("This value is not a valid email address.");
    await findByText("This value is not valid.");
  });

  it("shows the rate limit message for 429", async () => {
    const { ApiError } = jest.requireActual("../api/errors");
    mockRequestAccess.mockRejectedValue(
      new ApiError({ status: 429, code: "rate_limited", message: "x", retryAfter: 20 }),
    );
    const { getByText, getByPlaceholderText, findByText } = await openRequestForm();
    fireEvent.changeText(getByPlaceholderText("you@example.com"), "a@b.com");
    fireEvent.changeText(getByPlaceholderText("acme"), "acme");
    await act(async () => {
      fireEvent.press(getByText("Send Request"));
    });
    await findByText(/Try again in 20 s/);
  });
});

describe("LoginScreen – uniform failures (W6, SEC-04)", () => {
  async function submit(error: unknown) {
    mockLogin.mockRejectedValue(error);
    const utils = await renderWithProviders(<LoginScreen />);
    fireEvent.changeText(utils.getByPlaceholderText("you@example.com"), "a@b.com");
    fireEvent.changeText(utils.getByPlaceholderText("••••••••"), "wrong");
    await act(async () => {
      fireEvent.press(utils.getByText("Sign In"));
    });
    return utils;
  }

  it("shows one message for every 401, whatever the backend says", async () => {
    const { findByText, queryByText } = await submit(new ApiError({ status: 401, message: "Invalid credentials." }));
    await findByText("Incorrect email or password.");
    expect(queryByText("Invalid credentials.")).toBeNull();
  });

  it.each([400, 401, 403, 422])("shows one message for %i without the server detail", async (status) => {
    const { findByText, queryByText } = await submit(new ApiError({ status, message: "No such user: a@b.com" }));
    await findByText("Incorrect email or password.");
    expect(queryByText(/No such user/)).toBeNull();
  });

  it("shows a generic message for 5xx without the server detail", async () => {
    const { findByText, queryByText } = await submit(new ApiError({ status: 500, message: "SQLSTATE[08006] leak" }));
    await findByText("Something went wrong. Please try again.");
    expect(queryByText(/SQLSTATE/)).toBeNull();
  });

  it("shows the rate limit message for 429", async () => {
    const { findByText } = await submit(new ApiError({ status: 429, code: "rate_limited", message: "x", retryAfter: 20 }));
    await findByText(/Try again in 20 s/);
  });
});
