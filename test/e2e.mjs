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
try {
  const A = client('A'), B = client('B');
  await Promise.all([A.open, B.open]);
  A.send({ t: 'hello', uid: 'e2e-a' }); B.send({ t: 'hello', uid: 'e2e-b' });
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

  A.ws.close(); B.ws.close();
  console.log('E2E OK', ok.id);
  process.exit(0);
} catch (e) {
  console.error('E2E NG:', e.message);
  process.exit(1);
}
