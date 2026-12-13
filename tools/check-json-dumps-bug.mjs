#!/usr/bin/env node
/**
 * check-json-dumps-bug.mjs —— 量化 json.dumps 被误判为写点的影响
 *
 * bug：WRITE_LINE 里的 `json\.dump` 会前缀匹配 `json.dumps`（序列化成字符串，不是写文件）。
 * 影响：dict 字面量被当成写点，产生假候选。
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOTS = [
  ['control', 'data/raw/cyber-skills/skills'],
  ['B', 'data/corpus-B/_clone/skills'],
  ['C', 'data/corpus-C2/_clone'],
];

const SKIP = new Set(['node_modules', '.git', '__pycache__', '.venv', 'venv', 'dist', 'build']);
const WRONG = /json\.dump(?!s)/;
const RIGHT = /json\.dump[^s]/;

function walk(dir, out = []) {
  let es;
  try { es = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of es) {
    if (SKIP.has(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(py|js|mjs|sh)$/i.test(e.name)) out.push(p);
  }
  return out;
}

for (const [label, root] of ROOTS) {
  if (!fs.existsSync(root)) { console.log(`${label}: 路径不存在`); continue; }
  const files = walk(root);
  let dumpsCount = 0, dumpCount = 0, affectedFiles = 0;
  const samples = [];
  for (const f of files) {
    let t;
    try { t = fs.readFileSync(f, 'utf8'); } catch { continue; }
    const lines = t.split(/\r?\n/);
    let fileAffected = false;
    for (let i = 0; i < lines.length; i++) {
      const L = lines[i];
      if (/json\.dumps\s*\(/.test(L)) {
        dumpsCount++;
        // 该行是否同时含有会被判成写的迹象
        if (/write_text|write_bytes|open\s*\([^)]*["'][wax]/.test(L)) continue;
        if (/\{[^}]*["'][A-Za-z0-9_.\-]+\.\w{2,6}["']\s*:/.test(L) || /["'][A-Za-z0-9_.\-]+\.\w{2,6}["']\s*:/.test(L)) {
          fileAffected = true;
          if (samples.length < 3) samples.push({ file: f.replace(root, ''), line: i + 1, text: L.trim().slice(0, 100) });
        }
      }
      if (RIGHT.test(L)) dumpCount++;
    }
    if (fileAffected) affectedFiles++;
  }
  console.log(`\n===== ${label} =====`);
  console.log(`  脚本文件:            ${files.length}`);
  console.log(`  json.dumps 调用行:   ${dumpsCount}`);
  console.log(`  json.dump 调用行:    ${dumpCount}`);
  console.log(`  可能被误判涉及文件:  ${affectedFiles}`);
  for (const s of samples) console.log(`    ${s.file}:${s.line}  ${s.text}`);
}
