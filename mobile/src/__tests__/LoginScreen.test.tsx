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
    me: jest.fn().mockResolvedValue(null),
  },
  setOnSessionExpired: jest.fn(),
  setOnInstanceInvalid: jest.fn(),
  refreshSession: jest.fn().mockResolvedValue(false),
  refreshSessionOutcome: jest.fn().mockResolvedValue('rejected'),
}));

import api from "../api/api";
const mockLogin = api.login as jest.Mock;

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

  it("shows the Sign In button and no access request entry", async () => {
    const { getByText, queryByText } = await renderWithProviders(<LoginScreen />);
    expect(getByText("Sign In")).toBeTruthy();
    expect(queryByText("Request Access")).toBeNull();
  });
});

describe("LoginScreen – login flow", () => {
  it("calls api.login with entered credentials on submit", async () => {
    mockLogin.mockResolvedValue({ token: "tok", user: { email: "a@b.com" } });
    const { getByPlaceholderText, getByText } = await renderWithProviders(
      <LoginScreen />,
    );

    await fireEvent.changeText(getByPlaceholderText("you@example.com"), "a@b.com");
    await fireEvent.changeText(getByPlaceholderText("••••••••"), "secret123");
    await act(async () => {
      await fireEvent.press(getByText("Sign In"));
    });

    expect(mockLogin).toHaveBeenCalledWith("a@b.com", "secret123");
  });

  it("shows error message when login fails", async () => {
    mockLogin.mockRejectedValue(new Error("Bad credentials"));
    const { getByPlaceholderText, getByText, findByText } = await renderWithProviders(
      <LoginScreen />,
    );

    await fireEvent.changeText(getByPlaceholderText("you@example.com"), "a@b.com");
    await fireEvent.changeText(getByPlaceholderText("••••••••"), "wrong");
    await act(async () => {
      await fireEvent.press(getByText("Sign In"));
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

    await fireEvent.changeText(getByPlaceholderText("you@example.com"), "a@b.com");
    await fireEvent.changeText(getByPlaceholderText("••••••••"), "pass");
    await act(async () => {
      await fireEvent.press(getByText("Sign In"));
    });

    await findByText(/Cannot reach server/);
  });
});

describe("LoginScreen – uniform failures (W6, SEC-04)", () => {
  async function submit(error: unknown) {
    mockLogin.mockRejectedValue(error);
    const utils = await renderWithProviders(<LoginScreen />);
    await fireEvent.changeText(utils.getByPlaceholderText("you@example.com"), "a@b.com");
    await fireEvent.changeText(utils.getByPlaceholderText("••••••••"), "wrong");
    await act(async () => {
      await fireEvent.press(utils.getByText("Sign In"));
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
