import fs from 'node:fs';
const norm = s => String(s).replace(/[@/\\:*?"<>|]/g, '_');
const pkg = process.argv[2];
let js = null;
for (const root of ['data/dsh-pkg-js', 'data/dsh-tarballs']) {
  const d = root + '/' + norm(pkg) + '/js';
  if (fs.existsSync(d)) { js = d; break; }
}
if (!js) { console.log('no js', pkg); process.exit(0); }
const pats = process.argv.slice(3);
for (const f of fs.readdirSync(js)) {
  const t = fs.readFileSync(js + '/' + f, 'utf8');
  for (const pat of pats) {
    const re = new RegExp(pat, 'g');
    let m, c = 0;
    while ((m = re.exec(t)) !== null && c < 8) {
      console.log(`\n== ${f} @${m.index} ${JSON.stringify(t.slice(Math.max(0, m.index - 180), m.index + 260))}`);
      c++;
    }
  }
}
