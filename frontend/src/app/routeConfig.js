import { matchPath } from "react-router-dom";
import {
  EventIcon,
  HomeIcon,
  MapIcon,
  NotesIcon,
  ChecklistIcon,
  SettingsIcon,
  ShoppingIcon,
  TodoIcon,
  TrackingIcon,
  UsersIcon,
} from "../components/icons/FeatureIcons";

/**
 * Navigation modules in display order. `permission` may be a string or a
 * list (any of). `to(has)` resolves the entry URL for the user.
 */
export const NAV_MODULES = [
  { id: "dashboard", to: () => "/", end: true, permission: "dashboard.view", titleKey: "nav.dashboard", fallback: "Dashboard", group: "main", icon: HomeIcon },
  { id: "todos", to: () => "/todos", permission: "todos.view", titleKey: "nav.todos", fallback: "Tasks", group: "main", icon: TodoIcon },
  { id: "shopping", to: () => "/shopping", permission: "shopping.view", titleKey: "nav.shopping", fallback: "Shopping", group: "main", icon: ShoppingIcon },
  { id: "checklists", to: () => "/checklists", match: "/checklists/*", permission: "checklists.view", titleKey: "nav.checklists", fallback: "Checklists", group: "main", icon: ChecklistIcon },
  { id: "notes", to: () => "/notes", permission: "notes.view", titleKey: "nav.notes", fallback: "Notes", group: "main", icon: NotesIcon },
  { id: "events", to: () => "/events", match: "/events/*", permission: "events.view", titleKey: "nav.events", fallback: "Events", group: "main", icon: EventIcon },
  // F8: the map is its own main menu item (it used to be a tab of Events).
  { id: "map", to: () => "/map", permission: "map.view", titleKey: "nav.map", fallback: "Map", group: "main", icon: MapIcon },
  { id: "tracking", to: () => "/tracking", match: "/tracking/*", permission: "tracking.view", titleKey: "nav.tracking", fallback: "Tracking", group: "main", icon: TrackingIcon },
  { id: "users", to: () => "/users", match: "/users/*", permission: "users.view", titleKey: "nav.users", fallback: "Users", group: "admin", icon: UsersIcon },
  { id: "settings", to: () => "/settings", match: "/settings/*", permission: "settings.view", titleKey: "nav.settings", fallback: "Settings", group: "admin", icon: SettingsIcon },
];

/** Page titles for routes inside the shell (most specific first). */
export const ROUTE_TITLES = [
  { path: "/events/calendar", titleKey: "events.tab.calendar", fallback: "Calendar" },
  // fullBleed: the page fills the content area (no padding, no max width, no page scroll).
  { path: "/map", titleKey: "nav.map", fallback: "Map", fullBleed: true },
  { path: "/shopping/*", titleKey: "nav.shopping", fallback: "Shopping" },
  { path: "/checklists/*", titleKey: "nav.checklists", fallback: "Checklists" },
  { path: "/tracking/*", titleKey: "nav.tracking", fallback: "Tracking" },
  { path: "/notes/*", titleKey: "nav.notes", fallback: "Notes" },
  { path: "/events/*", titleKey: "nav.events", fallback: "Events" },
  { path: "/users/*", titleKey: "nav.users", fallback: "Users" },
  { path: "/settings/*", titleKey: "nav.settings", fallback: "Settings" },
  { path: "/todos", titleKey: "nav.todos", fallback: "Tasks" },
  { path: "/", titleKey: "nav.dashboard", fallback: "Dashboard" },
];

/** Known in-shell paths (unknown paths of signed-out users get a bare 404). */
const KNOWN_PATHS = ["/", "/todos", "/shopping/*", "/checklists/*", "/tracking/*", "/notes/*", "/events/*", "/calendar", "/map", "/users/*", "/settings/*"];

export function isKnownAppPath(pathname) {
  return KNOWN_PATHS.some((pattern) => matchPath({ path: pattern, end: true }, pathname));
}

export function titleForPath(pathname) {
  return ROUTE_TITLES.find((route) => matchPath({ path: route.path, end: true }, pathname)) ?? null;
}

export function canAccess(module, has) {
  const required = Array.isArray(module.permission) ? module.permission : [module.permission];
  return required.some((permission) => has(permission));
}

export function visibleModules(has) {
  return NAV_MODULES.filter((module) => canAccess(module, has));
}

/** Entry URL of the first module the user may open, or null. */
export function firstAllowedPath(has) {
  const module = visibleModules(has)[0];
  return module ? module.to(has) : null;
}
