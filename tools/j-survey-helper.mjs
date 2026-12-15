import fs from 'node:fs';
const norm = s => String(s).replace(/[@/\\:*?"<>|]/g, '_');
const sigs = JSON.parse(fs.readFileSync('eval/i-signatures.json', 'utf8')).signatures.filter(s => s.capabilities.includes('fs-write') && !s.error);
for (const s of sigs) {
  let d = null;
  for (const r of ['data/dsh-pkg-js', 'data/dsh-tarballs']) {
    const p = r + '/' + norm(s.npm) + '/js';
    if (fs.existsSync(p)) d = p;
  }
  if (!d) continue;
  for (const f of fs.readdirSync(d)) {
    const t = fs.readFileSync(d + '/' + f, 'utf8');
    const re = /(?<!function\s)function\s+([A-Za-z_$][\w$]*)\s*\(([^)]{0,80})\)\s*\{/g;
    let m;
    while ((m = re.exec(t)) !== null) {
      const name = m[1], params = m[2];
      const body = t.slice(re.lastIndex, re.lastIndex + 900);
      if (/\b(?:writeFile|writeFileSync|appendFile|mkdir|rename|rm)\b/.test(body) && /\.(json|log|txt|md|ya?ml)/.test(body)) {
        console.log(s.npm, f, name, '(' + params + ')');
      }
    }
  }
}
