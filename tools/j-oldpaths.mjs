import fs from 'node:fs';
const sigs = JSON.parse(fs.readFileSync('eval/i-signatures.json', 'utf8')).signatures;
for (const s of sigs) {
  if (!['@aiwayds/dsh-tui-pi', '@herenfor/dsh-tune', 'dsh-claude-code-account'].includes(s.npm)) continue;
  console.log('==', s.npm, 'writes', s.writes.length);
  const seen = new Set();
  for (const w of s.writes) {
    if (!w.path) continue;
    if (seen.has(w.path)) continue;
    seen.add(w.path);
    console.log('   ', w.path, '|', w.provenance, '|', w.file + ':' + w.line, '|', w.snippet.slice(0, 120));
  }
}
