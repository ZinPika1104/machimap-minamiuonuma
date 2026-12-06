// 通知の流れを手元の部屋で確かめる。使い方：node test/push-e2e.mjs localhost:8787 <ADMIN_KEY>
// にせの送り先（fcm.googleapis.com の存在しない宛先）を使うので、送信は相手に断られ、購読が片付くところまで確かめる
const [host = 'localhost:8787', key] = process.argv.slice(2);
if (!key) { console.error('ADMIN_KEY を指定してください'); process.exit(1); }
const admin = (body) => fetch(`http://${host}/admin`, { method: 'POST', headers: { 'x-admin-key': key }, body: JSON.stringify(body) }).then((r) => r.json());
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let rid = 0;
function client(uid) {
  const ws = new WebSocket(`ws://${host}/ws`);
  const pend = new Map();
  ws.addEventListener('message', (e) => { let m; try { m = JSON.parse(e.data); } catch { return; } if (pend.has(m.rid)) { pend.get(m.rid)(m); pend.delete(m.rid); } });
  const open = new Promise((r) => ws.addEventListener('open', () => { ws.send(JSON.stringify({ t: 'hello', uid })); r(); }));
  const req = (m) => new Promise((res) => { const id = ++rid; pend.set(id, res); ws.send(JSON.stringify({ ...m, rid: id })); });
  // IDは必須なので、テスト用のIDを作る（最後に運営用の操作で消す）
  const aid = 't_' + Math.random().toString(36).slice(2, 12);
  const ready = open.then(() => req({ t: 'acct-make', aid, pass: 'push-e2e-' + aid })).then((m) => { if (m.t !== 'ok') throw new Error('テスト用IDを作れません ' + m.msg); made.acct.push(aid); });
  return { ws, open: ready, req };
}
const fakeSub = (n) => ({ endpoint: `https://fcm.googleapis.com/fcm/send/machimap-test-${Date.now()}-${n}`, keys: { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' } });
const check = (ok, what) => { if (!ok) throw new Error('NG: ' + what); console.log('OK:', what); };

const made = []; made.acct = [];
try {
  const key0 = await fetch(`http://${host}/push-key`).then((r) => r.text());
  check(/^B[A-Za-z0-9_-]{86}$/.test(key0), '/push-key が公開鍵を返す');
  await admin({ op: 'push-pause', paused: false });
  const s0 = await admin({ op: 'push-status' });
  check(s0.ready === true && s0.paused === false, '鍵が読めていて、停止していない');

  const A = client('push-e2e-a-' + Date.now()), B = client('push-e2e-b-' + Date.now());
  await Promise.all([A.open, B.open]);
  check((await A.req({ t: 'push-sub', sub: { ...fakeSub(0), endpoint: 'https://evil.example/x' } })).t === 'err', '知らない送り先は断る');
  check((await A.req({ t: 'push-sub', sub: fakeSub('a') })).t === 'ok', 'A が通知を申し込める');
  const subB = fakeSub('b');
  check((await B.req({ t: 'push-sub', sub: subB })).t === 'ok', 'B が通知を申し込める');
  check((await B.req({ t: 'push-sub', sub: subB })).t === 'ok', '同じ機械の申し込み直しも ok');
  const bad = { ...fakeSub('bad'), keys: { p256dh: 'B' + 'A'.repeat(86), auth: 'BTBZMqHH6r4Tts7J_aSIgg' } };
  check((await B.req({ t: 'push-sub', sub: bad })).t === 'ok', '形だけ正しい壊れた鍵も登録はされる');
  const s1 = await admin({ op: 'push-status' });
  check(s1.subs === s0.subs + 3, '同じ機械は1台と数える');

  const r = await A.req({ t: 'add', col: 'events', v: { place: 'goro', title: '通知テスト', when: '1/1', nick: 'テスト', at: Date.now() } });
  check(r.t === 'ok', '予定を立てられる'); made.push(r.id);
  const s2 = await admin({ op: 'push-status' });
  check(s2.today === s1.today + 1, '通知の記録が1つ増える');
  const r2 = await A.req({ t: 'add', col: 'events', v: { place: 'goro', title: '通知テスト2', at: Date.now() } });
  check(r2.t === 'ok', '1時間以内の2つ目の予定も保存はされる'); made.push(r2.id);
  check((await admin({ op: 'push-status' })).today === s2.today, '1時間以内の2つ目は通知しない');

  // にせの宛先は断られる（404 など）ので、送信のあと B の購読が片付く
  let s3;
  for (let i = 0; i < 40; i++) { await sleep(500); s3 = await admin({ op: 'push-status' }); if (s3.queued === 0 && s3.subs <= s0.subs + 1) break; }
  console.log('  最後の送信結果:', JSON.stringify(s3.last));
  check(s3.queued === 0, '送信待ちがなくなる');
  check(s3.subs >= 1 && s3.subs <= s0.subs + 1, '断られた宛先・壊れた鍵の宛先は片付き、立てた本人の分は残る');
  check(s3.last && s3.last.status !== 0, '送り先と通信できた');

  const r4 = await B.req({ t: 'add', col: 'events', v: { place: 'goro', title: '通知テスト4', at: Date.now(), notify: false } });
  made.push(r4.id);
  check(r4.t === 'ok' && (await admin({ op: 'push-status' })).today === s3.today, '試験用の予定（notify:false）は通知しない');
  await admin({ op: 'push-pause', paused: true });
  const C = client('push-e2e-c-' + Date.now()); await C.open;
  const r3 = await C.req({ t: 'add', col: 'events', v: { place: 'goro', title: '通知テスト3', at: Date.now() } });
  made.push(r3.id);
  const s4 = await admin({ op: 'push-status' });
  check(s4.paused && s4.queued === 0 && s4.today === s3.today, '停止中は通知を積まない');
  await admin({ op: 'push-pause', paused: false });
  check((await A.req({ t: 'push-unsub', endpoint: fakeSub('a').endpoint })).t === 'ok', 'やめる操作は ok');
  for (const c of [A, B, C]) c.ws.close();
  console.log('ぜんぶ通過');
} catch (e) {
  console.error(e.message); process.exitCode = 1;
} finally {
  for (const id of made) await admin({ op: 'del', col: 'events', id });
  for (const aid of made.acct) await admin({ op: 'delacct', aid });
  process.exit(process.exitCode || 0); // 途中で失敗しても、開いたままの接続で止まらない
}
