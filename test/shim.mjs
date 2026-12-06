// ブラウザ側の窓口（public/cloud.js）を、手元の部屋に2人分つないで確かめる
// 使い方：node test/shim.mjs localhost:8787
const host = process.argv[2] || 'localhost:8787';
const store = new Map();
globalThis.window = globalThis;
globalThis.location = { protocol: 'http:', host, reload: () => {} };
const ev = new EventTarget();
globalThis.addEventListener = ev.addEventListener.bind(ev);
globalThis.document = { visibilityState: 'visible', addEventListener: () => {} };
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) };

const accts = []; // 作ったテスト用のID（最後に消す）
async function load(tag) {
  await import(`../public/cloud.js?${tag}`);
  const c = window.claude; delete window.claude;
  if (!c?.use) throw new Error('window.claude.use がありません');
  accts.push({ acct: window.machiAcct, aid: 't_' + tag + Date.now().toString(36), pass: 'shim-' + crypto.randomUUID() });
  return c;
}
const until = (fn, ms, what) => new Promise((res, rej) => {
  const t0 = Date.now();
  const iv = setInterval(() => { const v = fn(); if (v) { clearInterval(iv); res(v); } else if (Date.now() - t0 > ms) { clearInterval(iv); rej(new Error(what + ' になりません')); } }, 50);
});

try {
  const A = await load('a'); store.clear(); const B = await load('b');
  const [da, db, ra, rb, ua, ub] = await Promise.all([A.use('db'), B.use('db'), A.use('room'), B.use('room'), A.use('user'), B.use('user')]);
  const [ida, idb] = [await ua.id(), await ub.id()];
  if (!ida || ida === idb) throw new Error('本人の番号が正しくありません');
  if ((await ua.can('data.write')) !== true) throw new Error('can が true ではありません');
  await new Promise((r) => setTimeout(r, 500)); // つながるのを待つ
  for (const a of accts) await a.acct.make(a.aid, a.pass, { nick: 'テスト', col: '#888888' }); // IDは必須

  let seenB = [];
  const unsub = db.collection('events').orderBy('at', 'desc').limit(200).onSnapshot((s) => { seenB = s.docs.map((d) => ({ id: d.id, ...d.data() })); });
  if (typeof unsub !== 'function') throw new Error('onSnapshot が購読をやめる関数を返しません');

  let seenA = null;
  da.collection('events').onSnapshot((s) => { seenA = s.docs; });
  await until(() => seenA && seenB.length >= 0 && seenA, 3000, 'A がつながった状態');
  await new Promise((r) => setTimeout(r, 300));
  const title = '窓口テスト' + Date.now();
  const { id } = await da.collection('events').add({ place: 'goro', title, at: Date.now(), notify: false });
  await until(() => seenB.some((e) => e.id === id && e.title === title), 3000, 'B に予定が届く状態');

  await da.doc('events/' + id).update({ title: title + '改' });
  const g = await db.collection('events').doc(id).get();
  if (!g.exists || g.data().title !== title + '改') throw new Error('update / get が正しくありません');

  let rejected = false;
  await da.doc('events/' + 'x'.repeat(81)).set({}).catch(() => { rejected = true; });
  if (!rejected) throw new Error('断られた書き込みが失敗になりません');

  let peersB = null;
  rb.onPeers((ch) => { peersB = ch.peers; }, () => {});
  await ra.presence({ nick: 'A', x: 2, y: 3 });
  await rb.presence({ nick: 'B', x: 1, y: 1 });
  await until(() => peersB && peersB.some((p) => p.presence?.nick === 'A' && p.kind === 'viewer' && !p.sameTab) && peersB.some((p) => p.presence?.nick === 'B' && p.sameTab), 3000, 'B に A が見え、自分が sameTab の状態');

  await da.doc('events/' + id).delete();
  await until(() => !seenB.some((e) => e.id === id), 3000, '削除が B に届く状態');
  console.log('SHIM OK');
} catch (e) {
  console.error('SHIM NG:', e.message);
  process.exitCode = 1;
} finally {
  for (const a of accts) {
    await a.acct.remove(a.aid, a.pass).catch((e) => { if (!/違います/.test(e.message)) { console.error('テスト用ID ' + a.aid + ' を消せませんでした:', e.message); process.exitCode = 1; } });
  }
  process.exit(process.exitCode || 0);
}
