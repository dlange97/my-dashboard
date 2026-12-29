/** Host labels that are entry points, not instances (mirrors the backend RESERVED_SUBDOMAINS). */
export const RESERVED_SUBDOMAINS = ["app", "www", "api"];

/**
 * Instance subdomain carried by the host name, or "" when there is none
 * (localhost, IP addresses, bare domains, app.* / www.* / api.*).
 * `acme.mydashboard.local` → "acme"; `acme.localhost` → "acme".
 */
export function hostSubdomain(hostname = typeof window !== "undefined" ? window.location.hostname : "") {
  const host = String(hostname ?? "").trim().toLowerCase().replace(/\.$/, "");
  if (!host || /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(":")) return "";
  const labels = host.split(".");
  const hasSubdomain = labels.length >= 3 || (labels.length === 2 && labels[1] === "localhost");
  if (!hasSubdomain) return "";
  const first = labels[0];
  return RESERVED_SUBDOMAINS.includes(first) ? "" : first;
}
