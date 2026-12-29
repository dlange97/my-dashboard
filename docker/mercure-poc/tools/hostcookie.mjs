// D-L13 check: does the hub accept a `__Host-` cookie name? Direct to the hub given in HUB (no nginx).
import fs from 'node:fs';
import { sign, claims } from './jwt.mjs';
const HUB = process.env.HUB ?? 'http://hubprod:8080/.well-known/mercure';
const key = fs.readFileSync('/keys/sub-k1.key.pem', 'utf8');
const tok = sign(claims({ sub: 'H', actions: ['subscribe'], topics: [{ match: '/u/H' }], ttl: 600 }), { key });
const ac = new AbortController();
for (const [name, cookie] of [['__Host- cookie', `__Host-mercure_access_token=${tok}`], ['default-name cookie', `mercureAuthorization=${tok}`], ['dev-name cookie', `mercure_access_token=${tok}`], ['no cookie', '']]) {
    const c = new AbortController();
    const headers = { Accept: 'text/event-stream' };
    if (cookie) headers.Cookie = cookie;
    const r = await fetch(`${HUB}?match=${encodeURIComponent('/u/H')}`, { headers, signal: c.signal }).catch((e) => ({ status: e.message }));
    console.log(`${name}: ${r.status}`);
    c.abort();
}
const h = await fetch(HUB.replace('/.well-known/mercure', '/healthz')); console.log(`healthz: ${h.status}`);
const sp = await fetch(HUB + '/subscriptions'); console.log(`/subscriptions: ${sp.status}`);
