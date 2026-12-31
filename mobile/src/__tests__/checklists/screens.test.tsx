// C-mobile: checklist screens with the real provider, the real encrypted store (in-memory drivers) and the
// FakeServer of sync-core. Behaviour as the user sees it: permissions view / manage, plain text, Undo, dialogs.
import React from "react";
import { Text } from "react-native";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react-native";
import { FakeServer } from "../../../../packages/sync-core/src/test/fakes";
import type { LocalRecord } from "@mydashboard/sync-core";
import { ChecklistsProvider, attentionFrom, currentOf, useChecklists } from "../../checklists/ChecklistsContext";
import { __setOfflineStoreForTests, createMobileSync, createOfflineStore, type OfflineStore } from "../../checklists/sync/offlineStore";
import { nativeRandom } from "../../checklists/sync/ports";
import { makeTranslate, pluralCategory } from "../../checklists/i18n";
import { SnackbarProvider } from "../../components/ui/Snackbar";
import ChecklistsScreen from "../../screens/checklists/ChecklistsScreen";
import ChecklistRunScreen from "../../screens/checklists/ChecklistRunScreen";
import ChecklistTemplateScreen from "../../screens/checklists/ChecklistTemplateScreen";
import InProgressTile from "../../checklists/ui/InProgressTile";
import { useLogoutGuard } from "../../checklists/ui/Dialogs";
import { MemorySecretStore, MemorySqlDriver } from "./memoryDrivers";
import * as NetInfoMock from "../__mocks__/netinfo";

const ME = "user-1";
const SCOPE = { userId: ME, instanceId: "instance-1" };
const XSS = '<img src=x onerror=alert(1)>';

let mockPermissions: string[] = ["checklists.view", "checklists.manage"];
let mockTokenUser = "user-1";
jest.mock("../../api/session", () => ({
  ...jest.requireActual("../../api/session"),
  sessionUserId: () => mockTokenUser,
}));
jest.mock("../../context/AuthContext", () => ({
  useAuth: () => ({
    token: "token",
    user: { id: "user-1", instanceId: "instance-1", permissions: mockPermissions },
    hasPermission: (p: string) => mockPermissions.includes(p),
  }),
}));
jest.mock("../../context/TranslationContext", () => ({
  useTranslation: () => ({ t: (_key: string, fallback?: string) => fallback, locale: "en" }),
}));

const mockNavigate = jest.fn();
let mockParams: Record<string, unknown> = {};
jest.mock("@react-navigation/native", () => ({
  ...jest.requireActual("@react-navigation/native"),
  useNavigation: () => ({ navigate: mockNavigate, replace: mockNavigate, goBack: jest.fn() }),
  useRoute: () => ({ params: mockParams }),
}));

const uuid = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const TPL = uuid(1);
const RUN = uuid(2);

function seed(): LocalRecord[] {
  const run = (id: string, title: string) => ({ id, entityType: "run", data: { id, templateId: TPL, title, status: "in_progress", startedAt: `2026-12-2${id.slice(-1)}T10:00:00Z`, participants: [{ userId: ME, displayName: null }] } });
  return [
    { id: TPL, entityType: "template", version: 1, data: { id: TPL, title: "Trip", ownerUserId: ME, participants: [{ userId: ME, displayName: null }], shareCount: 0 } },
    { id: uuid(10), entityType: "item", data: { id: uuid(10), templateId: TPL, text: "Passport", required: true, position: "a", sectionId: null } },
    run(RUN, "Trip run"),
    { id: uuid(20), entityType: "run_item", data: { id: uuid(20), runId: RUN, text: "Passport", required: true, position: "a", state: "unchecked" } },
    { id: uuid(21), entityType: "run_item", data: { id: uuid(21), runId: RUN, text: XSS, required: true, position: "b", state: "unchecked" } },
    { id: uuid(22), entityType: "run_item", data: { id: uuid(22), runId: RUN, text: "Charger", required: false, position: "c", state: "unchecked" } },
  ];
}

let store: OfflineStore;
let server: FakeServer;

async function setup(records: LocalRecord[] = seed()) {
  store = createOfflineStore({ driver: new MemorySqlDriver(), secrets: new MemorySecretStore(), random: nativeRandom });
  __setOfflineStoreForTests(store);
  await store.onSignedIn(ME, null);
  await store.storage.putRecords(SCOPE, records);
  server = new FakeServer();
  // keep the server from answering until a test wants it: every call fails as "offline"
  server.failures = Array.from({ length: 50 }, () => ({ ok: false as const, kind: "transient" as const }));
}

function Providers({ children }: { children: React.ReactNode }) {
  return (
    <ChecklistsProvider
      factory={(options) =>
        createMobileSync({ ...options, tokenUserId: () => ME, store, transport: server, connectivity: { subscribe: () => () => {} } })
      }
    >
      <SnackbarProvider>{children}</SnackbarProvider>
    </ChecklistsProvider>
  );
}

async function renderIn(ui: React.ReactElement) {
  const utils = await render(<Providers>{ui}</Providers>);
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  return utils;
}

let queueProbe: ReturnType<typeof useChecklists> | null = null;
function Probe() {
  queueProbe = useChecklists();
  return null;
}

beforeEach(() => {
  mockPermissions = ["checklists.view", "checklists.manage"];
  mockTokenUser = "user-1";
  mockNavigate.mockReset();
  mockParams = {};
  queueProbe = null;
  NetInfoMock.__reset();
});

afterEach(() => {
  __setOfflineStoreForTests(null);
});

describe("checklists index", () => {
  it("lists runs in progress and templates; manage shows create and trash", async () => {
    await setup();
    await renderIn(<ChecklistsScreen />);
    expect(await screen.findByText("Trip run")).toBeTruthy();
    expect(screen.getByText("Trip")).toBeTruthy();
    expect(screen.getByText("New checklist")).toBeTruthy();
    expect(screen.getByText("Trash")).toBeTruthy();
  });

  it("view only: mutating actions are hidden, not disabled", async () => {
    mockPermissions = ["checklists.view"];
    await setup();
    await renderIn(<ChecklistsScreen />);
    expect(await screen.findByText("Trip run")).toBeTruthy();
    expect(screen.queryByText("New checklist")).toBeNull();
    expect(screen.queryByText("Trash")).toBeNull();
  });

  it("CM-03: a profile that is not the token's user opens no local data", async () => {
    mockTokenUser = "user-2";
    await setup();
    await renderIn(<ChecklistsScreen />);
    expect(screen.queryByText("Trip run")).toBeNull();
    expect(screen.queryByText("Trip")).toBeNull();
  });
});

describe("run screen", () => {
  beforeEach(() => {
    mockParams = { runId: RUN };
  });

  it("renders item texts as plain text (no markup is interpreted)", async () => {
    await setup();
    await renderIn(<ChecklistRunScreen />);
    expect(await screen.findByText(XSS)).toBeTruthy();
  });

  it("ticks and skips items (checkbox semantics) and queues the change locally", async () => {
    mockPermissions = ["checklists.view"]; // ticking needs view only
    await setup();
    await renderIn(
      <>
        <Probe />
        <ChecklistRunScreen />
      </>,
    );
    const row = await screen.findByTestId(`run-item-${uuid(20)}`);
    expect(row.props.accessibilityState).toEqual(expect.objectContaining({ checked: false }));
    await fireEvent.press(row);
    await waitFor(() => expect(screen.getByTestId(`run-item-${uuid(20)}`).props.accessibilityState).toEqual(expect.objectContaining({ checked: true })));
    expect(queueProbe?.ops.map((o) => o.type)).toEqual(["run_item.set_state"]);

    const skip = screen.getByTestId(`run-skip-${uuid(21)}`);
    expect(skip.props.accessibilityLabel).toBe(`Skip: ${XSS}`);
    await fireEvent.press(skip);
    await waitFor(() => expect(screen.getByTestId(`run-skip-${uuid(21)}`).props.accessibilityState).toEqual({ selected: true }));
    // view only: no ad hoc input
    expect(screen.queryByLabelText("Add an ad hoc item")).toBeNull();
  });

  it("Finish with required items left asks first; Undo takes the unsent finish back", async () => {
    await setup();
    await renderIn(
      <>
        <Probe />
        <ChecklistRunScreen />
      </>,
    );
    await fireEvent.press(await screen.findByTestId("run-finish"));
    expect(await screen.findByText("2 required items are not done")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("missing-finish"));
    expect(await screen.findByText("Run finished.")).toBeTruthy();
    await waitFor(() => expect(queueProbe?.ops.map((o) => o.type)).toEqual(["run.complete"]));
    expect(await screen.findByText(/This run is finished/)).toBeTruthy();

    await fireEvent.press(screen.getByText("Undo"));
    await waitFor(() => expect(queueProbe?.ops).toEqual([]));
    expect(await screen.findByTestId("run-finish")).toBeTruthy();
  });
});

describe("template screen", () => {
  beforeEach(() => {
    mockParams = { templateId: TPL };
  });

  it("owner with manage: start, edit, share and trash", async () => {
    await setup();
    await renderIn(<ChecklistTemplateScreen />);
    expect(await screen.findByTestId("template-start")).toBeTruthy();
    expect(screen.getByTestId("template-edit")).toBeTruthy();
    expect(screen.getByTestId("template-share")).toBeTruthy();
    expect(screen.getByTestId("template-trash")).toBeTruthy();
  });

  it("view only: read-only notice, no mutating action", async () => {
    mockPermissions = ["checklists.view"];
    await setup();
    await renderIn(<ChecklistTemplateScreen />);
    expect(await screen.findByText(/View only/)).toBeTruthy();
    expect(screen.queryByTestId("template-start")).toBeNull();
    expect(screen.queryByTestId("template-edit")).toBeNull();
    expect(screen.queryByTestId("template-share")).toBeNull();
    expect(screen.queryByTestId("template-trash")).toBeNull();
  });

  it("offline: sharing stays visible but unavailable with \"Needs a connection\"", async () => {
    await setup();
    await renderIn(<ChecklistTemplateScreen />);
    await act(async () => {
      NetInfoMock.__setState({ isConnected: false, isInternetReachable: false });
    });
    await waitFor(() => expect(screen.getByTestId("template-share").props.accessibilityState).toEqual({ disabled: true }));
    expect(within(screen.getByTestId("template-share")).getByText("Needs a connection")).toBeTruthy();
  });

  it("start a run: the snapshot is queued and the run opens", async () => {
    await setup();
    await renderIn(<ChecklistTemplateScreen />);
    await fireEvent.press(await screen.findByTestId("template-start"));
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith("ChecklistRun", expect.objectContaining({ runId: expect.any(String) })));
  });
});

describe("dashboard tile", () => {
  it("is hidden without runs in progress", async () => {
    await setup(seed().filter((r) => r.entityType !== "run"));
    await renderIn(<InProgressTile />);
    expect(screen.queryByTestId("checklists-tile")).toBeNull();
  });

  it("shows at most 3 runs and how many more", async () => {
    const extra = [3, 4, 5, 6].map((n) => ({ id: uuid(n), entityType: "run", data: { id: uuid(n), templateId: TPL, title: `Run ${n}`, status: "in_progress", startedAt: `2026-12-1${n}T10:00:00Z` } }));
    await setup([...seed(), ...extra]);
    await renderIn(<InProgressTile />);
    expect(await screen.findByTestId("checklists-tile")).toBeTruthy();
    expect(screen.getByText("Checklists in progress")).toBeTruthy();
    expect(screen.getByText("+2 more")).toBeTruthy();
  });
});

describe("sign-out with unsent changes", () => {
  function Guard({ logout }: { logout: () => Promise<void> }) {
    const guard = useLogoutGuard(logout, ME);
    return (
      <>
        <Probe />
        <Text onPress={() => guard.request()}>Sign out</Text>
        {guard.dialog}
      </>
    );
  }

  it("signs out at once when nothing is waiting", async () => {
    await setup();
    const logout = jest.fn(async () => {});
    await renderIn(<Guard logout={logout} />);
    await fireEvent.press(screen.getByText("Sign out"));
    await waitFor(() => expect(logout).toHaveBeenCalled());
  });

  it("online: offers send and sign out; offline: only discard", async () => {
    await setup();
    const logout = jest.fn(async () => {});
    await renderIn(<Guard logout={logout} />);
    await act(async () => {
      await queueProbe?.enqueue({ type: "run_item.set_state", entityId: uuid(20), payload: { state: "checked" }, expected: { state: "unchecked" }, rootId: TPL });
    });
    await fireEvent.press(screen.getByText("Sign out"));
    expect(await screen.findByText("You have 1 unsynced change")).toBeTruthy();
    expect(screen.getByTestId("logout-send")).toBeTruthy();
    expect(logout).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId("logout-cancel"));

    await act(async () => {
      NetInfoMock.__setState({ isConnected: false, isInternetReachable: false });
    });
    await fireEvent.press(screen.getByText("Sign out"));
    expect(await screen.findByText("Sign out and discard changes")).toBeTruthy();
    expect(screen.queryByTestId("logout-send")).toBeNull();
    await fireEvent.press(screen.getByTestId("logout-discard"));
    await waitFor(() => expect(logout).toHaveBeenCalled());
  });
});

describe("needs attention (F7b3-02 / F7b3-04)", () => {
  const op = { opId: "op-1", deviceId: "d", seq: 1, instanceId: "i", type: "run_item.set_state" as const, entityId: "ri-1", payload: { state: "checked" }, clientAt: "", userId: ME, attempts: 1, enqueuedAt: 0, rootId: "client-root" };

  it("keeps only the minimal fields and the SERVER root, never the record", () => {
    const current = { entityType: "run_item", entityId: "ri-1", version: 3, rootId: "server-root", data: { state: "skipped", text: "secret text", note: "n" } };
    const entry = attentionFrom(op, { opId: "op-1", status: "conflict", current }, 1);
    expect(entry).toEqual(expect.objectContaining({ rootId: "server-root", currentState: "skipped", mine: "checked" }));
    expect(JSON.stringify(entry)).not.toContain("secret text");
  });

  it("refuses an envelope of another entity", () => {
    expect(currentOf(op, { current: { entityType: "run_item", entityId: "other", data: {} } })).toBeNull();
    expect(currentOf(op, { current: { entityType: "item", entityId: "ri-1", data: {} } })).toBeNull();
  });
});

describe("i18n", () => {
  it("Polish plurals and bundled texts", () => {
    expect(pluralCategory("pl", 1)).toBe("one");
    expect(pluralCategory("pl", 3)).toBe("few");
    expect(pluralCategory("pl", 5)).toBe("many");
    expect(pluralCategory("pl", 22)).toBe("few");
    expect(pluralCategory("pl", 12)).toBe("many");
    const { tx, tp } = makeTranslate("pl");
    expect(tx("checklists.title")).toBe("Listy kontrolne");
    expect(tx("checklists.dashboard.title")).toBe("Checklisty w toku");
    expect(tp("sync.logout.title", 3)).toContain("3");
    expect(makeTranslate("en").tp("checklists.itemCount", 1)).toBe("1 item");
  });

  it("the server catalog wins and placeholders take plain values", () => {
    const { tx } = makeTranslate("en", (key) => (key === "checklists.share.done" ? "OK {name}" : undefined));
    expect(tx("checklists.share.done", { name: XSS })).toBe(`OK ${XSS}`);
  });
});
