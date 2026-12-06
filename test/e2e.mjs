// 2人分つないで確かめるテスト。使い方：node test/e2e.mjs ws://localhost:8787/ws
const url = process.argv[2];
if (!url) { console.error('つなぎ先のURLを指定してください'); process.exit(1); }

function client(name) {
  const ws = new WebSocket(url);
  const inbox = [];
  const waiters = [];
  ws.addEventListener('message', (e) => {
    let m; try { m = JSON.parse(e.data); } catch { return; }
    inbox.push(m);
    for (const w of [...waiters]) if (w.pred(m)) { waiters.splice(waiters.indexOf(w), 1); w.res(m); }
  });
  const open = new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', () => rej(new Error(name + ' つながりません'))); });
  return {
    ws, open, inbox,
    send: (m) => ws.send(typeof m === 'string' ? m : JSON.stringify(m)),
    wait(pred, ms = 2000, what = '') {
      const hit = inbox.find(pred); if (hit) return Promise.resolve(hit);
      return new Promise((res, rej) => {
        const w = { pred, res }; waiters.push(w);
        setTimeout(() => { const i = waiters.indexOf(w); if (i >= 0) { waiters.splice(i, 1); rej(new Error(`${name}: ${what} が届きません`)); } }, ms);
      });
    },
  };
}

const title = 'テスト' + Date.now();
// IDは必須なので、テストのあいだだけ使うIDを作り、最後に消す
const tag = Date.now().toString(36), PASS = 'e2e-' + crypto.randomUUID();
const ids = { A: 't_a' + tag, B: 't_b' + tag };
let A, B;
try {
  A = client('A'); B = client('B'); const N = client('N');
  await Promise.all([A.open, B.open, N.open]);
  A.send({ t: 'hello', uid: 'e2e-a-' + tag }); B.send({ t: 'hello', uid: 'e2e-b-' + tag }); N.send({ t: 'hello', uid: 'e2e-n-' + tag });
  N.send({ t: 'add', col: 'events', v: { place: 'goro', title, at: 1, notify: false }, rid: 9 });
  const no = await N.wait((m) => m.rid === 9, 2000, 'IDなしの add の返事');
  if (no.t !== 'err' || !no.msg.includes('ID')) throw new Error('IDのない機械が予定を立てられました');
  N.ws.close();
  A.send({ t: 'acct-make', aid: ids.A, pass: PASS, rid: 7 }); B.send({ t: 'acct-make', aid: ids.B, pass: PASS, rid: 8 });
  for (const [c, r] of [[A, 7], [B, 8]]) { const m = await c.wait((x) => x.rid === r, 15000, 'テスト用IDの作成'); if (m.t !== 'ok') throw new Error('テスト用IDを作れません ' + m.msg); }
  A.send({ t: 'sub', col: 'events' }); B.send({ t: 'sub', col: 'events' });
  await B.wait((m) => m.t === 'snap' && m.col === 'events', 2000, '最初の snap');

  A.send({ t: 'add', col: 'events', v: { place: 'goro', title, at: 1, notify: false }, rid: 1 });
  const ok = await A.wait((m) => m.t === 'ok' && m.rid === 1, 2000, 'add の ok');
  await B.wait((m) => m.t === 'snap' && m.col === 'events' && m.docs.some((d) => d.v.title === title), 2000, '追加した予定');

  A.send({ t: 'pres', p: { nick: 'A', x: 1, y: 1 } });
  await B.wait((m) => m.t === 'peers' && m.peers.some((p) => p.presence?.nick === 'A'), 2000, 'A の在室');

  B.send({ t: 'set', col: 'secrets', id: 'x', v: {}, rid: 2 });
  await B.wait((m) => m.t === 'err' && m.rid === 2, 2000, '知らない種類への err');

  B.send('ping');
  const pong = await new Promise((res) => { const f = (e) => { if (e.data === 'pong') { B.ws.removeEventListener('message', f); res(true); } }; B.ws.addEventListener('message', f); setTimeout(() => res(false), 2000); });
  if (!pong) throw new Error('ping に pong が返りません');

  B.send('not json');
  await new Promise((r) => setTimeout(r, 300));
  if (B.ws.readyState !== WebSocket.OPEN) throw new Error('壊れたデータで接続が切れました');
  B.send({ t: 'get', col: 'events', id: ok.id, rid: 3 });
  const got = await B.wait((m) => m.t === 'ok' && m.rid === 3, 2000, 'get の ok');
  if (!got.exists || got.v.title !== title) throw new Error('get で予定が読めません');

  // 後片付け：テストで足した予定を消す（公開版に残さない）
  A.send({ t: 'del', col: 'events', id: ok.id, rid: 4 });
  await A.wait((m) => m.t === 'ok' && m.rid === 4, 2000, '後片付けの ok');

  console.log('E2E OK', ok.id);
} catch (e) {
  console.error('E2E NG:', e.message);
  process.exitCode = 1;
} finally {
  // 後片付け：テスト用のIDを消す（公開版に残さない）
  for (const [c, k, r] of [[A, 'A', 21], [B, 'B', 22]]) {
    try { c.send({ t: 'acct-del', aid: ids[k], pass: PASS, rid: r }); const m = await c.wait((x) => x.rid === r, 15000, 'テスト用IDの削除'); if (m.t !== 'ok') throw new Error(m.msg); }
    catch (e) { console.error('テスト用ID ' + ids[k] + ' を消せませんでした:', e.message); process.exitCode = 1; }
  }
  process.exit(process.exitCode || 0);
}
