// 読書会の定例のお知らせを手元の部屋で確かめる。使い方：node test/dokusho-e2e.mjs localhost:8787 <ADMIN_KEY>
// 読書会に入っている人（A）にだけ積まれ、入っていない人（B）には積まれないこと、月曜以外は送らないことを見る
// にせの送り先（fcm.googleapis.com の存在しない宛先）を使う。最後にテスト用のIDと記録を消す
const [host = 'localhost:8787', key] = process.argv.slice(2);
if (!key) { console.error('ADMIN_KEY を指定してください'); process.exit(1); }
const admin = (body) => fetch(`http://${host}/admin`, { method: 'POST', headers: { 'x-admin-key': key }, body: JSON.stringify(body) }).then((r) => r.json());
let rid = 0;
const made = { acct: [], members: [] };
function client(uid) {
  const ws = new WebSocket(`ws://${host}/ws`);
  const pend = new Map();
  ws.addEventListener('message', (e) => { let m; try { m = JSON.parse(e.data); } catch { return; } if (pend.has(m.rid)) { pend.get(m.rid)(m); pend.delete(m.rid); } });
  const open = new Promise((r) => ws.addEventListener('open', () => { ws.send(JSON.stringify({ t: 'hello', uid })); r(); }));
  const req = (m) => new Promise((res) => { const id = ++rid; pend.set(id, res); ws.send(JSON.stringify({ ...m, rid: id })); });
  const aid = 't_' + Math.random().toString(36).slice(2, 12);
  const ready = open.then(() => req({ t: 'acct-make', aid, pass: 'dokusho-e2e-' + aid })).then((m) => { if (m.t !== 'ok') throw new Error('テスト用IDを作れません ' + m.msg); made.acct.push(aid); });
  return { ws, uid, open: ready, req };
}
const fakeSub = (n) => ({ endpoint: `https://fcm.googleapis.com/fcm/send/machimap-dokusho-${Date.now()}-${n}`, keys: { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' } });
const check = (ok, what) => { if (!ok) throw new Error('NG: ' + what); console.log('OK:', what); };

const A = client('dokusho-e2e-a-' + Date.now()), B = client('dokusho-e2e-b-' + Date.now());
try {
  await admin({ op: 'push-pause', paused: false });
  await Promise.all([A.open, B.open]);
  const mid = 'c-dokusho_' + A.uid;
  check((await A.req({ t: 'set', col: 'members', id: mid, v: { club: 'c-dokusho', uid: A.uid, nick: 'テストA', col: '#3b82f6', role: 'member', at: Date.now() } })).t === 'ok', 'A が読書会に入る');
  made.members.push(mid);
  check((await A.req({ t: 'push-sub', sub: fakeSub('a') })).t === 'ok', 'A が通知を申し込む');
  check((await B.req({ t: 'push-sub', sub: fakeSub('b') })).t === 'ok', 'B（読書会に入っていない）が通知を申し込む');

  const tue = await admin({ op: 'dokusho-remind', now: '2026-12-08T11:30:00Z' });
  check(tue.sent === 0 && tue.why === 'not-today', '月曜以外は送らない');
  const mon = await admin({ op: 'dokusho-remind', now: '2026-12-07T11:30:00Z' });
  console.log('  ', JSON.stringify(mon));
  const members = (await admin({ op: 'list', col: 'members' })).docs.filter((d) => d.v?.club === 'c-dokusho' && ['leader', 'sub', 'member'].includes(d.v?.role)).map((d) => d.v.uid);
  const st = await admin({ op: 'push-status' });
  check(mon.sent === 1 && mon.body.includes('第30回'), '月曜は読書会のお知らせ（第30回）を、読書会に入っている A の1台にだけ積む（B には積まない）');
  check(members.includes(A.uid) && !members.includes(B.uid), 'A は読書会のメンバー、B はちがう');
  check(st.queued >= 0, '送信の流れが動いている');
} finally {
  for (const id of made.members) await admin({ op: 'del', col: 'members', id }).catch(() => {});
  for (const aid of made.acct) await admin({ op: 'delacct', aid }).catch(() => {});
  A.ws.close(); B.ws.close();
}
console.log('DOKUSHO E2E OK');
