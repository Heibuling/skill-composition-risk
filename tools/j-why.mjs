import fs from 'node:fs';
const norm = s => String(s).replace(/[@/\\:*?"<>|]/g, '_');
const pkg = process.argv[2];
let dir = null;
for (const r of ['data/dsh-pkg-js', 'data/dsh-tarballs']) {
  const d = r + '/' + norm(pkg) + '/js';
  if (fs.existsSync(d)) { dir = d; break; }
}
const files = fs.readdirSync(dir).map(f => ({ name: f, text: fs.readFileSync(dir + '/' + f, 'utf8') }));
const { extractFromJs } = await import('./dsh-js-extract.mjs');
const r = extractFromJs(files, { crossFile: true });
console.log(pkg, 'writes', r.writes.length, 'withPath', r.stats.writes.withPath);
for (const w of r.writes) {
  if (!w.path) console.log(`  NULL ${w.file}:${w.line} [${w.provenance}] ${w.raw}  ${w.helperOf ? 'helperOf=' + w.helperOf : ''}`);
}
// 统计：本包内 this.xxx( 的调用有多少（wrapper 调用被 (?<![\w$.]) 排除掉了）
let thisCalls = 0;
for (const f of files) thisCalls += (f.text.match(/this\.[A-Za-z_$][\w$]*\s*\(/g) || []).length;
console.log('this.x() 调用数:', thisCalls);