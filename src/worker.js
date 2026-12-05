// 振り分け：/ws → 街の部屋、/admin → 運営用（合言葉が必要）、それ以外 → マップのページ
export { Town } from './town.js';
import { keyMatches } from './rules.js';

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const town = () => env.TOWN.get(env.TOWN.idFromName('main'));
    if (url.pathname === '/ws') return town().fetch(req);
    if (url.pathname === '/admin') {
      const key = req.headers.get('x-admin-key') || '';
      if (req.method !== 'POST' || !keyMatches(key, env.ADMIN_KEY)) return new Response('Forbidden', { status: 403 });
      return town().fetch(req);
    }
    return env.ASSETS.fetch(req);
  },
};
