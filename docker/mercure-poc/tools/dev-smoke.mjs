// L2 dev smoke of the REAL stack (not the PoC hubs): the L1P-01 edge cases, delivery latency, heartbeat, per-token
// limit and Last-Event-ID against nginx -> mercure of `docker compose` (dev). Run through dev-smoke.sh, which passes:
//   EDGE      nginx base URL seen from this container (default http://host.docker.internal)
//   JWT       an access JWT of a dev user (never printed)
//   INSTANCE  an instance of that user
// It creates ONE map point and hard-deletes it again; it issues ONE subscriber token (counts against the 8-token cap).
const EDGE = process.env.EDGE ?? 'http://host.docker.internal';
const JWT = process.env.JWT ?? '';
const INSTANCE = process.env.INSTANCE ?? '';
const HUB = `${EDGE}/.well-known/mercure`;
const results = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const report = (status, id, msg) => { results.push({ status, id, msg }); console.log(`${status.padEnd(4)} ${id}: ${msg}`); };
const check = (id, ok, msg) => report(ok ? 'PASS' : 'FAIL', id, msg);
const info = (id, msg) => report('INFO', id, msg);
const q = (params) => '?' + params.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');

async function sse(url, { token, cookie, headers = {} } = {}) {
    const ctrl = new AbortController();
    const h = { Accept: 'text/event-stream', ...headers };
    if (token) h.Authorization = `Bearer ${token}`;
    if (cookie) h.Cookie = cookie;
    const s = { t0: Date.now(), events: [], comments: [], close: () => ctrl.abort() };
    let res;
    try {
        res = await fetch(url, { headers: h, signal: ctrl.signal });
    } catch (e) {
        s.status = 0; s.done = Promise.resolve(); return s;
    }
    s.status = res.status;
    s.headers = Object.fromEntries(res.headers);
    if (res.status !== 200) { await res.text().catch(() => ''); s.done = Promise.resolve(); return s; }
    s.done = (async () => {
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        let buf = '';
        try {
            for (;;) {
                const { value, done } = await reader.read();
                if (done) break;
                buf += dec.decode(value, { stream: true });
                let i;
                while ((i = buf.indexOf('\n')) >= 0) {
                    const line = buf.slice(0, i); buf = buf.slice(i + 1);
                    if (line.startsWith(':')) { s.comments.push(Date.now()); continue; }
                    if (line === '') { if (s.cur) { s.events.push(s.cur); s.cur = null; } continue; }
                    s.cur ??= { t: Date.now() };
                    const [k, ...rest] = line.split(':');
                    s.cur[k] = (s.cur[k] ? s.cur[k] + '\n' : '') + rest.join(':').replace(/^ /, '');
                }
            }
        } catch { /* aborted */ }
    })();
    return s;
}

const api = (method, path, body) => fetch(`${EDGE}${path}`, {
    method,
    headers: { Authorization: `Bearer ${JWT}`, 'X-Instance-Id': INSTANCE, 'Content-Type': 'application/json', 'X-Client-Origin': 'devsmoke-0001' },
    body: body ? JSON.stringify(body) : undefined,
});
const waitFor = async (pred, ms) => { const end = Date.now() + ms; while (Date.now() < end) { const v = pred(); if (v) return v; await sleep(50); } return null; };

async function main() {
    // A. token endpoint (token client)
    const tr = await fetch(`${EDGE}/auth/live/token`, { method: 'POST', headers: { Authorization: `Bearer ${JWT}`, 'X-Client-Type': 'desktop' } });
    const tb = await tr.json();
    check('A1 token', tr.status === 200 && typeof tb.token === 'string', `status ${tr.status}, ${tb.topics?.length ?? 0} topics, hubUrl ${tb.hubUrl}`);
    check('A2 no-store / no cookie', /no-store/.test(tr.headers.get('cache-control') ?? '') && tr.headers.get('set-cookie') === null, `cache-control "${tr.headers.get('cache-control')}"`);
    const tok = tb.token;
    const query = q(tb.topics.map((t) => ['match', t]));

    // B. stream through nginx
    const s = await sse(HUB + query, { token: tok });
    check('B1 stream', s.status === 200 && /text\/event-stream/.test(s.headers?.['content-type'] ?? ''), `status ${s.status}, ${s.headers?.['content-type']}`);
    info('B2 headers', `cache-control "${s.headers?.['cache-control']}", x-accel-buffering "${s.headers?.['x-accel-buffering'] ?? '-'}"`);

    // C. latency: create + delete one map point (hard delete, nothing left)
    await sleep(500);
    const t0 = Date.now();
    const cr = await api('POST', '/events/points', { name: '[l2-devsmoke] point', lat: 52.2, lon: 21.0 });
    const point = await cr.json();
    const created = await waitFor(() => s.events.find((e) => e.data?.includes('"ResourceCreated"') && e.data.includes(`"resourceId":"${point.id}"`)), 5000);
    check('C1 delivery', !!created, created ? `ResourceCreated after ${created.t - t0} ms (API call included)` : 'not delivered in 5 s');
    if (created) {
        const env = JSON.parse(created.data);
        check('C2 envelope', env.originId === 'devsmoke-0001' && !('name' in env) && created.data.length <= 512 && /Z$/.test(env.occurredAt) && !/\.\d+Z$/.test(env.occurredAt),
            `keys ${Object.keys(env).join(',')}`);
        check('C3 SSE id', /^urn:uuid:[0-9a-f-]{36}(-o)?(-\d+)?$/.test(created.id ?? ''), `id "${created.id ?? '-'}" (eventId, -o = the actor's copy)`);
    }
    const dr = await api('DELETE', `/events/points/${point.id}`);
    check('C4 cleanup', dr.status === 204, `delete ${dr.status}`);

    // E. per-token limit (5 per token in subscription_limits)
    const extra = [];
    for (let i = 0; i < 5; i++) extra.push(await sse(HUB + query, { token: tok }));
    const statuses = extra.map((x) => x.status);
    check('E1 per-token limit', statuses.filter((x) => x === 200).length === 4 && statuses.includes(429), `5 more streams with the same token: ${statuses.join(',')}`);
    extra.forEach((x) => x.close());

    // F. Last-Event-ID (D-L4, L2-09): nginx no longer forwards it, so a known recent id replays nothing.
    if (created?.id) {
        const r = await sse(HUB + query, { token: tok, headers: { 'Last-Event-ID': created.id } });
        await sleep(1500);
        // The hub answers Mercure-Last-Event-ID only when it received the header. Events seen here are live ones (e.g. the
        // ResourceDeleted of C4 arriving after the connect), not a replay.
        check('F1 Last-Event-ID not forwarded', r.status === 200 && !r.headers?.['mercure-last-event-id'], `status ${r.status}, hub answered Mercure-Last-Event-ID "${r.headers?.['mercure-last-event-id'] ?? '-'}" (expected none)`);
        info('F1a events on the stream', `${r.events.length} [${r.events.map((e) => (JSON.parse(e.data ?? '{}').event ?? '?') + ' ' + e.id).join('; ')}]`);
        check('F1b replay only own events', r.events.every((e) => [INSTANCE, null].includes(JSON.parse(e.data ?? '{}').instanceId)), 'every replayed event belongs to the token topics (same subscriber filter as live delivery)');
        info('F2 Last-Event-ID header', `hub answered Last-Event-ID "${r.headers?.['mercure-last-event-id'] ?? '-'}"`);
        r.close();
    }

    // G. query allowlist at nginx (L1P-01)
    const bad = {
        'topic= (0.x)': q([['topic', tb.topics[0]]]),
        'wildcard *': q([['match', '*']]),
        'urlpattern-ish': q([['match', '/i/{id}/u/x']]),
        'extra param': query + '&foo=1',
        'authorization= in query': query + '&authorization=' + tok,
        '17 topics': q(Array.from({ length: 17 }, (_, i) => ['match', `/u/u${i}`])),
        'too long value': q([['match', '/u/' + 'a'.repeat(250)]]),
        'lastEventID= in query': query + '&lastEventID=x',
        'double encoding %25': q([['match', '/u/%2Fx']]),
        'NUL %00': '?match=%2Fu%2Fa%00',
    };
    for (const [name, qs] of Object.entries(bad)) {
        const r = await fetch(HUB + qs, { headers: { Authorization: `Bearer ${tok}` } });
        check(`G ${name}`, r.status === 400, `status ${r.status}`);
    }
    const sub = await fetch(`${EDGE}/.well-known/mercure/subscriptions`, { headers: { Authorization: `Bearer ${tok}` } });
    check('G subscriptions API', sub.status === 404, `status ${sub.status}`);
    const pub = await fetch(HUB, { method: 'POST', headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'topic=/u/x&data=1' });
    check('G publish via edge', pub.status === 403 || pub.status === 405, `status ${pub.status}`);
    const accessAsHub = await fetch(HUB + query, { headers: { Authorization: `Bearer ${JWT}` } });
    check('G access JWT as hub token', accessAsHub.status === 401, `status ${accessAsHub.status}`);
    const appCookie = await fetch(HUB + query, { headers: { Cookie: `jwt_token=${tok}` } });
    check('G hub token in jwt_token cookie', appCookie.status === 401, `status ${appCookie.status} (nginx forwards only the hub cookie)`);

    // D. heartbeat (hub: heartbeat 30s)
    const hb = await waitFor(() => s.comments.find((c) => c > t0), 36000);
    check('D1 heartbeat', !!hb, hb ? `first heartbeat ${Math.round((hb - s.t0) / 1000)} s after connect, connection still open` : 'no heartbeat in 36 s');

    s.close();
    const fails = results.filter((r) => r.status === 'FAIL').length;
    console.log(`\n${results.filter((r) => r.status === 'PASS').length} PASS, ${fails} FAIL, ${results.filter((r) => r.status === 'INFO').length} INFO`);
    process.exit(fails ? 1 : 0);
}

if (!JWT || !INSTANCE) { console.error('JWT and INSTANCE are required'); process.exit(2); }
main().catch((e) => { console.error(e); process.exit(2); });
