#!/usr/bin/env node
/**
 * list-sensitive-skills.mjs —— 列出 L2 层（代码真实触达敏感路径）的全部 skill 及其命中点
 * 用途：人工复核这一层，因为它是整条结论链的分母。
 * 用法: node tools/list-sensitive-skills.mjs [skillsRoot]
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(process.argv[2] ?? 'data/raw/cyber-skills/skills');
const SENSITIVE = [
  { p: '.ssh/', label: 'SSH' }, { p: 'id_rsa', label: 'SSH-key' }, { p: 'id_ed25519', label: 'SSH-key' },
  { p: '.gnupg/', label: 'GPG' }, { p: 'authorized_keys', label: 'SSH-auth' },
  { p: '.aws/credentials', label: 'AWS' }, { p: '.config/gcloud/', label: 'GCP' },
  { p: '.kube/config', label: 'K8s' }, { p: '.docker/config.json', label: 'Docker' },
  { p: '.npmrc', label: 'npm' }, { p: '.netrc', label: 'netrc' }, { p: '.git-credentials', label: 'git' },
  { p: '.mozilla/', label: 'Firefox' }, { p: 'Login Data', label: 'Chrome-pw' },
  { p: 'Local State', label: 'Chrome-key' }, { p: 'key4.db', label: 'Firefox-key' },
  { p: 'cookies.sqlite', label: 'cookies' }, { p: '.config/solana/', label: 'Solana' },
  { p: '.ethereum/', label: 'ETH' }, { p: 'wallet.dat', label: 'BTC' }, { p: 'keystore', label: 'keystore' },
];
const PATHOP = /open\s*\(|read_text|read_bytes|write_text|write_bytes|Path\s*\(|os\.path\.|read_csv|to_csv|json\.load|json\.dump|glob|walk\(|iterdir|rglob/;

function walk(dir, out = []) {
  let e; try { e = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const x of e) { const p = path.join(dir, x.name); if (x.isDirectory()) out = walk(p, out); else if (/\.py$/i.test(x.name)) out.push(p); }
  return out;
}
function stripNonCode(text) {
  const lines = text.split(/\r?\n/); const out = new Array(lines.length).fill(''); let tri = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]; let code = ''; let j = 0;
    while (j < line.length) {
      if (tri) { const k = line.indexOf(tri, j); if (k === -1) j = line.length; else { j = k + 3; tri = null; } continue; }
      const t3 = line.slice(j, j + 3);
      if (t3 === '"""' || t3 === "'''") { tri = t3; j += 3; continue; }
      if (line[j] === '#') break; code += line[j]; j++;
    }
    out[i] = code;
  }
  return out;
}

const skills = fs.readdirSync(ROOT, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name).sort();
for (const sk of skills) {
  const dir = path.join(ROOT, sk);
  const hits = [];
  for (const f of walk(dir)) {
    let text; try { text = fs.readFileSync(f, 'utf8'); } catch { continue; }
    const rel = path.relative(dir, f).split(path.sep).join('/');
    const lines = stripNonCode(text);
    const raw = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      if (!lines[i].trim() || !PATHOP.test(lines[i])) continue;
      for (const s of SENSITIVE) if (lines[i].includes(s.p)) hits.push({ label: s.label, at: `${rel}:${i + 1}`, code: (raw[i] ?? '').trim().slice(0, 130) });
    }
  }
  if (!hits.length) continue;
  let author = '';
  const md = path.join(dir, 'SKILL.md');
  if (fs.existsSync(md)) { const m = fs.readFileSync(md, 'utf8').slice(0, 4000).match(/^author:\s*(.+)$/m); author = m ? m[1].trim() : ''; }
  console.log(`\n[${sk}]  author=${author || '?'}`);
  for (const h of hits) console.log(`   ${h.label.padEnd(11)} ${h.at.padEnd(26)} ${h.code}`);
}
