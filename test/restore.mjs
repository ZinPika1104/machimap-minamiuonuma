// 運営用の「巻き戻し」を確かめる。使い方：node test/restore.mjs http://localhost:8787 <ADMIN_KEY>
const [base, key] = process.argv.slice(2);
const admin = (body) => fetch(base + '/admin', { method: 'POST', headers: { 'x-admin-key': key, 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, j: await r.json().catch(() => null) }));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function addEvent(title) {
  return new Promise((res, rej) => {
    const ws = new WebSocket(base.replace(/^http/, 'ws') + '/ws');
    ws.onopen = () => ws.send(JSON.stringify({ t: 'add', col: 'events', v: { place: 'goro', title, at: 1 }, rid: 1 }));
    ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.rid === 1) { ws.close(); m.t === 'ok' ? res(m.id) : rej(new Error(m.msg)); } };
    setTimeout(() => rej(new Error('add が返りません')), 3000);
  });
}
try {
  const title = '巻き戻しテスト' + Date.now();
  const id = await addEvent(title);
  await sleep(1500);
  const at = Date.now();
  await sleep(1500);
  const del = await admin({ op: 'del', col: 'events', id });
  if (del.status !== 200) throw new Error('del できません ' + del.status);
  const r = await admin({ op: 'restore', at });
  if (r.status !== 200) throw new Error('restore できません ' + r.status + ' ' + JSON.stringify(r.j));
  await sleep(1500);
  const list = await admin({ op: 'list', col: 'events' });
  if (!list.j?.docs?.some((d) => d.id === id)) throw new Error('消した予定が戻っていません');
  console.log('RESTORE OK');
  process.exit(0);
} catch (e) { console.error('RESTORE NG:', e.message); process.exit(1); }
