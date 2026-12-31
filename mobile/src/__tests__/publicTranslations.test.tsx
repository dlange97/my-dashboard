/** F3b: the public catalog serves login texts before sign-in and is cached with its ETag. */
import React from "react";
import { Text } from "react-native";
import { render, screen, waitFor } from "@testing-library/react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { TranslationProvider, useTranslation } from "../context/TranslationContext";

jest.mock("../context/AuthContext", () => ({
  useAuth: () => ({ isAuthenticated: false }),
}));
jest.mock("../api/api", () => ({
  __esModule: true,
  default: { getPublicTranslations: jest.fn(), getTranslations: jest.fn() },
}));

import api from "../api/api";
const mocks = api as unknown as Record<string, jest.Mock>;

function Probe() {
  const { t } = useTranslation();
  return <Text>{t("login.email", "Email")}</Text>;
}

beforeEach(async () => {
  jest.clearAllMocks();
  await AsyncStorage.clear();
});

it("uses the public catalog and stores it with the ETag, without the authenticated call", async () => {
  mocks.getPublicTranslations.mockResolvedValue({ data: { "login.email": "E-mail" }, etag: '"v1"' });
  await render(
    <TranslationProvider>
      <Probe />
    </TranslationProvider>,
  );
  await screen.findByText("E-mail");
  expect(mocks.getTranslations).not.toHaveBeenCalled();
  await waitFor(async () =>
    expect(JSON.parse((await AsyncStorage.getItem("dashboard_public_i18n_en")) ?? "null")).toEqual({
      etag: '"v1"',
      data: { "login.email": "E-mail" },
    }),
  );
});

it("sends the cached ETag and keeps cached text on 304", async () => {
  await AsyncStorage.setItem(
    "dashboard_public_i18n_en",
    JSON.stringify({ etag: '"v1"', data: { "login.email": "Cached" } }),
  );
  mocks.getPublicTranslations.mockResolvedValue({ notModified: true });
  await render(
    <TranslationProvider>
      <Probe />
    </TranslationProvider>,
  );
  await screen.findByText("Cached");
  await waitFor(() => expect(mocks.getPublicTranslations).toHaveBeenCalledWith("en", '"v1"'));
});

it("falls back to bundled text when the request fails", async () => {
  mocks.getPublicTranslations.mockResolvedValue(null);
  await render(
    <TranslationProvider>
      <Probe />
    </TranslationProvider>,
  );
  await screen.findByText("Email");
});
