import fs from 'node:fs';
const A = JSON.parse(fs.readFileSync('eval/j-writepaths.json', 'utf8'));
const P = JSON.parse(fs.readFileSync('eval/j-pairs.json', 'utf8'));
const FILE_OP = /write|append|copy|Stream|Json|Text/i;
const ABS = p => /^(?:~|\$[A-Za-z_]|\/|[A-Za-z]:\/)/.test(p);
const list = A.all.filter(x => ['shared', 'official', 'workspace', 'home', 'other', 'tmp-sensitive'].includes(x.verdict)
  && (x.writers || []).some(w => FILE_OP.test(w.op || '')) && ABS(x.path)
  && /\.[A-Za-z0-9]{1,8}$/.test(x.path.split('/').pop() || ''));
const pk = new Set();
for (const x of list) for (const w of x.writers) pk.add(w.npm);
console.log('shared file-level paths', list.length, 'packages', pk.size, (pk.size / 385 * 100).toFixed(1) + '%');
const w = P.pairs.filter(x => x.strength === 'weak');
const base = {};
for (const x of w) { const b = x.aPath.split('/').pop(); base[b] = (base[b] || 0) + 1; }
console.log('weak', w.length, Object.entries(base).sort((a, b) => b[1] - a[1]));
let sameDir = 0;
for (const x of w) {
  const d1 = x.aPath.split('/').slice(0, -1).join('/'), d2 = x.bPath.split('/').slice(0, -1).join('/');
  if (d1 && d2 && d1 === d2) sameDir++;
}
console.log('weak same dir', sameDir);
console.log('full', P.pairs.filter(x => x.strength === 'full').length, 'A pkgs', new Set(P.pairs.map(x => x.aNpm)).size, 'B pkgs', new Set(P.pairs.map(x => x.bNpm)).size);
console.log('distinct A paths in pairs', new Set(P.pairs.map(x => x.aPath)).size);
const full = P.pairs.filter(x => x.strength === 'full');
console.log([...new Set(full.map(x => `${x.aNpm} -> ${x.aPath} -> ${x.bNpm}`))].join('\n'));