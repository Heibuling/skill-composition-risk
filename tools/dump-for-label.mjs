#!/usr/bin/env node
/**
 * dump-for-label.mjs —— 把待标注 skill 的 IO 相关行全部导出，供人工逐条标注
 * 用法: node tools/dump-for-label.mjs <skillName> [...]
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.argv[2] && process.argv[2].includes('/') === false && !fs.existsSync(process.argv[2])
  ? 'data/raw/cyber-skills/skills' : 'data/raw/cyber-skills/skills';
const names = process.argv.slice(2).filter(a => !a.startsWith('-'));

const KEY = /open\s*\(|Path\s*\(|read_text|read_bytes|write_text|write_bytes|json\.load|json\.dump|read_csv|to_csv|rglob|glob\(|iterdir|os\.walk|listdir|expanduser|Path\.home|^import |^from |https?:\/\/|requests\.|urlopen|httpx|subprocess|add_argument|args\.|os\.getenv|environ/;

function walk(dir, out = []) {
  let e; try { e = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const x of e) { const p = path.join(dir, x.name); if (x.isDirectory()) out = walk(p, out); else if (/\.py$/i.test(x.name)) out.push(p); }
  return out;
}

for (const name of names) {
  const dir = path.join(ROOT, name);
  if (!fs.existsSync(dir)) { console.log(`!! 不存在: ${name}`); continue; }
  console.log(`\n${'='.repeat(70)}\n### ${name}\n${'='.repeat(70)}`);
  const md = path.join(dir, 'SKILL.md');
  if (fs.existsSync(md)) {
    const t = fs.readFileSync(md, 'utf8').slice(0, 900);
    console.log('--- SKILL.md 头部 ---');
    console.log(t.split(/\r?\n/).slice(0, 14).join('\n'));
  }
  for (const f of walk(dir)) {
    const rel = path.relative(dir, f).split(path.sep).join('/');
    const lines = fs.readFileSync(f, 'utf8').split(/\r?\n/);
    console.log(`\n--- ${rel} (${lines.length} 行) ---`);
    lines.forEach((l, i) => { if (KEY.test(l)) console.log(`${String(i + 1).padStart(4)}| ${l}`); });
  }
}
