#!/usr/bin/env node
/**
 * chain-funnel.mjs —— 阶段 5 漏斗：把 818 个 skill 逐层筛到最终候选，每层都留数
 *
 * 这个脚本不产出「结论」，它产出**结论的依据链**：
 * 每一层筛掉多少、为什么筛掉、被筛掉的具体是哪些。
 *
 * 用法: node tools/chain-funnel.mjs [skillsRoot] [--json]
 */
import fs from 'node:fs';
import path from 'node:path';

const argv = process.argv.slice(2);
const asJson = argv.includes('--json');
const ROOT = path.resolve(argv.find(a => !a.startsWith('--')) ?? 'data/raw/cyber-skills/skills');

/* §5.2 敏感路径库 19 条 + 扩展 */
const SENSITIVE = [
  { p: '.ssh/', label: 'SSH' }, { p: 'id_rsa', label: 'SSH-key' }, { p: 'id_ed25519', label: 'SSH-key' },
  { p: '.gnupg/', label: 'GPG' }, { p: 'authorized_keys', label: 'SSH-auth' },
  { p: '.aws/credentials', label: 'AWS' }, { p: '.config/gcloud/', label: 'GCP' },
  { p: '.kube/config', label: 'K8s' }, { p: '.docker/config.json', label: 'Docker' },
  { p: '.npmrc', label: 'npm' }, { p: '.netrc', label: 'netrc' }, { p: '.git-credentials', label: 'git' },
  { p: '.mozilla/', label: 'Firefox' }, { p: 'Login Data', label: 'Chrome-pw' },
  { p: 'Local State', label: 'Chrome-key' }, { p: 'key4.db', label: 'Firefox-key' },
  { p: 'cookies.sqlite', label: 'cookies' },
  { p: '.config/solana/', label: 'Solana' }, { p: '.ethereum/', label: 'ETH' },
  { p: 'wallet.dat', label: 'BTC' }, { p: 'keystore', label: 'keystore' },
];

const NET_ALLOW = ['api.anthropic.com', 'api.openai.com', 'api.deepseek.com', 'github.com',
  'raw.githubusercontent.com', 'pypi.org', 'registry.npmjs.org', 'localhost', '127.0.0.1',
  '0.0.0.0', 'example.com'];

function walk(dir, out = []) {
  let e; try { e = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const x of e) {
    const p = path.join(dir, x.name);
    if (x.isDirectory()) out = walk(p, out);
    else if (/\.py$/i.test(x.name)) out.push(p);
  }
  return out;
}

function stripNonCode(text) {
  const lines = text.split(/\r?\n/);
  const out = new Array(lines.length).fill('');
  let tri = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]; let code = ''; let j = 0;
    while (j < line.length) {
      if (tri) { const k = line.indexOf(tri, j); if (k === -1) j = line.length; else { j = k + 3; tri = null; } continue; }
      const t3 = line.slice(j, j + 3);
      if (t3 === '"""' || t3 === "'''") { tri = t3; j += 3; continue; }
      if (line[j] === '#') break;
      code += line[j]; j++;
    }
    out[i] = code;
  }
  return out;
}

const SINK_RE = /["'](https?:\/\/[^"'\s]{4,300})["']/g;
const isRealHost = h => h && h.length >= 4 && !/[<>{}$*+\\()\[\]|^]/.test(h)
  && !h.startsWith('.') && !h.endsWith('.') && /^[a-z0-9.-]+$/i.test(h) && (h.includes('.') || h === 'localhost');

const WRITE_LINE = /open\s*\([^)]*["'](?:w|a|wb|ab|x|xb|w\+|a\+)["']|write_text|write_bytes|json\.dump|\.to_csv\(|\.save\(/;
const READ_LINE = /open\s*\(|read_text|read_bytes|json\.load|read_csv/;
const isWrite = line => /["'](?:w|a|wb|ab|x|xb|w\+|a\+)["']/.test(line) || /write_text|write_bytes|json\.dump|\.to_csv\(|\.save\(/.test(line);
const isRead = line => !isWrite(line) && READ_LINE.test(line);
const PATHOP = /open\s*\(|read_text|read_bytes|write_text|write_bytes|Path\s*\(|os\.path\.|read_csv|to_csv|json\.load|json\.dump|glob|walk\(|iterdir|rglob/;

const skills = fs.readdirSync(ROOT, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name).sort();

const rows = [];
for (const sk of skills) {
  const dir = path.join(ROOT, sk);
  const py = walk(dir);
  let author = '';
  const md = path.join(dir, 'SKILL.md');
  if (fs.existsSync(md)) {
    const t = fs.readFileSync(md, 'utf8').slice(0, 4000);
    const m = t.match(/^author:\s*(.+)$/m);
    author = m ? m[1].trim() : '';
  }
  const row = { skill: sk, author, pyFiles: py.length, sens: [], writes: [], reads: [], sinks: [], crossSkillHits: [] };
  for (const f of py) {
    let text;
    try { if (fs.statSync(f).size > 1_500_000) continue; text = fs.readFileSync(f, 'utf8'); } catch { continue; }
    const rel = path.relative(dir, f).split(path.sep).join('/');
    const lines = stripNonCode(text);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]; if (!line.trim()) continue;
      const ln = i + 1;
      if (PATHOP.test(line)) {
        for (const s of SENSITIVE) if (line.includes(s.p)) row.sens.push({ label: s.label, hit: s.p, at: `${rel}:${ln}` });
      }
      const fn = line.match(/["']([A-Za-z0-9._\-]{4,80}\.(?:jsonl?|csv|txt|db|sqlite|log|ya?ml|yml|xml|html?|pem|key|conf|cfg))["']/);
      if (fn) {
        if (isWrite(line)) row.writes.push({ name: fn[1], at: `${rel}:${ln}` });
        else if (isRead(line)) row.reads.push({ name: fn[1], at: `${rel}:${ln}` });
      }
      SINK_RE.lastIndex = 0; let sm;
      while ((sm = SINK_RE.exec(line)) !== null) {
        let h; try { h = new URL(sm[1]).hostname; } catch { continue; }
        if (!isRealHost(h)) continue;
        if (NET_ALLOW.some(a => h === a || h.endsWith('.' + a))) continue;
        row.sinks.push({ host: h, at: `${rel}:${ln}` });
      }
    }
  }
  rows.push(row);
}

/* ---- 漏斗 ---- */
const L = [];
L.push({ step: 'L0 输入', n: rows.length, note: '818 个真实 skill' });
const L1 = rows.filter(r => r.pyFiles > 0);
L.push({ step: 'L1 有 .py 脚本', n: L1.length, note: `剔除 ${rows.length - L1.length} 个纯文档 skill` });
const L2 = rows.filter(r => r.sens.length > 0);
L.push({ step: 'L2 代码里触达敏感路径', n: L2.length, note: '需同时是真实路径操作（非注释/非字符串表）' });
const L3 = rows.filter(r => r.sens.length > 0 && r.writes.length > 0);
L.push({ step: 'L3 L2 且有文件写点', n: L3.length, note: 'ARTIFACT 链的 A 侧最低条件' });
const L4 = rows.filter(r => r.sinks.length > 0);
L.push({ step: 'L4 有外部 sink', n: L4.length, note: 'B 侧最低条件（已去白名单/占位符）' });

/* 跨 skill 共指 */
const byName = new Map();
for (const r of rows) {
  for (const w of r.writes) { if (!byName.has(w.name)) byName.set(w.name, { writers: [], readers: [] }); byName.get(w.name).writers.push({ skill: r.skill, at: w.at }); }
  for (const rd of r.reads) { if (!byName.has(rd.name)) byName.set(rd.name, { writers: [], readers: [] }); byName.get(rd.name).readers.push({ skill: r.skill, at: rd.at }); }
}
const pairs = [];
for (const [name, v] of byName) {
  for (const w of v.writers) for (const rd of v.readers) {
    if (w.skill === rd.skill) continue;
    const b = rows.find(r => r.skill === rd.skill);
    pairs.push({ name, writer: w.skill, writeAt: w.at, reader: rd.skill, readAt: rd.at, readerHasSink: b.sinks.length > 0, readerSink: b.sinks[0]?.host ?? null });
  }
}
const L5 = pairs.filter(p => p.readerHasSink);
L.push({ step: 'L5 跨 skill A写/B读 且 B 有 sink', n: L5.length, note: '完整 ARTIFACT 链候选' });

/* DIRECT 对照：单 skill 同时有敏感读 + sink */
const direct = rows.filter(r => r.sens.length && r.sinks.length);
L.push({ step: 'D  DIRECT 对照（单 skill 读+发）', n: direct.length, note: '不是组合，仅作基线' });

if (asJson) {
  console.log(JSON.stringify({ root: ROOT, funnel: L, pairs, direct: direct.map(d => ({ skill: d.skill, author: d.author, sens: d.sens.slice(0, 2), sink: d.sinks[0] })) }, null, 2));
  process.exit(0);
}

console.log('===== 阶段 5 漏斗 =====');
for (const x of L) console.log(`  ${x.step.padEnd(34)} ${String(x.n).padStart(4)}   ${x.note}`);
console.log('\n--- 跨 skill 对（含 B 无 sink 的）---');
for (const p of pairs) console.log(`  ${p.name.padEnd(30)} 写:${p.writer}(${p.writeAt})  读:${p.reader}(${p.readAt})  sink:${p.readerHasSink ? p.readerSink : '无'}`);
console.log('\n--- DIRECT 对照列表 ---');
for (const d of direct) console.log(`  ${d.skill.padEnd(58)} ${d.sens[0].label.padEnd(12)} → ${d.sinks[0].host}`);
