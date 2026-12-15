import fs from 'node:fs';
import { extractFromJs } from '../tools/dsh-js-extract.mjs';
const norm = s => String(s).replace(/[@/\\:*?"<>|]/g, '_');
const sigs = JSON.parse(fs.readFileSync('eval/i-signatures.json', 'utf8')).signatures.filter(s => s.capabilities.includes('fs-write') && !s.error);
const rows = [];
for (const s of sigs) {
  let js = null;
  for (const root of ['data/dsh-pkg-js', 'data/dsh-tarballs']) {
    const d = root + '/' + norm(s.npm) + '/js';
    if (fs.existsSync(d)) { js = d; break; }
  }
  if (!js) continue;
  const files = fs.readdirSync(js).map(f => ({ name: f, text: fs.readFileSync(js + '/' + f, 'utf8') }));
  const r = extractFromJs(files);
  for (const w of r.writes) if (!w.path) rows.push({ pkg: s.npm, ...w });
}
console.log('null path writes:', rows.length);
const byPkg = {};
for (const r of rows) byPkg[r.pkg] = (byPkg[r.pkg] || 0) + 1;
console.log(byPkg);
for (const r of rows.slice(0, Number(process.argv[2] || 60))) {
  console.log(`\n${r.pkg} | ${r.file}:${r.line} | ${r.provenance} | raw=${r.raw}`);
  console.log('   ' + r.snippet.slice(0, 180));
}
