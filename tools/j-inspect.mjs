import fs from 'node:fs';
const d = 'data/dsh-pkg-js/_fsyyft-ai_dsh-feishu-bridge/js';
for (const f of ['dist__bridge.js']) {
  const t = fs.readFileSync(d + '/' + f, 'utf8');
  for (const pat of [/writeFile\s*\(/g, /appendFile\s*\(/g, /rename\s*\(/g, /mkdir\s*\(/g]) {
    let m;
    let n = 0;
    while ((m = pat.exec(t)) !== null) {
      console.log(f, m.index, JSON.stringify(t.slice(Math.max(0, m.index - 220), m.index + 180)));
      if (++n > 3) break;
    }
  }
}
