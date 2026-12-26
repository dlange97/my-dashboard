// Dane przykładowe (fixtury) dla lokalnego środowiska dev. Tylko NA ŻĄDANIE (./dev.sh fixtures, .\dev.cmd fixtures).
//
// Zasady bezpieczeństwa:
//  - tylko DODAJE dane przez publiczne API jako konto deweloperskie (DEV_ADMIN_* z .env); przechodzą walidację i sanityzację jak zwykłe dane,
//  - nie zmienia haseł, kont, ról ani instancji; nie dotyka rekordów, które nie mają prefiksu "[demo] ",
//  - idempotentne: rekord o tej samej nazwie z prefiksem "[demo] " nie jest tworzony drugi raz,
//  - `clean` usuwa WYŁĄCZNIE rekordy z prefiksem "[demo] ", przez API (kosz na 30 dni, do przywrócenia), nigdy twardo i nigdy hurtowo.
//
// Konfiguracja przez zmienne: FIXTURE_BASE_URL (domyślnie http://nginx), FIXTURE_EMAIL, FIXTURE_PASSWORD, FIXTURE_MODE=load|clean.
const BASE = (process.env.FIXTURE_BASE_URL || "http://nginx").replace(/\/$/, "");
const EMAIL = process.env.FIXTURE_EMAIL;
const PASSWORD = process.env.FIXTURE_PASSWORD;
const MODE = process.env.FIXTURE_MODE === "clean" ? "clean" : "load";
const MARK = "[demo] ";

if (!EMAIL || !PASSWORD) {
  console.error("Brak FIXTURE_EMAIL / FIXTURE_PASSWORD (konto z DEV_ADMIN_EMAIL i DEV_ADMIN_PASSWORD w .env).");
  process.exit(2);
}
if (!/^https?:\/\/(nginx|localhost|127\.0\.0\.1)(:\d+)?$/.test(BASE)) {
  console.error(`Odmowa: fixtury tylko dla lokalnego stosu dev (nginx/localhost), a nie dla ${BASE}.`);
  process.exit(2);
}

let token = "";
let instanceId = "";

async function api(method, path, body, { allowRetry = true } = {}) {
  // X-Client-Type: mobile => API zwraca tokeny w treści (bez ciasteczek), co upraszcza skrypt.
  const headers = { Accept: "application/json", "X-Client-Type": "mobile" };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (instanceId) headers["X-Instance-Id"] = instanceId;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const res = await fetch(BASE + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (res.status === 400 && allowRetry && !instanceId && data && data.code === "instance_required") {
    const mine = await api("GET", "/auth/my-instances", undefined, { allowRetry: false });
    const list = items(mine);
    if (list.length === 0) throw new Error("Konto nie należy do żadnej instancji.");
    instanceId = String(list[0].id);
    return api(method, path, body, { allowRetry: false });
  }
  if (!res.ok) {
    const detail = data && typeof data === "object" ? (data.detail || data.error || JSON.stringify(data).slice(0, 200)) : String(data).slice(0, 200);
    throw new Error(`${method} ${path} -> HTTP ${res.status}: ${detail}`);
  }
  return data;
}

const items = (x) => (Array.isArray(x) ? x : Array.isArray(x?.items) ? x.items : Array.isArray(x?.data) ? x.data : []);
const idOf = (x) => x?.id ?? x?.item?.id ?? x?.note?.id ?? x?.event?.id ?? x?.list?.id ?? x?.todo?.id;
const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
const at = (offset, hour) => { const d = new Date(Date.now() + offset * 86400000); d.setUTCHours(hour, 0, 0, 0); return d.toISOString(); };

const fixtures = {
  todos: [
    { text: `${MARK}Przejrzeć wnioski o dostęp`, dueDate: day(0) },
    { text: `${MARK}Zaktualizować dokumentację wdrożenia`, dueDate: day(2) },
    { text: `${MARK}Zamówić prezent dla zespołu`, dueDate: day(5) },
    { text: `${MARK}Sprawdzić kopie zapasowe bazy` },
    { text: `${MARK}Spotkanie retro: przygotować agendę`, dueDate: day(1) },
  ],
  shopping: [
    { name: `${MARK}Zakupy tygodniowe`, dueDate: day(3), products: [
      { name: "Mleko", qty: 2, weight: "1 L", category: "dairy" }, { name: "Chleb", qty: 1, weight: "500 g", category: "bakery" },
      { name: "Jajka", qty: 12, weight: null, category: "dairy" }, { name: "Masło", qty: 1, weight: "250 g", category: "dairy" }, { name: "Jabłka", qty: 6, weight: null, category: "fruits" },
    ] },
    { name: `${MARK}Grill w sobotę`, dueDate: day(4), products: [
      { name: "Kiełbasa", qty: 6, weight: "1 kg", category: "meat" }, { name: "Bułki", qty: 12, weight: null, category: "bakery" }, { name: "Węgiel", qty: 1, weight: "3 kg", category: "household" },
    ] },
  ],
  notes: [
    { title: `${MARK}Plan tygodnia`, color: "#fef3c7",
      content: "<h2>Plan tygodnia</h2><p>Najważniejsze rzeczy:</p><ul><li>Przegląd bezpieczeństwa</li><li>Testy na telefonie</li><li><strong>Wdrożenie</strong> w piątek</li></ul>" },
    { title: `${MARK}Przepis na naleśniki`, color: "#dcfce7",
      content: "<p>Składniki:</p><ol><li>200 g mąki</li><li>2 jajka</li><li>300 ml mleka</li></ol><blockquote>Smażyć na średnim ogniu.</blockquote>" },
    { title: `${MARK}Notatka z kodem`, color: "#dbeafe",
      content: "<p>Komenda do uruchomienia stosu:</p><pre><code>docker compose up -d</code></pre><hr><p>Dokumentacja: <a href=\"https://symfony.com/doc/current/index.html\">Symfony</a></p>" },
  ],
  events: [
    { title: `${MARK}Spotkanie zespołu`, description: "Cotygodniowy sync.", startAt: at(1, 9), endAt: at(1, 10),
      location: { display_name: "Warszawa, Mazowieckie, Polska", lat: 52.2297, lon: 21.0122 } },
    { title: `${MARK}Konferencja PHP`, description: "Dwa dni prelekcji.", startAt: at(7, 8), endAt: at(8, 16),
      location: { display_name: "Kraków, Małopolskie, Polska", lat: 50.0647, lon: 19.945 } },
    { title: `${MARK}Weekend nad morzem`, description: "Wyjazd z rodziną.", startAt: at(12, 7), endAt: at(14, 18),
      location: { display_name: "Gdańsk, Pomorskie, Polska", lat: 54.352, lon: 18.6466 } },
    { title: `${MARK}Obiad z klientem`, description: "Rezerwacja na 13:00.", startAt: at(3, 12),
      location: { display_name: "Wrocław, Dolnośląskie, Polska", lat: 51.1079, lon: 17.0385 } },
    { title: `${MARK}Przegląd roczny (bez lokalizacji)`, description: "Wydarzenie bez miejsca, do testu stanu pustego.", startAt: at(20, 11) },
  ],
};

const kinds = [
  { key: "todos", list: "/dashboard/todos", create: "/dashboard/todos", del: (id) => `/dashboard/todos/${id}`, label: (r) => r.text },
  { key: "shopping", list: "/dashboard/shopping-lists", create: "/dashboard/shopping-lists", del: (id) => `/dashboard/shopping-lists/${id}`, label: (r) => r.name },
  { key: "notes", list: "/dashboard/notes", create: "/dashboard/notes", del: (id) => `/dashboard/notes/${id}`, label: (r) => r.title },
  { key: "events", list: "/events", create: "/events", del: (id) => `/events/${id}`, label: (r) => r.title },
];

async function main() {
  const login = await api("POST", "/auth/login", { email: EMAIL, password: PASSWORD }, { allowRetry: false }).catch((e) => { throw new Error("Logowanie nie powiodło się: " + e.message); });
  token = login?.token;
  if (!token) throw new Error("Odpowiedź logowania nie zawiera tokena (czy API zwraca token dla X-Client-Type: mobile?).");

  const summary = [];
  for (const k of kinds) {
    const existing = items(await api("GET", k.list));
    const marked = existing.filter((r) => typeof k.label(r) === "string" && k.label(r).startsWith(MARK));
    if (MODE === "clean") {
      for (const r of marked) await api("DELETE", k.del(idOf(r)));
      summary.push(`${k.key}: przeniesiono do kosza ${marked.length} (rekordów w bazie przed: ${existing.length})`);
      continue;
    }
    const have = new Set(marked.map((r) => k.label(r)));
    let created = 0;
    for (const row of fixtures[k.key]) {
      if (have.has(k.label(row))) continue;
      await api("POST", k.create, row);
      created++;
    }
    summary.push(`${k.key}: dodano ${created}, już były ${fixtures[k.key].length - created} (rekordów w bazie przed: ${existing.length})`);
  }
  console.log((MODE === "clean" ? "Fixtury usunięte (kosz, do przywrócenia przez 30 dni):\n  " : "Fixtury załadowane:\n  ") + summary.join("\n  "));
}

main().catch((e) => { console.error("Błąd: " + e.message); process.exit(1); });
