// K30 / K31 in the event form: the draft stays, "Load their version" is the user's choice; a removed event
// keeps the typed text on screen and can't be saved.
import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import EventsScreen from "../../screens/EventsScreen";
import { __resetLiveBusForTests, invalidateLive } from "../../live/liveBus";
import { clearLiveState, rememberActor } from "../../live/liveStore";
import { clearActorNames } from "../../live/actorNames";
import api from "../../api/api";

jest.mock("../../context/AuthContext", () => ({
  useAuth: () => ({ user: { id: "u1", instanceId: "inst-1" }, hasPermission: () => true }),
}));
jest.mock("../../context/TranslationContext", () => ({
  useTranslation: () => ({ t: (_: string, fallback: string) => fallback, locale: "en" }),
}));
jest.mock("../../hooks/useDeleteWithUndo", () => ({
  useDeleteWithUndo: () => jest.fn(),
  fillTemplate: (s: string, vars: Record<string, string>) => s.replace("{name}", vars.name),
}));
jest.mock("../../api/api", () => ({
  __esModule: true,
  default: { getEvents: jest.fn(), updateEvent: jest.fn(), getShareableUsers: jest.fn() },
}));

const EVENT = { id: "5", title: "Old", description: "", startAt: "2026-12-30T10:00:00", endAt: null, ownerId: "u1", location: null };
const refresh = async (events: unknown[]) => {
  (api.getEvents as jest.Mock).mockResolvedValue(events);
  await act(async () => {
    invalidateLive(["events"]);
  });
};

async function openEditForm() {
  await render(<EventsScreen />);
  await act(async () => {});
  await fireEvent.press(screen.getByText("✏️"));
}

beforeEach(() => {
  jest.clearAllMocks();
  clearLiveState();
  clearActorNames();
  (api.getEvents as jest.Mock).mockResolvedValue([EVENT]);
  (api.getShareableUsers as jest.Mock).mockResolvedValue([{ id: "u2", firstName: "Ola", lastName: "Nowak" }]);
});
afterEach(() => __resetLiveBusForTests());

it("an untouched form follows the server without a notice", async () => {
  await openEditForm();
  await refresh([{ ...EVENT, title: "Theirs" }]);
  expect(screen.getByDisplayValue("Theirs")).toBeTruthy();
  expect(screen.queryByTestId("event-remote-changed")).toBeNull();
});

it("an edited form keeps the draft, names the author and loads their version on request", async () => {
  await openEditForm();
  await fireEvent.changeText(screen.getByDisplayValue("Old"), "Mine");
  await act(async () => rememberActor("event", "5", "u2"));
  await refresh([{ ...EVENT, title: "Theirs" }]);
  expect(screen.getByDisplayValue("Mine")).toBeTruthy();
  expect(screen.getByText(/Changed by Ola Nowak/)).toBeTruthy();
  await fireEvent.press(screen.getByRole("button", { name: "Load their version" }));
  expect(screen.getByDisplayValue("Theirs")).toBeTruthy();
  expect(screen.queryByTestId("event-remote-changed")).toBeNull();
});

it("a removed event: the text stays, saving is blocked", async () => {
  await openEditForm();
  await fireEvent.changeText(screen.getByDisplayValue("Old"), "Mine");
  await refresh([]);
  expect(screen.getByTestId("event-removed")).toBeTruthy();
  expect(screen.getByDisplayValue("Mine")).toBeTruthy();
  await fireEvent.press(screen.getByText("Save Changes"));
  expect(api.updateEvent).not.toHaveBeenCalled();
});
