import fs from 'node:fs';
import { extractFromJs } from './dsh-js-extract.mjs';
const norm = s => String(s).replace(/[@/\\:*?"<>|]/g, '_');
const roots = ['data/dsh-pkg-js', 'data/dsh-tarballs'];
function loadJs(pkg) {
  for (const r of roots) {
    const d = r + '/' + norm(pkg) + '/js';
    if (fs.existsSync(d)) return fs.readdirSync(d).map(f => ({ name: f, text: fs.readFileSync(d + '/' + f, 'utf8') }));
  }
  return null;
}
const ABS = p => /^(?:~|\$[A-Za-z_]|\/|[A-Za-z]:\/)/.test(p);
const sigs = JSON.parse(fs.readFileSync('eval/i-signatures.json', 'utf8')).signatures.filter(s => s.capabilities.includes('fs-write') && !s.error);
let abs = 0, rel = 0, nullp = 0, tot = 0;
const pkAbs = new Set();
for (const s of sigs) {
  const files = loadJs(s.npm);
  if (!files) continue;
  const r = extractFromJs(files, { crossFile: true });
  for (const w of r.writes) {
    tot++;
    if (!w.path) { nullp++; continue; }
    if (ABS(w.path)) { abs++; pkAbs.add(s.npm); } else rel++;
  }
}
console.log(`26 包基准：写点 ${tot} null ${nullp} 绝对 ${abs} 相对 ${rel}  有绝对路径的包 ${pkAbs.size}`);