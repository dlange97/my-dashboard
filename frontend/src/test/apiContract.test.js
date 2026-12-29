// Contract test: every endpoint used by src/api/api.js must exist in the
// backend OpenAPI specs (docs/openapi/*.json). Catches drift after a backend
// change. Specs are read from ../docs/openapi (host checkout) or OPENAPI_DIR;
// when neither exists (e.g. the Docker build context) the suite is skipped.
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import api from "../api/api.js";

const candidates = [process.env.OPENAPI_DIR, path.resolve(process.cwd(), "../docs/openapi"), "/specs"].filter(Boolean);
const specDir = candidates.find((dir) => fs.existsSync(path.join(dir, "auth.json")));

const SERVICE_BY_PREFIX = {
  "/auth": "auth",
  "/dashboard": "dashboard",
  "/events": "events",
  "/notification": "notification",
  "/translation": "translation",
};

function loadPaths() {
  const all = {};
  for (const file of fs.readdirSync(specDir).filter((f) => f.endsWith(".json"))) {
    const spec = JSON.parse(fs.readFileSync(path.join(specDir, file), "utf8"));
    all[path.basename(file, ".json")] = spec.paths ?? {};
  }
  return all;
}

/** Calls an api method with a recording fetch and returns { method, path }. */
async function endpointOf(call) {
  const seen = {};
  const original = global.fetch;
  global.fetch = async (url, options = {}) => {
    seen.method = (options.method ?? "GET").toUpperCase();
    seen.path = String(url).split("?")[0];
    return { status: 204, ok: true, statusText: "", headers: { get: () => null }, json: async () => null };
  };
  try {
    await call();
  } finally {
    global.fetch = original;
  }
  return seen;
}

const A = "ID"; // placeholder path parameter

/** AI writes must name the instance; the guard compares it with the stored one. */
async function withInstance(call) {
  localStorage.setItem("dashboard_instance_id", A);
  try {
    return await call(A);
  } finally {
    localStorage.removeItem("dashboard_instance_id");
  }
}
const CASES = {
  login: () => api.login("a@b.c", "x"),
  me: () => api.me(),
  attachTodoShoppingList: () => api.attachTodoShoppingList(A, 1),
  detachTodoShoppingList: () => api.detachTodoShoppingList(A),
  attachTodoChecklistRun: () => api.attachTodoChecklistRun(A, A),
  detachTodoChecklistRun: () => api.detachTodoChecklistRun(A),
  getLiveToken: () => api.getLiveToken(),
  updateMyLanguage: () => api.updateMyLanguage("pl"),
  updateMyDashboardLayout: () => api.updateMyDashboardLayout({ order: [], scales: {}, hidden: [] }),
  register: () => api.register("a@b.c", "x", "A", "B"),
  getUsers: () => api.getUsers(),
  getShareableUsers: () => api.getShareableUsers(),
  getUserById: () => api.getUserById(A),
  createUser: () => api.createUser({}),
  updateUser: () => api.updateUser(A, {}),
  deleteUser: () => api.deleteUser(A),
  resendInvite: () => api.resendInvite(A),
  assignUserRole: () => api.assignUserRole(A, "ROLE_USER"),
  getRoles: () => api.getRoles(),
  createRole: () => api.createRole({}),
  updateRole: () => api.updateRole(A, {}),
  deleteRole: () => api.deleteRole(A),
  getAccessSettings: () => api.getAccessSettings(),
  getJwtSessionSettings: () => api.getJwtSessionSettings(),
  resolveInstanceBySubdomain: () => api.resolveInstanceBySubdomain("acme"),
  getMyInstances: () => api.getMyInstances(),
  validateInvite: () => api.validateInvite(A),
  acceptInvite: () => api.acceptInvite(A, "x"),
  getNotes: () => api.getNotes(),
  createNote: () => api.createNote({}),
  updateNote: () => api.updateNote(A, {}),
  deleteNote: () => api.deleteNote(A),
  getTodos: () => api.getTodos(),
  createTodo: () => api.createTodo({}),
  toggleTodo: () => api.toggleTodo(A),
  updateTodo: () => api.updateTodo(A, {}),
  deleteTodo: () => api.deleteTodo(A),
  getLists: () => api.getLists(),
  getList: () => api.getList(A),
  createList: () => api.createList({}),
  updateList: () => api.updateList(A, {}),
  updateListStatus: () => api.updateListStatus(A, "active"),
  deleteList: () => api.deleteList(A),
  addProduct: () => api.addProduct(A, {}),
  updateProduct: () => api.updateProduct(A, "PID", {}),
  setProductBought: () => api.setProductBought(A, "PID", true),
  removeProduct: () => api.removeProduct(A, "PID"),
  updateListCategoryOrder: () => api.updateListCategoryOrder(A, ["dairy"]),
  suggestCategory: () => api.suggestCategory("mleko"),
  getEvents: () => api.getEvents(),
  createEvent: () => api.createEvent({}),
  updateEvent: () => api.updateEvent(A, {}),
  deleteEvent: () => api.deleteEvent(A),
  getRoutes: () => api.getRoutes(),
  getMapPoints: () => api.getMapPoints(),
  getInboxNotifications: () => api.getInboxNotifications(),
  markInboxRead: () => api.markInboxRead(A),
  getNotificationTemplates: () => api.getNotificationTemplates(),
  getPublicTranslations: () => api.getPublicTranslations("pl"),
  getTranslations: () => api.getTranslations("pl"),
  getAdminTranslations: () => api.getAdminTranslations(),
  getAiIntegrations: () => api.getAiIntegrations(),
  saveAiIntegration: () => withInstance((id) => api.saveAiIntegration("gemini", {}, id)),
  deleteAiIntegration: () => withInstance((id) => api.deleteAiIntegration("gemini", id)),
  getAiIntegrationAudit: () => api.getAiIntegrationAudit(),
  getTrackingMeta: () => withInstance((id) => api.getTrackingMeta(id)),
  getTrackingTopics: () => withInstance((id) => api.getTrackingTopics(id)),
  getTrackingTopic: () => withInstance((id) => api.getTrackingTopic(A, id)),
  getTrackingResults: () => withInstance((id) => api.getTrackingResults(A, {}, id)),
  getTrackingRuns: () => withInstance((id) => api.getTrackingRuns(A, {}, id)),
  getTrackingPrices: () => withInstance((id) => api.getTrackingPrices(A, id)),
  annotateTrackingResult: () => withInstance((id) => api.annotateTrackingResult(A, { version: 0 }, id)),
  updateTrackingResult: () => withInstance((id) => api.updateTrackingResult(A, "saved", id)),
  runTrackingTopic: () => withInstance((id) => api.runTrackingTopic(A, id)),
  markTrackingSeen: () => withInstance((id) => api.markTrackingSeen(A, "2026-12-29T00:00:00+00:00", id)),
};

describe.skipIf(!specDir)("OpenAPI contract (docs/openapi)", () => {
  it.each(Object.entries(CASES))("%s hits a documented endpoint", async (_name, call) => {
    const specs = loadPaths();
    const { method, path: requested } = await endpointOf(call);
    const prefix = Object.keys(SERVICE_BY_PREFIX).find((p) => requested.startsWith(p));
    expect(prefix, `no service for ${requested}`).toBeTruthy();
    const paths = specs[SERVICE_BY_PREFIX[prefix]];
    // Match concrete path against templates: /x/{id}/y ↔ /x/ID/y.
    const matches = Object.entries(paths).some(([template, item]) => {
      const pattern = new RegExp(`^${template.replace(/[.*+?^$()|[\]\\]/g, "\\$&").replace(/\{[^}]+\}/g, "[^/]+")}$`);
      return pattern.test(requested) && item[method.toLowerCase()];
    });
    expect(matches, `${method} ${requested} is not in the ${SERVICE_BY_PREFIX[prefix]} spec`).toBe(true);
  });
});
