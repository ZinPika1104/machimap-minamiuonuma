// 社長室のマップ（元ファイル）から public/index.html を作る
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { inject } from './inject.js';
const src = fileURLToPath(new URL('../../社長室_2026-12-05_学生まちマップ_試作.html', import.meta.url));
const out = fileURLToPath(new URL('../public/index.html', import.meta.url));
writeFileSync(out, inject(readFileSync(src, 'utf8')));
console.log('作成しました:', out);
