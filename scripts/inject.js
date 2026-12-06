// マップのHTMLに Cloudflare の窓口（cloud.js）と工事中の一覧（works.js）を差し込む
const TAG = '<script src="cloud.js"></script>\n<script src="works.js"></script>';
export function inject(html) {
  if (html.includes(TAG)) return html;
  const i = html.indexOf('<script>');
  if (i < 0) throw new Error('マップの中に <script> が見つかりません');
  return html.slice(0, i) + TAG + '\n' + html.slice(i);
}
