// ブラウザのプッシュ通知を送る（外部ライブラリなし。Cloudflareに最初からある暗号の機能だけを使う）
// 暗号化：RFC 8291（aes128gcm, RFC 8188）／送り主の証明：RFC 8292（VAPID, ES256）
const te = new TextEncoder();
const subtle = crypto.subtle;

export function b64u(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = '';
  for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function unb64u(str) {
  const s = String(str).replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(s + '='.repeat((4 - (s.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
const cat = (...arrs) => {
  const out = new Uint8Array(arrs.reduce((n, a) => n + a.length, 0));
  let o = 0;
  for (const a of arrs) { out.set(a, o); o += a.length; }
  return out;
};

async function hkdf(salt, ikm, info, len) {
  const key = await subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, len * 8));
}

/** 公開鍵（65バイト）から、公開鍵だけのJWKを作る */
function pubJwk(raw) {
  return { kty: 'EC', crv: 'P-256', x: b64u(raw.slice(1, 33)), y: b64u(raw.slice(33, 65)), ext: true };
}

/** 秘密鍵のJWKから、公開鍵（65バイトの b64u）を作る */
export function publicKeyOf(jwk) {
  return b64u(cat(new Uint8Array([4]), unb64u(jwk.x), unb64u(jwk.y)));
}

/**
 * 通知の中身を暗号化する。opts.salt・opts.asKeys は試験用（ふだんは毎回ランダム）
 * @returns {Promise<Uint8Array>} そのまま送る本文
 */
export async function encrypt(plain, p256dh, auth, opts = {}) {
  const uaPub = unb64u(p256dh);
  const authSecret = unb64u(auth);
  const salt = opts.salt || crypto.getRandomValues(new Uint8Array(16));
  const as = opts.asKeys || (await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']));
  const asPub = new Uint8Array(await subtle.exportKey('raw', as.publicKey));
  const uaKey = await subtle.importKey('jwk', pubJwk(uaPub), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await subtle.deriveBits({ name: 'ECDH', public: uaKey }, as.privateKey, 256));
  const ikm = await hkdf(authSecret, shared, cat(te.encode('WebPush: info\0'), uaPub, asPub), 32);
  const cek = await hkdf(salt, ikm, te.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, te.encode('Content-Encoding: nonce\0'), 12);
  const key = await subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const ct = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, cat(plain, new Uint8Array([2]))));
  const rs = new Uint8Array([0, 0, 16, 0]); // 4096
  return cat(salt, rs, new Uint8Array([asPub.length]), asPub, ct);
}

/** 送り主の証明（Authorization ヘッダーの値） */
export async function vapidHeader(endpoint, jwk, subject, now = Date.now()) {
  const header = b64u(te.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64u(te.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject })));
  const key = await subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y, d: jwk.d }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = new Uint8Array(await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, te.encode(header + '.' + claims)));
  return `vapid t=${header}.${claims}.${b64u(sig)}, k=${publicKeyOf(jwk)}`;
}

// 送ってよい相手（ブラウザのプッシュ通知の窓口）だけに限る
const HOSTS = [/^fcm\.googleapis\.com$/, /^([a-z0-9-]+\.)*push\.apple\.com$/, /^([a-z0-9-]+\.)*push\.services\.mozilla\.com$/, /^([a-z0-9-]+\.)*notify\.windows\.com$/];
export function allowedEndpoint(url) {
  if (typeof url !== 'string' || url.length > 1000) return false;
  let u;
  try { u = new URL(url); } catch { return false; }
  return u.protocol === 'https:' && !u.port && !u.username && HOSTS.some((r) => r.test(u.hostname));
}

/** 1台に送る。返り値は相手の返事の番号（201など）。通信できなければ 0 */
export async function sendPush(sub, payload, jwk, subject) {
  const body = await encrypt(te.encode(JSON.stringify(payload)), sub.p256dh, sub.auth);
  try {
    const res = await fetch(sub.endpoint, {
      method: 'POST',
      headers: {
        Authorization: await vapidHeader(sub.endpoint, jwk, subject),
        'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream',
        TTL: '86400',
        Urgency: 'normal',
      },
      body,
    });
    return res.status;
  } catch {
    return 0;
  }
}
