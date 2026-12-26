// PoC L1 runner: `node poc.mjs <section...>` (sections: explore p1 p2 p3 grants auth cors lei p4 p4src p4wc hb p6).
// Runs inside the `client` container: EDGE = through nginx (as browsers/apps), HUB_* = direct (publisher side).
// Prints PASS/FAIL/INFO lines; tokens and keys are never printed.
import fs from 'node:fs';
import { sign, claims, ISS, AUD } from './jwt.mjs';

const EDGE = process.env.EDGE ?? 'http://nginx:8080';
const HUB = 'http://mercure:8080/.well-known/mercure';
const HUB_SHORT = 'http://mercure-short:8080/.well-known/mercure';
const HUB_JWKS = 'http://mercure-jwks:8080/.well-known/mercure';
const K = (n) => fs.readFileSync(`/keys/${n}`, 'utf8');
const KEYS = { k1: K('sub-k1.key.pem'), k2: K('sub-k2.key.pem'), pub: K('publisher.key.pem'), foreign: K('foreign.key.pem'), hs: K('hs.secret') };

const results = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function report(kind, id, msg, extra) {
    results.push({ kind, id, msg, extra });
    console.log(`${kind.padEnd(4)} ${id}: ${msg}${extra !== undefined ? ' ' + JSON.stringify(extra) : ''}`);
}
const check = (id, ok, msg, extra) => report(ok ? 'PASS' : 'FAIL', id, msg, extra);
const info = (id, msg, extra) => report('INFO', id, msg, extra);

// ── tokens ───────────────────────────────────────────────────
const T = (match, match_type) => (match_type ? { match, match_type } : { match });
function subToken({ sub = 'U', topics = [T('/i/A/u/U'), T('/u/U')], ttl = 600, key = 'k1', kid, ...o } = {}) {
    return sign(claims({ sub, actions: ['subscribe'], topics, ttl, ...o }), { key: KEYS[key], kid, alg: o.alg, typ: o.typ, secret: KEYS.hs });
}
function pubToken({ topics = [T('/i/*', 'urlpattern'), T('/u/*', 'urlpattern')], ttl = 60, ...o } = {}) {
    return sign(claims({ sub: 'publisher', actions: ['publish'], topics, ttl, ...o }), { key: KEYS.pub, alg: o.alg, typ: o.typ, secret: KEYS.hs });
}

// ── SSE client (fetch + streaming parser, like the planned desktop client) ──
async function sse(url, { token, cookie, headers = {}, timeoutMs } = {}) {
    const ctrl = new AbortController();
    const h = { Accept: 'text/event-stream', ...headers };
    if (token) h.Authorization = `Bearer ${token}`;
    if (cookie) h.Cookie = cookie;
    const s = { url, t0: Date.now(), events: [], comments: [], closedAt: null, close: () => ctrl.abort() };
    let res;
    try {
        res = await fetch(url, { headers: h, signal: ctrl.signal });
    } catch (e) {
        s.status = 0; s.error = String(e.cause?.code ?? e); s.closedAt = Date.now(); s.done = Promise.resolve();
        return s;
    }
    s.status = res.status;
    s.headers = Object.fromEntries(res.headers);
    if (res.status !== 200) {
        s.body = (await res.text().catch(() => '')).slice(0, 300);
        s.closedAt = Date.now(); s.done = Promise.resolve();
        return s;
    }
    if (timeoutMs) setTimeout(() => ctrl.abort(), timeoutMs);
    s.done = (async () => {
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        let buf = '';
        try {
            for (;;) {
                const { value, done } = await reader.read();
                if (done) break;
                buf += dec.decode(value, { stream: true });
                // Line-based SSE parsing: a comment (`:` heartbeat) is a single line, an event ends at a blank line.
                let i;
                while ((i = buf.indexOf('\n')) >= 0) {
                    const line = buf.slice(0, i); buf = buf.slice(i + 1);
                    if (line.startsWith(':')) { s.comments.push(Date.now()); continue; }
                    if (line === '') {
                        if (s.cur) { s.events.push(s.cur); s.cur = null; }
                        continue;
                    }
                    s.cur ??= { t: Date.now() };
                    const [k, ...rest] = line.split(':');
                    const v = rest.join(':').replace(/^ /, '');
                    s.cur[k] = s.cur[k] ? s.cur[k] + '\n' + v : v;
                }
            }
            s.end = 'eof';
        } catch (e) {
            s.end = e.name;
        }
        s.closedAt = Date.now();
    })();
    return s;
}

async function publish(hub, token, { topics, data = '{"v":1}', priv = true, id, extraHeaders = {}, cookie } = {}) {
    const body = new URLSearchParams();
    for (const t of topics) body.append('topic', t);
    body.append('data', data);
    if (priv) body.append('private', 'on');
    if (id) body.append('id', id);
    const headers = { 'Content-Type': 'application/x-www-form-urlencoded', ...extraHeaders };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (cookie) headers.Cookie = cookie;
    const r = await fetch(hub, { method: 'POST', headers, body });
    return { status: r.status, body: (await r.text()).slice(0, 200), www: r.headers.get('www-authenticate') };
}

const q = (params) => '?' + params.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
const edge = (path = '/.well-known/mercure') => `${EDGE}${path}`;

// ── sections ─────────────────────────────────────────────────
const sections = {};

sections.explore = async () => {
    const tok = subToken();
    for (const [name, url] of [
        ['match exact', edge() + q([['match', '/i/A/u/U']])],
        ['topic= (0.x)', edge() + q([['topic', '/i/A/u/U']])],
        ['match=*', edge() + q([['match', '*']])],
        ['match_urlpattern relative', edge() + q([['match_urlpattern', '/i/:i/u/:u']])],
        ['match_urlpattern absolute', edge() + q([['match_urlpattern', 'https://x.test/i/:i/u/:u']])],
        ['no match param', edge()],
    ]) {
        const s = await sse(url, { token: tok, timeoutMs: 800 });
        await s.done;
        info('explore', `${name} -> ${s.status}`, s.status === 200 ? { ct: s.headers['content-type'], xab: s.headers['x-accel-buffering'], cc: s.headers['cache-control'] } : s.body);
    }
    const p = await publish(HUB, pubToken(), { topics: ['/i/A/u/U'] });
    info('explore', `publish relative topic /i/A/u/U with urlpattern grant /i/* -> ${p.status}`, p.body);
};

sections.p1 = async () => {
    // exp +30 s on the production-like hub (write_timeout 600 s), through nginx.
    const ttl = 30;
    const tok = subToken({ ttl });
    const expAt = (Math.floor(Date.now() / 1000) + ttl) * 1000;
    const a = await sse(edge() + q([['match', '/i/A/u/U']]), { token: tok });
    // write_timeout 20 s hub, token valid 300 s.
    const b = await sse(edge('/short/.well-known/mercure') + q([['match', '/i/A/u/U']]), { token: subToken({ ttl: 300 }) });
    // cookie variant of the exp test (web).
    const cookieTok = subToken({ ttl });
    const c = await sse(edge() + q([['match', '/i/A/u/U']]), { cookie: `__Secure-mercure_access_token=${cookieTok}` });
    info('P1', `streams opened`, { exp_bearer: a.status, short: b.status, exp_cookie: c.status });
    await Promise.race([Promise.all([a.done, b.done, c.done]), sleep(45000)]);
    const d = (s) => (s.closedAt ? s.closedAt - expAt : null);
    check('P1-exp-bearer', a.status === 200 && a.closedAt && a.closedAt <= expAt + 1500, `closed ${d(a)} ms relative to exp (end=${a.end}, events=${a.events.length})`, a.events.map((e) => e.event ?? 'message'));
    check('P1-exp-cookie', c.status === 200 && c.closedAt && c.closedAt <= expAt + 1500, `closed ${d(c)} ms relative to exp (end=${c.end})`);
    const bl = b.closedAt ? b.closedAt - b.t0 : null;
    check('P1-write_timeout', b.status === 200 && bl !== null && bl >= 10500 && bl <= 15500, `write_timeout 20s hub (expected 0.8..1.0 x 20 s minus dispatch_timeout 5 s = 11..15 s) closed after ${bl} ms (end=${b.end}, heartbeats=${b.comments.length})`);
    // expired / no-exp tokens
    for (const [name, t] of [['expired', subToken({ ttl: -5 })], ['no exp', subToken({ noExp: true })]]) {
        const s = await sse(edge() + q([['match', '/i/A/u/U']]), { token: t, timeoutMs: 500 });
        await s.done;
        check(`P1-${name}`, s.status === 401, `${name} token -> ${s.status}`, s.headers?.['www-authenticate']);
    }
};

sections.p2 = async () => {
    const tokU = subToken({ sub: 'U', topics: [T('/i/A/u/U'), T('/u/U')] });
    const subs = {
        'match=*': await sse(edge() + q([['match', '*']]), { token: tokU }),
        'match=/i/A/u/V': await sse(edge() + q([['match', '/i/A/u/V']]), { token: tokU }),
        'match=/i/A/u/U': await sse(edge() + q([['match', '/i/A/u/U']]), { token: tokU }),
    };
    // token with a wildcard grant: shows why SR-L01 forbids it.
    const wild = await sse(edge() + q([['match', '*']]), { token: subToken({ sub: 'W', topics: [T('*')] }) });
    const anon = await sse(edge() + q([['match', '*']]), { timeoutMs: 500 });
    await anon.done;
    check('P2-anonymous', anon.status === 401, `no token -> ${anon.status}`, anon.headers?.['www-authenticate']);
    for (const [k, s] of Object.entries(subs)) info('P2', `${k} -> ${s.status}`, s.status !== 200 ? s.body : undefined);
    await sleep(300);
    const pt = pubToken();
    const pubs = [
        ['priv /i/A/u/V', { topics: ['/i/A/u/V'], id: 'p-AV' }],
        ['priv /i/B/u/U', { topics: ['/i/B/u/U'], id: 'p-BU' }],
        ['priv /i/A/perm/users.view', { topics: ['/i/A/perm/users.view'], id: 'p-perm' }],
        ['PUBLIC /i/A/u/V', { topics: ['/i/A/u/V'], id: 'pub-AV', priv: false }],
        ['priv multi [/i/A/u/V,/i/A/u/U]', { topics: ['/i/A/u/V', '/i/A/u/U'], id: 'p-multi' }],
        ['priv /i/A/u/U (control)', { topics: ['/i/A/u/U'], id: 'p-AU' }],
    ];
    for (const [n, o] of pubs) {
        const r = await publish(HUB, pt, o);
        info('P2', `publish ${n} -> ${r.status}`);
    }
    await sleep(1000);
    for (const s of [...Object.values(subs), wild]) s.close();
    const ids = (s) => s.events.map((e) => e.id);
    const star = ids(subs['match=*']);
    check('P2-no-foreign-private', !star.some((i) => ['p-AV', 'p-BU', 'p-perm'].includes(i)), `U with match=* got ids ${JSON.stringify(star)}`);
    check('P2-public-leaks', star.includes('pub-AV'), `public update reached U (expected leak => SR-L08 mandatory): ${star.includes('pub-AV')}`);
    check('P2-own-private', star.includes('p-AU') && star.includes('p-multi'), `own private + multi-topic delivered`);
    info('P2', `match=/i/A/u/V got ${JSON.stringify(ids(subs['match=/i/A/u/V']))}; match=/i/A/u/U got ${JSON.stringify(ids(subs['match=/i/A/u/U']))}`);
    check('P2-wildcard-grant-sees-all', ['p-AV', 'p-BU', 'p-perm'].every((i) => ids(wild).includes(i)), `token with grant "*" got ${JSON.stringify(ids(wild))}`);
    // multi-topic event: which topic does the subscriber see? (no `topic` in the SSE frame, only data)
    const multi = subs['match=/i/A/u/U'].events.find((e) => e.id === 'p-multi');
    info('P2', 'multi-topic frame as seen by U', multi && { id: multi.id, event: multi.event, data: multi.data });
};

sections.p3 = async () => {
    const tok = subToken();
    const url = (base, extra = []) => base + q([['match', '/i/A/u/U'], ...extra]);
    // token in query, direct to hub (no nginx) and via nginx
    let s = await sse(url(HUB, [['authorization', tok]]), { timeoutMs: 500 }); await s.done;
    check('P3-query-token-hub', s.status !== 200, `hub direct ?authorization= -> ${s.status}`, s.body);
    s = await sse(url(edge(), [['authorization', tok]]), { timeoutMs: 500 }); await s.done;
    check('P3-query-token-nginx', s.status === 400, `nginx ?authorization= -> ${s.status}`);
    s = await sse(url(edge(), [['Authorization', 'x']]), { timeoutMs: 500 }); await s.done;
    check('P3-query-token-nginx-case', s.status === 400, `nginx ?Authorization= -> ${s.status}`);
    // subscriber token cannot publish; publisher token cannot subscribe
    let p = await publish(HUB, tok, { topics: ['/i/A/u/U'] });
    check('P3-sub-cannot-publish', p.status === 401 || p.status === 403, `POST with subscriber token -> ${p.status}`, p.www);
    const subWithPublish = sign(claims({ sub: 'U', actions: ['subscribe', 'publish'], topics: [T('/i/A/u/U')] }), { key: KEYS.k1 });
    p = await publish(HUB, subWithPublish, { topics: ['/i/A/u/U'] });
    check('P3-subkey-publish-action', p.status === 401 || p.status === 403, `POST with subscriber-key token that claims publish -> ${p.status}`, p.www);
    s = await sse(url(edge()), { token: pubToken(), timeoutMs: 500 }); await s.done;
    check('P3-pub-cannot-subscribe', s.status === 401 || s.status === 403, `GET with publisher token -> ${s.status}`, s.headers?.['www-authenticate']);
    // signature / header / claim checks
    const bad = {
        'HS256 (secret)': subToken({ alg: 'HS256' }),
        'alg none': subToken({ alg: 'none' }),
        'foreign key (e.g. app access JWT)': subToken({ key: 'foreign' }),
        'typ JWT instead of at+jwt': subToken({ typ: 'JWT' }),
        'wrong aud': subToken({ aud: 'https://evil.test/.well-known/mercure' }),
        'wrong iss': subToken({ iss: 'https://evil.test' }),
    };
    // A 0.x token (mercure claim) or one without authorization_details connects (200) but has NO grant: see section grants.
    for (const [n, t] of Object.entries(bad)) {
        s = await sse(url(edge()), { token: t, timeoutMs: 500 }); await s.done;
        check(`P3-reject ${n}`, s.status === 401, `-> ${s.status}`);
    }
    // publisher scope: only /i/* and /u/*
    p = await publish(HUB, pubToken(), { topics: ['/x/other'] });
    check('P3-pub-scope', p.status === 403, `publish outside granted pattern -> ${p.status}`, p.www);
    p = await publish(HUB, pubToken({ ttl: -1 }), { topics: ['/i/A/u/U'] });
    check('P3-pub-expired', p.status === 401, `expired publisher JWT -> ${p.status}`);
    // publish over the edge
    for (const m of ['POST', 'PUT', 'DELETE', 'PATCH']) {
        const r = await fetch(edge(), { method: m, headers: { Authorization: `Bearer ${pubToken()}`, 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'topic=%2Fi%2FA%2Fu%2FU&data=x&private=on' });
        check(`P3-edge-${m}`, r.status === 403, `${m} via nginx -> ${r.status}`);
    }
    // publish with the publisher token in a cookie (publish_origins empty)
    p = await publish(HUB, null, { topics: ['/i/A/u/U'], cookie: `__Secure-mercure_access_token=${pubToken()}`, extraHeaders: { Origin: 'https://tauri.localhost' } });
    check('P3-cookie-publish', [400, 401, 403].includes(p.status), `publish with token in cookie -> ${p.status}`);
    // body limit 4 KiB
    p = await publish(HUB, pubToken(), { topics: ['/i/A/u/U'], data: 'x'.repeat(5000) });
    check('P3-body-limit', p.status === 413 || p.status === 400, `5000 B publish -> ${p.status}`);
    // dev features off (direct to hub, as a compromised internal container would see it)
    for (const path of ['/.well-known/mercure/subscriptions', '/.well-known/mercure/subscriptions/exact/%2Fi%2FA%2Fu%2FU', '/.well-known/mercure/debug/', '/.well-known/mercure/ui/', '/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/.well-known/mercure', '/']) {
        const r = await fetch(`http://mercure:8080${path}`, { headers: { Authorization: `Bearer ${subToken({ topics: [T('*')] })}` } });
        const b = (await r.text()).slice(0, 160);
        info('P3-hub-path', `${path} -> ${r.status}`, r.status === 200 ? b : undefined);
    }
    for (const port of [2019, 80, 443]) {
        const r = await fetch(`http://mercure:${port}/config/`).then((x) => x.status, (e) => e.cause?.code ?? String(e));
        check(`P3-admin-${port}`, typeof r !== 'number', `mercure:${port}/config/ -> ${r}`);
    }
    for (const path of ['/.well-known/mercure/subscriptions', '/.well-known/mercure/debug/', '/.well-known/oauth-protected-resource']) {
        const r = await fetch(`${EDGE}${path}`);
        check('P3-edge-path', r.status === 404, `nginx ${path} -> ${r.status}`);
    }
};

sections.auth = async () => {
    // cookie vs bearer through nginx
    const u = edge() + q([['match', '/i/A/u/U']]);
    const valid = subToken();
    const cases = {
        'cookie only (hub cookie)': { cookie: `jwt_token=${subToken({ key: 'foreign' })}; __Secure-mercure_access_token=${valid}; other=1` },
        'jwt_token cookie only': { cookie: `jwt_token=${valid}` },
        'bearer valid + cookie valid': { token: valid, cookie: `__Secure-mercure_access_token=${valid}` },
        'bearer INVALID + cookie valid': { token: subToken({ key: 'foreign' }), cookie: `__Secure-mercure_access_token=${valid}` },
    };
    for (const [n, o] of Object.entries(cases)) {
        const s = await sse(u, { ...o, timeoutMs: 600 }); await s.done;
        info('AUTH', `${n} -> ${s.status}`);
    }
    // what reaches the hub: echo upstream with the same snippet, and a naive proxy for comparison
    const hdrs = {
        Authorization: 'Bearer SUBTOKEN', Cookie: 'jwt_token=APPJWT; __Secure-mercure_access_token=HUBTOK; refresh_token=RT; other=1',
        'X-Instance-Id': 'iid', 'X-Client-Type': 'desktop', 'X-Client-Origin': 'abc12345', 'Last-Event-ID': 'e1', Origin: 'https://tauri.localhost', 'X-Forwarded-For': '6.6.6.6',
    };
    for (const p of ['/echo/.well-known/mercure', '/naive/.well-known/mercure']) {
        const r = await fetch(`${EDGE}${p}?match=x`, { headers: hdrs });
        const j = await r.json();
        info('AUTH-echo', p, j.headers);
        if (p.startsWith('/echo')) {
            check('P5-no-jwt_token-to-hub', !JSON.stringify(j.headers).includes('APPJWT') && !JSON.stringify(j.headers).includes('RT'), 'jwt_token/refresh_token not forwarded');
            check('P5-hub-cookie-forwarded', j.headers.cookie === '__Secure-mercure_access_token=HUBTOK', `cookie at hub = ${j.headers.cookie}`);
            check('P5-no-app-headers', !j.headers['x-instance-id'] && !j.headers['x-client-type'] && !j.headers['x-client-origin'], 'X-Instance-Id/X-Client-Type/X-Client-Origin dropped');
            check('P5-xff-replaced', j.headers['x-forwarded-for'] !== '6.6.6.6' && !j.headers['x-forwarded-for'].includes('6.6.6.6'), `X-Forwarded-For = ${j.headers['x-forwarded-for']}`);
        }
    }
};

sections.grants = async () => {
    // Does a 200 on connect mean a grant? Check delivery of a PRIVATE update for odd tokens and for the cookie.
    const now = Math.floor(Date.now() / 1000);
    const u = edge() + q([['match', '/i/A/u/G']]);
    const toks = {
        'bearer normal': { token: subToken({ topics: [T('/i/A/u/G')] }) },
        'cookie normal': { cookie: `__Secure-mercure_access_token=${subToken({ topics: [T('/i/A/u/G')] })}` },
        'bearer 0.x mercure claim': { token: sign({ iss: ISS, aud: AUD, exp: now + 600, mercure: { subscribe: ['/i/A/u/G'] } }, { key: KEYS.k1 }) },
        'bearer no authorization_details': { token: sign({ iss: ISS, aud: AUD, exp: now + 600, sub: 'X' }, { key: KEYS.k1 }) },
        'bearer subscribe "*" via 0.x claim': { token: sign({ iss: ISS, aud: AUD, exp: now + 600, mercure: { subscribe: ['*'] } }, { key: KEYS.k1 }) },
    };
    const subs = {};
    for (const [n, o] of Object.entries(toks)) subs[n] = await sse(u, o);
    await sleep(300);
    await publish(HUB, pubToken(), { topics: ['/i/A/u/G'], id: 'g-priv' });
    await sleep(600);
    for (const [n, s] of Object.entries(subs)) {
        s.close();
        info('GRANTS', `${n} -> connect ${s.status}, private delivered: ${s.events.some((e) => e.id === 'g-priv')}`, s.status !== 200 ? s.body : undefined);
    }
    // publish with the token in a cookie: body of the refusal
    const p = await publish(HUB, null, { topics: ['/i/A/u/U'], cookie: `__Secure-mercure_access_token=${pubToken()}` });
    info('GRANTS', `publish with token in cookie (no Origin) -> ${p.status} ${p.body}`);
};

sections.cors = async () => {
    for (const origin of ['https://tauri.localhost', 'https://evil.test', 'null']) {
        const r = await fetch(edge() + '?match=%2Fi%2FA%2Fu%2FU', { method: 'OPTIONS', headers: { Origin: origin, 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'authorization' } });
        info('CORS', `preflight Origin ${origin} -> ${r.status}`, { acao: r.headers.get('access-control-allow-origin'), acac: r.headers.get('access-control-allow-credentials'), acah: r.headers.get('access-control-allow-headers'), acam: r.headers.get('access-control-allow-methods') });
        const s = await sse(edge() + '?match=%2Fi%2FA%2Fu%2FU', { token: subToken(), headers: { Origin: origin }, timeoutMs: 500 }); await s.done;
        info('CORS', `GET Origin ${origin} -> ${s.status}`, { acao: s.headers?.['access-control-allow-origin'], acac: s.headers?.['access-control-allow-credentials'] });
    }
};

// P4b (D-L14): does the hub's "per token" limit count the raw token, or the subject (`sub`) / `jti`?
// 3 tokens of one `sub` (distinct jti), 3 streams each = 9 streams; per-sub counting would refuse streams 6..9.
sections.p4b = async () => {
    const toks = [subToken({ sub: 'B' }), subToken({ sub: 'B' }), subToken({ sub: 'B' })];
    const streams = [];
    for (const tok of toks) for (let i = 0; i < 3; i++) streams.push(await sse(edge() + '?match=%2Fi%2FA%2Fu%2FU', { token: tok }));
    const st = streams.map((s) => s.status);
    info('P4b', `3 tokens x 3 streams, same sub: ${JSON.stringify(st)}`);
    check('P4b-per-raw-token', st.every((s) => s === 200), st.every((s) => s === 200) ? 'limit counts the raw token, NOT the sub: auth must cap valid tokens per user (D-L14)' : 'limit counts per sub/jti');
    // 6 streams on ONE token still hit the per-token limit (control).
    const one = subToken({ sub: 'C' });
    const six = [];
    for (let i = 0; i < 6; i++) six.push(await sse(edge() + '?match=%2Fi%2FA%2Fu%2FU', { token: one }));
    check('P4b-control', six[5].status === 429, `same token x6: ${JSON.stringify(six.map((s) => s.status))}`);
    [...streams, ...six].forEach((s) => s.close());
};

sections.p4 = async () => {
    // 6 streams, same token
    const tok = subToken({ sub: 'L' });
    const streams = [];
    for (let i = 0; i < 6; i++) streams.push(await sse(edge() + '?match=%2Fi%2FA%2Fu%2FU', { token: tok }));
    check('P4-per-token', streams.slice(0, 5).every((s) => s.status === 200) && streams[5].status === 429, `statuses ${streams.map((s) => s.status)}`, streams[5].body);
    streams.forEach((s) => s.close());
    await sleep(500);
    // 20 distinct tokens from one IP through nginx: per-source limit of the hub (source = nginx unless trusted proxies)
    const many = [];
    for (let i = 0; i < 20; i++) many.push(await sse(edge() + '?match=%2Fi%2FA%2Fu%2FU', { token: subToken({ sub: `S${i}` }) }));
    info('P4', `20 distinct tokens via nginx: ${JSON.stringify(many.map((s) => s.status))}`);
    const n21 = await sse(edge() + '?match=%2Fi%2FA%2Fu%2FU', { token: subToken({ sub: 'S21' }), timeoutMs: 500 }); await n21.done;
    info('P4', `21st from same IP -> ${n21.status}`, n21.body?.slice(0, 120));
    // host curl (different source IP) is run by the shell while these are open
    fs.writeFileSync('/jwks/host-token.tmp', subToken({ sub: 'HOST', ttl: 120 }));
    console.log('HOLDING 20 streams for 25 s (run host check now)');
    await sleep(25000);
    many.forEach((s) => s.close());
    fs.rmSync('/jwks/host-token.tmp', { force: true });
    await sleep(500);
    // connect rate limit: 40 quick connects
    const codes = [];
    for (let i = 0; i < 40; i++) {
        const s = await sse(edge() + '?match=%2Fi%2FA%2Fu%2FU', { token: subToken({ sub: `R${i}` }), timeoutMs: 50 });
        await s.done; codes.push(s.status);
    }
    const c429 = codes.filter((c) => c === 429).length;
    check('P4-limit_req', c429 > 0, `40 rapid connects: ${codes.filter((c) => c === 200).length}x200, ${c429}x429`);
};

sections.p4src = async () => {
    // Per-source limit of the hub (20), direct connection: 21 distinct tokens from one IP.
    const st = [];
    for (let i = 0; i < 21; i++) st.push(await sse(`${HUB}?match=%2Fi%2FA%2Fu%2FU`, { token: subToken({ sub: `D${i}` }) }));
    check('P4-per-source', st.slice(0, 20).every((s) => s.status === 200) && st[20].status === 429, `statuses ${JSON.stringify(st.map((s) => s.status))}`, st[20].body);
    st.forEach((s) => s.close());
};

sections.p4wc = async () => {
    // nginx with worker_connections=64 (POC_WORKER_CONNECTIONS), /nolimit/ location, hub without limits.
    const n = Number(process.env.N ?? 40);
    const st = [];
    for (let i = 0; i < n; i++) st.push(await sse(edge('/nolimit/.well-known/mercure') + '?match=%2Fi%2FA%2Fu%2FU', { token: subToken({ sub: `W${i}` }) }));
    const ok = st.filter((s) => s.status === 200).length;
    info('P4-wc', `${n} streams requested: ${ok} open, others ${JSON.stringify(st.filter((s) => s.status !== 200).map((s) => s.status || s.error))}`);
    const api = [];
    for (let i = 0; i < 5; i++) {
        const t0 = Date.now();
        const r = await fetch(`${EDGE}/api-sim`, { signal: AbortSignal.timeout(5000) }).then((x) => x.status, (e) => e.cause?.code ?? e.name);
        api.push(`${r}/${Date.now() - t0}ms`);
    }
    info('P4-wc', `API probe while streams open: ${api.join(', ')}`);
    st.forEach((s) => s.close());
    await sleep(1000);
    const r = await fetch(`${EDGE}/api-sim`).then((x) => x.status, (e) => e.cause?.code ?? e.name);
    info('P4-wc', `API after closing streams: ${r}`);
};

sections.hb = async () => {
    // heartbeat 30 s vs proxy_read_timeout 90 s, latency with/without buffering
    const tok = subToken({ sub: 'H', topics: [T('/i/A/u/H')] });
    const a = await sse(edge() + '?match=%2Fi%2FA%2Fu%2FH', { token: tok });
    const b = await sse(edge('/buffered/.well-known/mercure') + '?match=%2Fi%2FA%2Fu%2FH', { token: subToken({ sub: 'H', topics: [T('/i/A/u/H')] }) });
    info('HB', 'response headers via nginx', a.headers);
    await sleep(500);
    const lat = [];
    for (let i = 0; i < 5; i++) {
        const t = Date.now();
        await publish(HUB, pubToken(), { topics: ['/i/A/u/H'], id: `lat-${i}` });
        await sleep(300);
        const ea = a.events.find((e) => e.id === `lat-${i}`); const eb = b.events.find((e) => e.id === `lat-${i}`);
        lat.push([ea ? ea.t - t : null, eb ? eb.t - t : null]);
    }
    info('HB', 'publish->receive ms [prod snippet, proxy_buffering on]', lat);
    await sleep(100000);
    const hbA = a.comments.map((t) => Math.round((t - a.t0) / 1000));
    check('HB-alive-100s', a.closedAt === null, `stream alive after 100 s: ${a.closedAt === null}; heartbeat comments at s ${JSON.stringify(hbA)}`);
    a.close(); b.close();
};

sections.lei = async () => {
    const tok = subToken({ sub: 'E', topics: [T('/i/A/u/E')] });
    const r1 = await publish(HUB, pubToken(), { topics: ['/i/A/u/E'], id: 'lei-1' });
    const r2 = await publish(HUB, pubToken(), { topics: ['/i/A/u/E'], id: 'lei-2' });
    info('LEI', `published lei-1/lei-2: ${r1.status}/${r2.status} body=${r1.body}`);
    const variants = {
        'Last-Event-ID header lei-1': { headers: { 'Last-Event-ID': 'lei-1' } },
        'last_event_id=earliest': { qs: [['last_event_id', 'earliest']] },
        'none': {},
    };
    for (const [n, v] of Object.entries(variants)) {
        const s = await sse(edge() + q([['match', '/i/A/u/E'], ...(v.qs ?? [])]), { token: tok, headers: v.headers });
        await sleep(400);
        await publish(HUB, pubToken(), { topics: ['/i/A/u/E'], id: `lei-after-${n.length}` });
        await sleep(400);
        s.close();
        info('LEI', `${n} -> ${s.status}, Mercure-Last-Event-ID=${s.headers?.['mercure-last-event-id']}, ids=${JSON.stringify(s.events.map((e) => e.id))}`);
    }
    const auto = await publish(HUB, pubToken(), { topics: ['/i/A/u/E'] });
    info('LEI', `publish without id -> hub-generated id format: ${auto.body}`);
};

sections.p6 = async () => {
    const JW = '/jwks/jwks.json';
    const set = (n) => fs.copyFileSync(`/jwks/${n}`, JW);
    const url = edge('/jwks/.well-known/mercure') + '?match=%2Fi%2FA%2Fu%2FU';
    const tryTok = async (key, kid) => { const s = await sse(url, { token: subToken({ key, kid }), timeoutMs: 300 }); await s.done; return s.status; };
    set('jwks-k1.json');
    await sleep(1000);
    info('P6', `k1 with kid=k1 -> ${await tryTok('k1', 'k1')}; k1 without kid -> ${await tryTok('k1')}; k2 kid=k2 -> ${await tryTok('k2', 'k2')}`);
    const longA = await sse(url, { token: subToken({ key: 'k1', kid: 'k1', ttl: 600 }) });
    info('P6', `long stream A (k1) -> ${longA.status}`);
    set('jwks-k1k2.json');
    let t0 = Date.now(); let st;
    for (;;) { st = await tryTok('k2', 'k2'); if (st === 200 || Date.now() - t0 > 400000) break; await sleep(5000); }
    check('P6-new-kid-picked-up', st === 200, `k2 accepted after ${Date.now() - t0} ms (status ${st})`);
    const longB = await sse(url, { token: subToken({ key: 'k2', kid: 'k2', ttl: 600 }) });
    set('jwks-k2.json');
    t0 = Date.now();
    for (;;) { st = await tryTok('k1', 'k1'); if (st !== 200 || Date.now() - t0 > 400000) break; await sleep(5000); }
    info('P6', `k1 rejected after removal: ${Date.now() - t0} ms (status ${st})`);
    // A stream ends at exp / write_timeout anyway (0.8..1.0 x 600 s minus 5 s): only an earlier close counts as a rotation effect.
    const aOk = longA.closedAt === null || longA.closedAt - longA.t0 >= 470000;
    check('P6-existing-streams-survive', aOk && longB.closedAt === null, `stream A (k1) lived ${longA.closedAt ? Math.round((longA.closedAt - longA.t0) / 1000) + ' s (exp/write_timeout)' : 'open'}, stream B (k2) open=${longB.closedAt === null}`);
    // JWKS endpoint down
    fs.rmSync(JW);
    await sleep(2000);
    info('P6', `JWKS 404: k2 -> ${await tryTok('k2', 'k2')}; streams still open A=${longA.closedAt === null} B=${longB.closedAt === null}`);
    set('jwks-k1.json');
    longA.close(); longB.close();
};

const wanted = process.argv.slice(2);
for (const s of wanted) {
    console.log(`\n=== ${s} ===`);
    await sections[s]();
}
const fails = results.filter((r) => r.kind === 'FAIL').length;
console.log(`\nSUMMARY: ${results.filter((r) => r.kind === 'PASS').length} PASS, ${fails} FAIL, ${results.filter((r) => r.kind === 'INFO').length} INFO`);
process.exit(0);
