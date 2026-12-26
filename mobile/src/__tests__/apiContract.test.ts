/**
 * Contract test: every endpoint (method + path) used by src/api/api.ts must
 * exist in the backend OpenAPI specs (docs/openapi/*.json). Catches drift after
 * a backend change. Specs are read from ../docs/openapi (host checkout),
 * OPENAPI_DIR or /specs; when none exists (e.g. a container without the docs
 * mount) the suite is skipped.
 */
import fs from "fs";
import path from "path";
import axios from "axios";
import api from "../api/api";

const candidates = [
  process.env.OPENAPI_DIR,
  path.resolve(process.cwd(), "../docs/openapi"),
  "/specs",
].filter((dir): dir is string => !!dir);
const specDir = candidates.find((dir) => fs.existsSync(path.join(dir, "auth.json")));

const SERVICE_BY_PREFIX: Record<string, string> = {
  "/auth": "auth",
  "/dashboard": "dashboard",
  "/events": "events",
  "/notification": "notification",
  "/translation": "translation",
};

type Paths = Record<string, Record<string, unknown>>;

function loadPaths(): Record<string, Paths> {
  const all: Record<string, Paths> = {};
  for (const file of fs.readdirSync(specDir!).filter((f) => f.endsWith(".json"))) {
    const spec = JSON.parse(fs.readFileSync(path.join(specDir!, file), "utf8"));
    all[path.basename(file, ".json")] = spec.paths ?? {};
  }
  return all;
}

const client = (axios.create as jest.Mock).mock.results[0].value as Record<
  "get" | "post" | "put" | "patch" | "delete",
  jest.Mock
>;
const METHODS = ["get", "post", "put", "patch", "delete"] as const;

/** Runs one api call against the mocked axios client and returns what it requested. */
async function endpointOf(call: () => Promise<unknown>) {
  METHODS.forEach((m) => client[m].mockReset().mockResolvedValue({ data: null }));
  (axios.get as jest.Mock).mockReset().mockResolvedValue({ status: 200, data: {}, headers: {} });
  await call();
  for (const method of METHODS) {
    if (client[method].mock.calls.length) {
      return { method: method.toUpperCase(), path: String(client[method].mock.calls[0][0]).split("?")[0] };
    }
  }
  const bare = (axios.get as jest.Mock).mock.calls[0];
  if (bare) return { method: "GET", path: String(bare[0]).split("?")[0] };
  throw new Error("the call made no request");
}

const A = "ID";
const CASES: Record<string, () => Promise<unknown>> = {
  login: () => api.login("a@b.c", "x"),
  me: () => api.me(),
  logout: () => api.logout(),
  register: () => api.register("a@b.c", "x", "A", "B"),
  requestAccess: () => api.requestAccess({ email: "a@b.c", subdomain: "acme" }),
  updateMyLanguage: () => api.updateMyLanguage("pl"),
  updateMyDashboardLayout: () => api.updateMyDashboardLayout({ order: [], scales: {}, hidden: [] }),
  getUsers: () => api.getUsers({ role: "ROLE_USER", status: "invited" }),
  getShareableUsers: () => api.getShareableUsers(),
  getUserById: () => api.getUserById(A),
  createUser: () => api.createUser({}),
  updateUser: () => api.updateUser(A, {}),
  deleteUser: () => api.deleteUser(A),
  resendInvite: () => api.resendInvite(A),
  getAccessRequestCount: () => api.getAccessRequestCount(),
  assignUserRole: () => api.assignUserRole(A, "ROLE_USER"),
  getAccessSettings: () => api.getAccessSettings(),
  getJwtSessionSettings: () => api.getJwtSessionSettings(),
  getJwtSessionSetting: () => api.getJwtSessionSetting(1),
  createJwtSessionSetting: () => api.createJwtSessionSetting({} as never),
  updateJwtSessionSetting: () => api.updateJwtSessionSetting(1, {} as never),
  deleteJwtSessionSetting: () => api.deleteJwtSessionSetting(1),
  getRoles: () => api.getRoles(),
  createRole: () => api.createRole({}),
  updateRole: () => api.updateRole(A, {}),
  deleteRole: () => api.deleteRole(A),
  resolveInstanceBySubdomain: () => api.resolveInstanceBySubdomain("acme"),
  getMyInstances: () => api.getMyInstances(),
  validateCheckout: () => api.validateCheckout(A),
  completeCheckout: () => api.completeCheckout(A, {}),
  validateInvite: () => api.validateInvite(A),
  acceptInvite: () => api.acceptInvite(A, "x"),
  getNotes: () => api.getNotes(),
  createNote: () => api.createNote({ title: "t", content: "c" }),
  updateNote: () => api.updateNote(1, {}),
  deleteNote: () => api.deleteNote(1),
  shareNote: () => api.shareNote(1, "u"),
  unshareNote: () => api.unshareNote(1, "u"),
  getTodos: () => api.getTodos(),
  createTodo: () => api.createTodo({ text: "t" }),
  toggleTodo: () => api.toggleTodo(A),
  updateTodo: () => api.updateTodo(A, {}),
  deleteTodo: () => api.deleteTodo(A),
  shareTodo: () => api.shareTodo(A, "u"),
  unshareTodo: () => api.unshareTodo(A, "u"),
  getLists: () => api.getLists(),
  createList: () => api.createList({ name: "n" }),
  updateList: () => api.updateList(A, { name: "n" }),
  updateListStatus: () => api.updateListStatus(A, "active"),
  deleteList: () => api.deleteList(A),
  shareList: () => api.shareList(A, "u"),
  unshareList: () => api.unshareList(A, "u"),
  addProduct: () => api.addProduct(A, { name: "p" }),
  updateProduct: () => api.updateProduct(A, "PID", { name: "p" }),
  suggestCategory: () => api.suggestCategory("mleko"),
  updateListCategoryOrder: () => api.updateListCategoryOrder(A, ["dairy"]),
  setProductBought: () => api.setProductBought(A, "PID", true),
  removeProduct: () => api.removeProduct(A, "PID"),
  getEvents: () => api.getEvents(),
  createEvent: () => api.createEvent({}),
  updateEvent: () => api.updateEvent(A, {}),
  deleteEvent: () => api.deleteEvent(A),
  shareEvent: () => api.shareEvent(A, "u"),
  unshareEvent: () => api.unshareEvent(A, "u"),
  getRoutes: () => api.getRoutes(),
  getRoutesByEvent: () => api.getRoutesByEvent(A),
  createRoute: () => api.createRoute({}),
  updateRoute: () => api.updateRoute(A, {}),
  deleteRoute: () => api.deleteRoute(A),
  geocodeSearch: () => api.geocodeSearch({ q: "Warszawa", lang: "pl", lat: 52.2, lon: 21 }),
  geocodeReverse: () => api.geocodeReverse({ lat: 52.2297, lon: 21.0122 }),
  getMapPoints: () => api.getMapPoints(),
  createMapPoint: () => api.createMapPoint({}),
  updateMapPoint: () => api.updateMapPoint(A, {}),
  deleteMapPoint: () => api.deleteMapPoint(A),
  getInboxNotifications: () => api.getInboxNotifications(),
  clearInboxNotifications: () => api.clearInboxNotifications(),
  markInboxRead: () => api.markInboxRead(A),
  getNotificationTemplate: () => api.getNotificationTemplate(),
  updateNotificationTemplate: () => api.updateNotificationTemplate({} as never),
  getPublicTranslations: () => api.getPublicTranslations("pl"),
  getTranslations: () => api.getTranslations("pl"),
  getAdminTranslations: () => api.getAdminTranslations(),
  createTranslation: () => api.createTranslation({ key: "k", values: {} }),
  updateTranslation: () => api.updateTranslation("k", { values: {} }),
  deleteTranslation: () => api.deleteTranslation("k"),
  "getTrash(notes)": () => api.getTrash("notes"),
  "restoreItem(notes)": () => api.restoreItem("notes", A),
  "getTrash(todos)": () => api.getTrash("todos"),
  "getTrash(shoppingLists)": () => api.getTrash("shoppingLists"),
  "restoreItem(events)": () => api.restoreItem("events", A),
};

const suite = specDir ? describe : describe.skip;

suite("OpenAPI contract (docs/openapi)", () => {
  it.each(Object.entries(CASES))("%s hits a documented endpoint", async (_name, call) => {
    const specs = loadPaths();
    const { method, path: requested } = await endpointOf(call);
    const prefix = Object.keys(SERVICE_BY_PREFIX).find((p) => requested.startsWith(p));
    expect(prefix).toBeTruthy();
    const paths = specs[SERVICE_BY_PREFIX[prefix!]];
    const found = Object.entries(paths).some(([template, item]) => {
      const pattern = new RegExp(
        `^${template.replace(/[.*+?^$()|[\]\\]/g, "\\$&").replace(/\{[^}]+\}/g, "[^/]+")}$`,
      );
      return pattern.test(requested) && !!item[method.toLowerCase()];
    });
    expect({ endpoint: `${method} ${requested}`, found }).toEqual({
      endpoint: `${method} ${requested}`,
      found: true,
    });
  });
});

// Used by the app but NOT yet in the backend specs (reported to the backend
// team). When one of them appears in docs/openapi this test fails: move the
// case into CASES above.
const KNOWN_GAPS: Record<string, () => Promise<unknown>> = {
  registerPushToken: () => api.registerPushToken("t", "ios"),
  unregisterPushToken: () => api.unregisterPushToken("t"),
};

suite("OpenAPI contract: known gaps", () => {
  it.each(Object.entries(KNOWN_GAPS))("%s is still missing in the spec", async (_name, call) => {
    const specs = loadPaths();
    const { method, path: requested } = await endpointOf(call);
    const found = Object.keys(specs.notification).some(
      (template) =>
        new RegExp(`^${template.replace(/\{[^}]+\}/g, "[^/]+")}$`).test(requested) &&
        !!specs.notification[template][method.toLowerCase()],
    );
    expect(found).toBe(false);
  });
});
