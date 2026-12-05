// 振り分け：/ws → 街の部屋、/admin → 運営用（合言葉が必要）、それ以外 → マップのページ
export { Town } from './town.js';

function sameKey(a, b) {
  const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b);
  if (x.length !== y.length) return false;
  let d = 0;
  for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i];
  return d === 0;
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const town = () => env.TOWN.get(env.TOWN.idFromName('main'));
    if (url.pathname === '/ws') return town().fetch(req);
    if (url.pathname === '/admin') {
      const key = req.headers.get('x-admin-key') || '';
      if (req.method !== 'POST' || !env.ADMIN_KEY || !sameKey(key, env.ADMIN_KEY)) return new Response('Forbidden', { status: 403 });
      return town().fetch(req);
    }
    return env.ASSETS.fetch(req);
  },
};
