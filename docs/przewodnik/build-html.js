// Generates przewodnik.html. Render to PDF: see render.js.
const fs = require("fs");
const img = (name, cap, cls = "") => `<figure class="${cls}"><img src="img/${name}.jpg" alt="${cap}"><figcaption>${cap}</figcaption></figure>`;
const pages = [];
const page = (title, lead, body) => pages.push(`<section class="page"><header><h2>${title}</h2><p>${lead}</p></header>${body}</section>`);

// --- diagram helpers ---
const box = (x, y, w, h, title, sub = "", fill = "#eef2ff", stroke = "#4f46e5") =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="9" fill="${fill}" stroke="${stroke}" stroke-width="1.5"/>` +
  `<text x="${x + w / 2}" y="${y + (sub ? h / 2 - 3 : h / 2 + 5)}" text-anchor="middle" class="t">${title}</text>` +
  (sub ? `<text x="${x + w / 2}" y="${y + h / 2 + 14}" text-anchor="middle" class="s">${sub}</text>` : "");
const line = (d, color = "#64748b", dash = "") =>
  `<path d="${d}" fill="none" stroke="${color}" stroke-width="1.8" ${dash ? `stroke-dasharray="${dash}"` : ""} marker-end="url(#a-${color.slice(1)})"/>`;
const label = (x, y, text, anchor = "middle") => `<text x="${x}" y="${y}" text-anchor="${anchor}" class="s">${text}</text>`;
const svg = (h, body) =>
  `<svg viewBox="0 0 700 ${h}" xmlns="http://www.w3.org/2000/svg"><defs>${["#64748b", "#16a34a", "#d97706"]
    .map((c) => `<marker id="a-${c.slice(1)}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="${c}"/></marker>`)
    .join("")}</defs>${body}</svg>`;

// 1. cover
pages.push(`<section class="page cover">
<h1>MyDashboard</h1>
<p class="sub">Jak to wszystko działa: przewodnik w obrazkach</p>
<div class="chips">${["Zadania", "Zakupy", "Checklisty", "Notatki", "Wydarzenia", "Mapa", "Web", "Mobile", "Desktop"].map((c) => `<span>${c}</span>`).join("")}</div>
${img("dashboard", "Pulpit w przeglądarce")}
<div class="row phones3">${img("m-run", "Telefon: checklista")}${img("m-shopd", "Telefon: zakupy")}${img("m-map", "Telefon: mapa")}</div>
<p class="note">Wspólna przestrzeń dla domu lub zespołu. Dane przykładowe na zrzutach mają przedrostek [demo]. Stan: 26.12.2026, środowisko deweloperskie.</p>
</section>`);

// 2. architecture
page("Architektura", "Klienci rozmawiają z jedną bramą (nginx). Za nią pięć serwisów Symfony, każdy z własną bazą.",
  svg(760,
    box(30, 10, 190, 52, "Przeglądarka", "React 18 (PWA)", "#f8fafc", "#475569") +
    box(255, 10, 190, 52, "Desktop", "Tauri 2 (Windows)", "#f8fafc", "#475569") +
    box(480, 10, 190, 52, "Telefon", "React Native / Expo", "#f8fafc", "#475569") +
    line("M125 62V108") + line("M350 62V108") + line("M575 62V108") +
    box(30, 110, 640, 52, "nginx: brama API", "/auth  /dashboard  /events  /notification  /translation  /.well-known/mercure  reszta: frontend") +
    [["auth", "konta, role"], ["dashboard", "zadania, listy"], ["events", "wydarzenia, mapa"], ["notification", "powiadomienia"], ["translation", "tłumaczenia"]]
      .map(([n, s], i) => line(`M${90 + i * 130} 162V210`) + box(30 + i * 130, 212, 120, 62, n, s) +
        line(`M${90 + i * 130} 274V320`) + box(40 + i * 130, 322, 100, 46, "baza", n === "notification" ? "notifications" : n === "translation" ? "translations" : n, "#fefce8", "#ca8a04")).join("") +
    `<rect x="22" y="314" width="656" height="78" rx="10" fill="none" stroke="#ca8a04" stroke-dasharray="4 4"/>` + label(350, 386, "MySQL 8.4: osobna baza i osobny użytkownik dla każdego serwisu") +
    box(30, 440, 200, 62, "RabbitMQ", "zdarzenia z serwisów", "#fff7ed", "#d97706") +
    box(250, 440, 200, 62, "workery i harmonogramy", "Messenger, sprzątanie", "#f8fafc", "#475569") +
    box(470, 440, 200, 62, "live-publisher", "zmiany na żywo", "#f0fdf4", "#16a34a") +
    line("M230 471H250", "#d97706") + line("M130 502V530H570V504", "#d97706") +
    box(470, 570, 200, 62, "Mercure", "hub SSE", "#f0fdf4", "#16a34a") +
    line("M570 530V568", "#16a34a") + line("M670 601H690V136H672", "#16a34a", "6 4") + label(660, 660, "strumień zmian do klientów (przez nginx)", "end") +
    box(30, 570, 260, 62, "Photon (opcjonalny)", "lokalne wyszukiwanie adresów", "#f8fafc", "#475569") +
    label(30, 660, "Dostępny tylko dla serwisu events; domyślnie wyłączony w dev.", "start") +
    label(30, 710, "Wspólny kod serwisów: backend/shared-bundle. Całość uruchamia Docker Compose.", "start") +
    label(30, 732, "Kafle mapy pochodzą z zewnętrznych serwerów (OpenStreetMap i inne).", "start")));

// 3. login
page("Logowanie, sesje, instancje", "Krótki token dostępu, długi token odświeżania, dane rozdzielone między instancje.",
  svg(330,
    box(10, 40, 150, 56, "Logowanie", "e-mail + hasło", "#f8fafc", "#475569") + line("M160 68H228") +
    box(230, 40, 170, 56, "auth-service", "wydaje dwa tokeny") + line("M400 68H468") +
    box(470, 10, 220, 52, "token dostępu (JWT)", "15 minut") + box(470, 78, 220, 52, "token odświeżania", "domyślnie 30 dni, jednorazowy") + line("M400 68C440 68 440 100 468 104") +
    label(10, 145, "Web: tokeny wyłącznie w ciasteczkach httpOnly. Telefon i desktop: w treści odpowiedzi.", "start") +
    label(10, 165, "Ponowne użycie zużytego tokenu odświeżania unieważnia całą sesję.", "start") +
    box(10, 200, 190, 70, "Użytkownik", "jedno konto", "#f8fafc", "#475569") +
    box(300, 185, 180, 46, "Instancja A", "np. dom") + box(300, 250, 180, 46, "Instancja B", "np. zespół") +
    line("M200 225L298 208") + line("M200 245L298 272") +
    box(520, 185, 170, 111, "Dane instancji", "zadania, listy, mapa…", "#fefce8", "#ca8a04") +
    label(10, 320, "Żądanie wskazuje instancję (X-Instance-Id), a serwis filtruje po niej dane.", "start")) +
  img("login", "Ekran logowania (PL / EN, prośba o dostęp)", "w80"));

// 4..
page("Pulpit", "Kafle z tym, co pilne. Układ i rozmiar kafli ustawia każdy po swojemu.",
  img("dashboard", "Pulpit: zadania, zakupy, checklisty, notatki, wydarzenia") + img("dashboard-edit", "Tryb „Dostosuj układ”: przeciąganie, rozmiar S/M/L, ukrywanie"));
page("Zadania i zakupy", "Zadania z terminami. Listy zakupów z kategoriami, które można przestawiać jak półki w sklepie.",
  img("todos", "Zadania: po terminie, bez terminu, zrobione") + img("shopping", "Lista zakupów: nabiał, owoce, pieczywo; można ją udostępnić"));
page("Checklisty", "Raz zapisana lista (np. pakowanie), wiele przebiegów. Działają też bez internetu.",
  img("checklists", "Przebiegi w toku i szablony") + img("checklist-run", "Przebieg: postęp, „Pomiń”, „Zakończ”"));
page("Notatki i wydarzenia", "Notatki z formatowaniem, kolorami i koszem na 30 dni. Wydarzenia z datą i miejscem.",
  img("notes", "Edytor notatki") + img("events", "Lista wydarzeń: nadchodzące, minione, tylko moje"));
page("Kalendarz", "Widok miesiąca, tygodnia, dnia i agendy. Kliknięcie dnia dodaje wydarzenie.",
  img("calendar", "Kalendarz") + img("event-form", "Nowe wydarzenie"));
page("Mapa i wyszukiwarka", "Wydarzenia i własne punkty na mapie, trasy i filtry. Wyszukiwarka życzeń działa tu na danych próbnych.",
  img("map", "Mapa: filtry, lista, legenda, „Trasa” i „Dodaj punkt”") + img("wish", "Wyszukiwarka życzeń (dostawca „mock”, bez wywołań AI)"));
page("Użytkownicy i role", "Administrator zaprasza ludzi i decyduje, kto widzi i zmienia każdy moduł.",
  img("users", "Użytkownicy: zaproszenia, role, statusy, prośby o dostęp") + img("roles", "Macierz uprawnień: podgląd i zarządzanie per moduł"));
page("Ustawienia i AI", "Klucze Gemini, ChatGPT i Claude są tylko przechowywane (zaszyfrowane). Aplikacja nie wywołuje jeszcze żadnego dostawcy AI.",
  img("ai", "Integracje AI: klucza nie da się odczytać ponownie") + img("session", "Sesja (JWT): jak długo użytkownik pozostaje zalogowany"));
page("To urządzenie i praca offline", "Domyślnie dane żyją tylko w karcie. Na własnym komputerze można włączyć zaszyfrowany zapis checklist.",
  img("device", "„To urządzenie”: najpierw ostrzeżenie, potem przełącznik") + img("device-dialog", "Włączenie wymaga potwierdzenia; wylogowanie usuwa dane"));
page("Na żywo i offline: jak to płynie", "Zmiana u jednej osoby pojawia się u pozostałych bez odświeżania.",
  svg(430,
    box(10, 30, 130, 58, "Ania", "zapisuje zmianę", "#f8fafc", "#475569") + line("M140 59H178") +
    box(180, 30, 130, 58, "serwis", "zapis do bazy") + line("M310 59H348", "#d97706") +
    box(350, 30, 130, 58, "RabbitMQ", "kolejka live", "#fff7ed", "#d97706") + line("M480 59H548", "#d97706") +
    box(550, 30, 140, 58, "live-publisher", "", "#f0fdf4", "#16a34a") + line("M620 88V138", "#16a34a") +
    box(550, 140, 140, 58, "Mercure", "hub SSE", "#f0fdf4", "#16a34a") + line("M550 169H142", "#16a34a") + label(345, 160, "sygnał: „coś się zmieniło”") +
    box(10, 140, 130, 58, "Bartek", "otwarta aplikacja", "#f8fafc", "#475569") + line("M75 198V235H245V92", "#64748b", "6 4") + label(260, 230, "pobiera świeże dane przez API, z kontrolą uprawnień", "start") +
    label(10, 285, "Checklisty bez sieci", "start") +
    box(10, 300, 190, 62, "Zmiana offline", "trafia do kolejki na urządzeniu", "#f8fafc", "#475569") + line("M200 331H253") +
    box(255, 300, 190, 62, "Sieć wraca", "synchronizacja kolejki") + line("M445 331H498") +
    box(500, 300, 190, 62, "Serwer", "scala i odsyła zmiany") +
    label(10, 392, "Przeglądarka: AES-GCM (po włączeniu „To moje urządzenie”). Desktop: pliki XChaCha20-Poly1305.", "start") +
    label(10, 412, "Telefon: SQLite z zaszyfrowanymi rekordami, klucze w pęku kluczy systemu.", "start")) +
  `<div class="row same">${img("checklist-run", "Ten sam przebieg w przeglądarce…")}${img("m-run", "…i na telefonie")}</div>`);
const pair = (a, b) => `<div class="row theme">${img(a, "jasny")}${img(b, "ciemny")}</div>`;
page("Jasny i ciemny motyw", "Ten sam układ, dwie palety. Można też zostawić wybór systemowi.",
  pair("dashboard", "dark-dashboard") + pair("shopping", "dark-shopping") + pair("notes", "dark-notes") + pair("calendar", "dark-calendar"));
page("Aplikacja na telefon", "React Native / Expo, ten sam backend. Zrzuty z emulatora Androida (język urządzenia: angielski).",
  `<div class="phones">${img("m-shopd", "Zakupy z kategoriami")}${img("m-run", "Przebieg checklisty")}${img("m-events2", "Wydarzenia")}${img("m-cal", "Kalendarz")}${img("m-map", "Mapa")}${img("m-more", "Menu „More”")}</div>`);
page("Desktop, uruchomienie, bezpieczeństwo", "Desktop to ta sama aplikacja web w oknie Tauri 2, z tokenem w Menedżerze poświadczeń Windows. Instalator nie jest jeszcze podpisany ani dystrybuowany.",
  `<h3>Uruchomienie lokalne: wystarczy Docker Desktop</h3>
<pre>.\\dev.cmd                 start (Linux/macOS: ./dev.sh)
.\\dev.cmd fixtures        dane przykładowe [demo]
.\\dev.cmd emulator        telefon w emulatorze (po jednorazowym emulator-setup)
.\\dev.cmd down            zatrzymanie   (uwaga: "reset" usuwa też dane)</pre>
<p>Aplikacja: <b>http://localhost</b>. Login i hasło wypisuje skrypt przy starcie.</p>
<h3>Bezpieczeństwo w skrócie</h3>
<div class="cards">${[
    ["Sesje", "Ciasteczka httpOnly, rotacja tokenów, wykrywanie ponownego użycia."],
    ["Uprawnienia", "Role sprawdzane na serwerze; dane rozdzielone między instancje."],
    ["Klucze AI", "XChaCha20-Poly1305; klucz szyfrujący w pliku poza bazą."],
    ["Nadużycia", "Limity prób, m.in. logowania i odświeżania; dziennik bezpieczeństwa."],
    ["Brama", "Nagłówki ochronne i CSP; w produkcji HTTPS, HSTS i ścisłe CSP."],
    ["Izolacja", "Osobni użytkownicy baz; hub na żywo i geokoder w wydzielonych sieciach."],
  ].map(([t, d]) => `<div><b>${t}</b><span>${d}</span></div>`).join("")}</div>
<p class="note">To opis mechanizmów obecnych w kodzie i konfiguracji, a nie wynik audytu. Produkcja: docs/deploy.md, desktop: docs/desktop.md.</p>`);

const total = pages.length;
const html = `<!doctype html><html lang="pl"><head><meta charset="utf-8"><title>MyDashboard: przewodnik</title><style>
@page{size:A4;margin:0}
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:Inter,"Segoe UI","Liberation Sans",Arial,sans-serif;color:#0f172a;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.page{width:210mm;height:296.8mm;padding:11mm 13mm 12mm;position:relative;overflow:hidden;break-after:page;display:flex;flex-direction:column;gap:5mm}
.page:last-child{break-after:auto}
.page::after{content:attr(data-n);position:absolute;right:13mm;bottom:5mm;font-size:8pt;color:#94a3b8}
h1{font-size:36pt;color:#4f46e5}
h2{font-size:20pt;border-bottom:2.5px solid #4f46e5;padding-bottom:2mm;margin-bottom:2.5mm}
h3{font-size:13pt;color:#4f46e5}
header p,p{font-size:11pt;line-height:1.45;color:#334155}
figure{display:flex;flex-direction:column;align-items:center;gap:1.5mm;min-height:0}
figure img{width:100%;border:1px solid #cbd5e1;border-radius:2.5mm;display:block}
figcaption{font-size:9pt;color:#64748b;text-align:center}
.w80 img{width:78%}
.row{display:flex;gap:4mm}.row figure{flex:1}
.same figure:first-child{flex:1}.same figure:last-child{flex:0 0 44mm}.same figure:first-child img{width:100%}
.theme img{width:94%}
.cover .sub{font-size:15pt}
.chips{display:flex;gap:2mm;flex-wrap:wrap}.chips span{background:#eef2ff;color:#4338ca;border-radius:9mm;padding:1.2mm 3.5mm;font-size:10pt}
.cover figure{min-height:auto;flex:none}.cover>figure img{width:84%}
.phones3{justify-content:center}.phones3 figure{flex:0 0 40mm}
.phones{display:grid;grid-template-columns:repeat(3,1fr);gap:5mm 7mm}
.phones img{width:52mm;height:115.5mm}
svg{width:100%;height:auto}svg .t{font-size:14px;font-weight:700;fill:#0f172a}svg .s{font-size:11.5px;fill:#475569}
pre{background:#0f172a;color:#e2e8f0;border-radius:2.5mm;padding:4mm;font:8.6pt/1.8 Consolas,"Liberation Mono",monospace;white-space:pre-wrap}
.cards{display:grid;grid-template-columns:1fr 1fr;gap:4mm}.cards div{border:1px solid #c7d2fe;background:#f8faff;border-radius:2.5mm;padding:4mm}
.cards b{display:block;font-size:12pt;margin-bottom:1mm}.cards span{font-size:10pt;color:#334155}
.note{font-size:9pt;color:#64748b}
</style></head><body>${pages.map((p, i) => p.replace("<section ", `<section data-n="${i + 1} / ${total}" `)).join("\n")}</body></html>`;
fs.writeFileSync(__dirname + "/przewodnik.html", html);
