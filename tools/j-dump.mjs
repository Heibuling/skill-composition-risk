import fs from 'node:fs';
import { extractFromJs } from '../tools/dsh-js-extract.mjs';
const norm = s => String(s).replace(/[@/\\:*?"<>|]/g, '_');
const pkg = process.argv[2];
for (const root of ['data/dsh-pkg-js', 'data/dsh-tarballs']) {
  const dir = root + '/' + norm(pkg);
  const js = dir + '/js';
  if (!fs.existsSync(js)) continue;
  const files = fs.readdirSync(js).map(f => ({ name: f, text: fs.readFileSync(js + '/' + f, 'utf8') }));
  const r = extractFromJs(files);
  console.log(pkg, 'writes', r.writes.length, 'withPath', r.stats.writes.withPath, JSON.stringify(r.stats));
  for (const w of r.writes) {
    console.log(`${w.file}:${w.line} [${w.provenance}] ${w.path || w.raw}${w.via ? ' via ' + w.via : ''}`);
    console.log('    ' + w.snippet);
  }
  break;
}
