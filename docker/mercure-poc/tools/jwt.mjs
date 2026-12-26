// PoC L1: throwaway keys and Mercure 1.x access tokens (ES256), no npm dependencies.
// `node jwt.mjs keygen <dir>` writes:
//   <dir>/private/*.key.pem  (client/publisher side only)
//   <dir>/hub/*.pub.pem      (mounted read-only into the hub)
//   <dir>/jwks/*.json        (served by the internal nginx listener)
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const ISS = process.env.POC_ISS ?? 'https://auth.mydashboard.internal';
export const AUD = process.env.POC_AUD ?? 'https://app.mydashboard.local/.well-known/mercure';
export const DETAIL_TYPE = 'https://mercure.rocks/authorization-detail';

const b64u = (buf) => Buffer.from(buf).toString('base64url');

export function sign(payload, { key, kid, alg = 'ES256', typ = 'at+jwt', secret } = {}) {
    const header = { alg, typ };
    if (kid) header.kid = kid;
    const input = `${b64u(JSON.stringify(header))}.${b64u(JSON.stringify(payload))}`;
    let sig;
    if (alg === 'ES256') {
        sig = crypto.sign('sha256', Buffer.from(input), { key, dsaEncoding: 'ieee-p1363' });
    } else if (alg === 'HS256') {
        sig = crypto.createHmac('sha256', secret).update(input).digest();
    } else if (alg === 'none') {
        sig = Buffer.alloc(0);
    } else {
        throw new Error(`alg ${alg}`);
    }
    return `${input}.${b64u(sig)}`;
}

export function claims({ sub = 'U', actions, topics, ttl = 600, iss = ISS, aud = AUD, noExp = false, extra = {} }) {
    const now = Math.floor(Date.now() / 1000);
    const c = {
        iss,
        aud,
        sub,
        iat: now,
        jti: crypto.randomUUID(),
        authorization_details: [{ type: DETAIL_TYPE, actions, topics }],
        ...extra,
    };
    if (!noExp) c.exp = now + ttl;
    return c;
}

function jwk(pubPem, kid) {
    const j = crypto.createPublicKey(pubPem).export({ format: 'jwk' });
    return { ...j, kid, use: 'sig', alg: 'ES256' };
}

function keygen(dir) {
    for (const d of ['private', 'hub', 'jwks']) fs.mkdirSync(path.join(dir, d), { recursive: true });
    const pairs = {};
    for (const name of ['sub-k1', 'sub-k2', 'publisher', 'foreign']) {
        const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
        pairs[name] = {
            priv: privateKey.export({ type: 'pkcs8', format: 'pem' }),
            pub: publicKey.export({ type: 'spki', format: 'pem' }),
        };
        fs.writeFileSync(path.join(dir, 'private', `${name}.key.pem`), pairs[name].priv, { mode: 0o600 });
        fs.writeFileSync(path.join(dir, 'private', `${name}.pub.pem`), pairs[name].pub);
    }
    fs.writeFileSync(path.join(dir, 'hub', 'subscriber.pub.pem'), pairs['sub-k1'].pub);
    fs.writeFileSync(path.join(dir, 'hub', 'publisher.pub.pem'), pairs.publisher.pub);
    const k1 = jwk(pairs['sub-k1'].pub, 'k1');
    const k2 = jwk(pairs['sub-k2'].pub, 'k2');
    const w = (n, keys) => fs.writeFileSync(path.join(dir, 'jwks', n), JSON.stringify({ keys }));
    w('jwks-k1.json', [k1]);
    w('jwks-k1k2.json', [k1, k2]);
    w('jwks-k2.json', [k2]);
    w('jwks.json', [k1]);
    // HMAC secret only to prove HS256 is refused by the hub.
    fs.writeFileSync(path.join(dir, 'private', 'hs.secret'), crypto.randomBytes(32).toString('hex'));
    console.log(`keys written to ${dir} (values not printed)`);
}

if (process.argv[1]?.endsWith('jwt.mjs') && process.argv[2] === 'keygen') {
    keygen(process.argv[3]);
}
