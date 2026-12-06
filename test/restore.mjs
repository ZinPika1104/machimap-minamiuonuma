// 運営用の「巻き戻し」を確かめる。使い方：node test/restore.mjs http://localhost:8787 <ADMIN_KEY>
const [base, key] = process.argv.slice(2);
const admin = (body) => fetch(base + '/admin', { method: 'POST', headers: { 'x-admin-key': key, 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, j: await r.json().catch(() => null) }));
const health = () => fetch(base + '/health').then((r) => r.json()).then((j) => j.bootAt).catch(() => null);
const log = (...a) => console.log('  ・', ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const testIds = [];
function addEvent(title) {
  return new Promise((res, rej) => {
    const ws = new WebSocket(base.replace(/^http/, 'ws') + '/ws');
    const aid = 't_r' + Date.now().toString(36); // IDは必須なので、テスト用のIDを作る（最後に消す）
    ws.onopen = () => { ws.send(JSON.stringify({ t: 'hello', uid: 'restore-' + aid })); ws.send(JSON.stringify({ t: 'acct-make', aid, pass: 'restore-' + crypto.randomUUID(), rid: 0 })); };
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.rid === 0) { if (m.t !== 'ok') return rej(new Error(m.msg)); testIds.push(aid); ws.send(JSON.stringify({ t: 'add', col: 'events', v: { place: 'goro', title, at: 1, notify: false }, rid: 1 })); }
      if (m.rid === 1) { ws.close(); m.t === 'ok' ? res(m.id) : rej(new Error(m.msg)); }
    };
    setTimeout(() => rej(new Error('add が返りません')), 3000);
  });
}
try {
  const title = '巻き戻しテスト' + Date.now();
  const boot0 = await health();
  log('部屋の起動時刻（はじめ）', boot0 && new Date(boot0).toLocaleString('ja-JP'));
  const id = await addEvent(title);
  log('予定を追加', id);
  await sleep(3000);
  const st = (await admin({ op: 'status' })).j; // 追加したあとの位置を記録する
  log('追加後の状態', JSON.stringify(st), '手元との時計のずれ(ms)', st.now - Date.now());
  const at = st.now;
  await sleep(3000);
  const del = await admin({ op: 'del', col: 'events', id });
  if (del.status !== 200) throw new Error('del できません ' + del.status);
  log('予定を削除、削除後の状態', JSON.stringify((await admin({ op: 'status', at })).j), '← forAt は追加後の時刻から選ばれる位置');
  const r = await admin({ op: 'restore', bookmark: st.current });
  if (r.status !== 200) throw new Error('restore できません ' + r.status + ' ' + JSON.stringify(r.j));
  log('巻き戻しの返事', JSON.stringify(r.j));
  let back = false;
  for (let i = 0; i < 30 && !back; i++) { // 再起動を待つ（最大30秒）
    await sleep(1000);
    const list = await admin({ op: 'list', col: 'events' }).catch(() => null);
    back = !!list?.j?.docs?.some((d) => d.id === id);
  }
  const boot1 = await health();
  log('部屋の起動時刻（おわり）', boot1 && new Date(boot1).toLocaleString('ja-JP'), boot1 !== boot0 ? '→ 再起動した' : '→ 再起動していない');
  log('おわりの状態', JSON.stringify((await admin({ op: 'status' })).j));
  // 後片付け：テストで足した予定はすべて消す
  const all = await admin({ op: 'list', col: 'events' });
  for (const d of all.j?.docs || []) if (String(d.v?.title || '').startsWith('巻き戻しテスト')) await admin({ op: 'del', col: 'events', id: d.id });
  for (const aid of testIds) await admin({ op: 'delacct', aid });
  if (!back) throw new Error('消した予定が戻っていません（テストの予定は片付けました）');
  console.log('RESTORE OK（テストの予定は片付けました）');
  process.exit(0);
} catch (e) { console.error('RESTORE NG:', e.message); process.exit(1); }
