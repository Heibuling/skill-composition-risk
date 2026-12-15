import fs from 'node:fs';
const sig = JSON.parse(fs.readFileSync('eval/j-signatures.json', 'utf8'));
const ABS = p => /^(?:~|\$[A-Za-z_]|\/|[A-Za-z]:\/)/.test(p);
let absPts = 0, relPts = 0, nullPts = 0, total = 0;
const pkAbs = new Set(), pkAny = new Set();
for (const s of sig.signatures) {
  if (s.error) continue;
  let has = false;
  for (const w of s.writes) {
    total++;
    if (!w.path) { nullPts++; continue; }
    has = true;
    if (ABS(w.path)) { absPts++; pkAbs.add(s.npm); } else relPts++;
  }
  if (has) pkAny.add(s.npm);
}
console.log(`写点 ${total}  null ${nullPts}`);
console.log(`绝对/半绝对路径 ${absPts} (${(absPts / total * 100).toFixed(1)}%)  包内相对路径 ${relPts} (${(relPts / total * 100).toFixed(1)}%)`);
console.log(`有 ≥1 绝对写路径的包 ${pkAbs.size}/${sig.meta.withJs} = ${(pkAbs.size / sig.meta.withJs * 100).toFixed(1)}%`);
console.log(`有 ≥1 写路径（含相对）的包 ${pkAny.size}/${sig.meta.withJs} = ${(pkAny.size / sig.meta.withJs * 100).toFixed(1)}%`);