import { describe, it, expect } from 'vitest';
import { b64u, unb64u, encrypt, vapidHeader, publicKeyOf, allowedEndpoint } from '../src/webpush.js';

// RFC 8291 付録A の見本値
const V = {
  plain: 'When I grow up, I want to be a watermelon',
  asPriv: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
  asPub: 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
  uaPub: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
  salt: 'DGv6ra1nlYgDCS1FRnbzlw',
  auth: 'BTBZMqHH6r4Tts7J_aSIgg',
  body: 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
};
const jwkFrom = (priv, pub) => { const p = unb64u(pub); return { kty: 'EC', crv: 'P-256', d: priv, x: b64u(p.slice(1, 33)), y: b64u(p.slice(33)) }; };

describe('encrypt（RFC 8291 の暗号化）', () => {
  it('見本値と同じ本文になる', async () => {
    const jwk = jwkFrom(V.asPriv, V.asPub);
    const privateKey = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    const publicKey = await crypto.subtle.importKey('raw', unb64u(V.asPub), { name: 'ECDH', namedCurve: 'P-256' }, true, []);
    const out = await encrypt(new TextEncoder().encode(V.plain), V.uaPub, V.auth, { salt: unb64u(V.salt), asKeys: { privateKey, publicKey } });
    expect(b64u(out)).toBe(V.body);
  });
  it('ふだんは毎回ちがう本文になる', async () => {
    const a = await encrypt(new TextEncoder().encode('x'), V.uaPub, V.auth);
    const b = await encrypt(new TextEncoder().encode('x'), V.uaPub, V.auth);
    expect(b64u(a)).not.toBe(b64u(b));
  });
});

describe('vapidHeader（送り主の証明）', () => {
  it('公開鍵で署名を確かめられ、aud・exp・sub が正しい', async () => {
    const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const jwk = await crypto.subtle.exportKey('jwk', kp.privateKey);
    const now = 1_765_000_000_000;
    const h = await vapidHeader('https://fcm.googleapis.com/fcm/send/abc', jwk, 'https://example.workers.dev', now);
    const m = h.match(/^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/);
    expect(m).toBeTruthy();
    expect(m[4]).toBe(publicKeyOf(jwk));
    const claims = JSON.parse(new TextDecoder().decode(unb64u(m[2])));
    expect(claims).toEqual({ aud: 'https://fcm.googleapis.com', exp: Math.floor(now / 1000) + 12 * 3600, sub: 'https://example.workers.dev' });
    const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, kp.publicKey, unb64u(m[3]), new TextEncoder().encode(m[1] + '.' + m[2]));
    expect(ok).toBe(true);
  });
});

describe('allowedEndpoint（送ってよい相手）', () => {
  it('ブラウザの通知の窓口だけを通す', () => {
    for (const ok of ['https://fcm.googleapis.com/fcm/send/x', 'https://web.push.apple.com/abc', 'https://updates.push.services.mozilla.com/wpush/v2/x', 'https://wns2-par02p.notify.windows.com/w/?token=x']) expect(allowedEndpoint(ok)).toBe(true);
    for (const bad of ['http://fcm.googleapis.com/x', 'https://evil.com/fcm.googleapis.com', 'https://fcm.googleapis.com.evil.com/x', 'https://fcm.googleapis.com:8443/x', 'https://push.apple.com.evil.com/', 'nope', null, 'https://fcm.googleapis.com/' + 'a'.repeat(1000)]) expect(allowedEndpoint(bad)).toBe(false);
  });
});
