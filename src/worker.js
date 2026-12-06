// 振り分け：/ws → 街の部屋、/health → 起動時刻、/push-key → 通知の公開鍵、/admin → 運営用（合言葉が必要）、それ以外 → マップのページ
export { Town } from './town.js';
import { keyMatches } from './rules.js';
import { publicKeyOf } from './webpush.js';

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const town = () => env.TOWN.get(env.TOWN.idFromName('main'));
    if (url.pathname === '/ws') return town().fetch(req);
    // 部屋の起動時刻だけを返す（合言葉なしで見られる。中身のデータは返さない）
    if (url.pathname === '/health') return town().fetch(new Request(url.origin + '/health'));
    // 通知の公開鍵（ブラウザが通知を申し込むときに使う）。鍵がなければ 404
    if (url.pathname === '/push-key') {
      let key = '';
      try { key = publicKeyOf(JSON.parse(env.VAPID_PRIVATE)); } catch { /* 未設定 */ }
      return key ? new Response(key, { headers: { 'content-type': 'text/plain', 'cache-control': 'no-store' } }) : new Response('not set', { status: 404 });
    }
    if (url.pathname === '/admin') {
      const key = req.headers.get('x-admin-key') || '';
      if (req.method !== 'POST' || !keyMatches(key, env.ADMIN_KEY)) return new Response('Forbidden', { status: 403 });
      const body = await req.text();
      const res = await town().fetch(new Request(req.url, { method: 'POST', body }));
      // 巻き戻しの予約ができたら、部屋を再起動して巻き戻しを完了させる
      if (res.ok && JSON.parse(body || '{}').op === 'restore') {
        try { await town().fetch(new Request(req.url, { method: 'POST', body: '{"op":"reboot"}' })); } catch { /* 再起動で切れるのが正常 */ }
      }
      return res;
    }
    return env.ASSETS.fetch(req);
  },
};
