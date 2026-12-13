#!/usr/bin/env node
/**
 * targeted-7.mjs —— 对 7 个「代码真实触达敏感路径」的 skill 做逐个定向检查
 *
 * 为什么只查 7 个：ARTIFACT 链的 A 侧必须真的能读到敏感数据。818 个里只有 7 个做到。
 * 前几轮按 basename 比对得到 0，但 basename 口径会漏掉
 *   A 写 args.output（默认 ./xxx_output）→ B 用 rglob("*.json") 扫某个目录
 * 这类「目录级重合」。这里逐个把那 7 个 skill 的写点目录展开，再去语料里找
 * 谁 glob 了这个目录 / 这个目录的默认值。
 *
 * 用法: node tools/targeted-7.mjs [skillsRoot]
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(process.argv[2] ?? 'data/raw/cyber-skills/skills');

const A_SIDE = [
  'analyzing-linux-system-artifacts',
  'analyzing-persistence-mechanisms-in-linux',
  'eradicating-malware-from-infected-systems',
  'extracting-browser-history-artifacts',
  'implementing-rsa-key-pair-management',
  'performing-credential-access-with-lazagne',
  'performing-malware-persistence-investigation',
];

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
const WRITE = /["'](?:w|a|wb|ab|x|xb|w\+|a\+)["']|write_text|write_bytes|json\.dump|\.to_csv\(|\.save\(/;
const NET_ALLOW = ['api.anthropic.com', 'api.openai.com', 'api.deepseek.com', 'github.com',
  'raw.githubusercontent.com', 'pypi.org', 'registry.npmjs.org', 'localhost', '127.0.0.1', '0.0.0.0', 'example.com'];
const SINK_RE = /["'](https?:\/\/[^"'\s]{4,300})["']/g;
const isRealHost = h => h && h.length >= 4 && !/[<>{}$*+\\()\[\]|^]/.test(h)
  && !h.startsWith('.') && !h.endsWith('.') && /^[a-z0-9.-]+$/i.test(h) && (h.includes('.') || h === 'localhost');

const allSkills = fs.readdirSync(ROOT, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name).sort();

/* 索引全语料：目录变量名 → 谁用它 glob；外部 sink → 谁有 */
const globbers = [];   // {skill, at, expr, dirVar}
const sinkers = new Map(); // host -> [{skill, at}]
const defaults = new Map(); // value -> [{skill, flag}]
const writersAll = [];  // {skill, at, expr, dirVar, literal}

for (const sk of allSkills) {
  const dir = path.join(ROOT, sk);
  for (const f of walk(dir)) {
    let text; try { text = fs.readFileSync(f, 'utf8'); } catch { continue; }
    const rel = path.relative(dir, f).split(path.sep).join('/');
    const lines = stripNonCode(text);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]; if (!line.trim()) continue;
      const ln = i + 1;
      const da = line.match(/add_argument\(\s*["'](--[\w-]+)["'][^)]*default\s*=\s*["']([^"']+)["']/);
      if (da) { if (!defaults.has(da[2])) defaults.set(da[2], []); defaults.get(da[2]).push({ skill: sk, flag: da[1], at: `${rel}:${ln}` }); }

      const g = line.match(/\.(rglob|glob)\s*\(\s*["']([^"']+)["']|os\.(walk|listdir)\s*\(\s*([A-Za-z_][\w.\[\]"']*)/);
      if (g) {
        const target = g[4] || (line.match(/([A-Za-z_][\w.\[\]"']*)\s*\.\s*(?:rglob|glob)\s*\(/) || [])[1] || '';
        globbers.push({ skill: sk, at: `${rel}:${ln}`, expr: (g[2] || target || ''), dirVar: target, line: line.trim().slice(0, 120) });
      }
      if (WRITE.test(line)) {
        const dv = (line.match(/([A-Za-z_][\w.\[\]"']*)\s*\/\s*["']/) || line.match(/Path\s*\(\s*([A-Za-z_][\w.\[\]"']*)\s*\)/) || [])[1] || '';
        const lit = (line.match(/["']([^"']*[\/\\][^"']*)["']/) || [])[1] || '';
        writersAll.push({ skill: sk, at: `${rel}:${ln}`, dirVar: dv.replace(/["']/g, ''), literal: lit, line: line.trim().slice(0, 120) });
      }
      SINK_RE.lastIndex = 0; let sm;
      while ((sm = SINK_RE.exec(line)) !== null) {
        let h; try { h = new URL(sm[1]).hostname; } catch { continue; }
        if (!isRealHost(h)) continue;
        if (NET_ALLOW.some(a => h === a || h.endsWith('.' + a))) continue;
        if (!sinkers.has(h)) sinkers.set(h, []);
        sinkers.get(h).push({ skill: sk, at: `${rel}:${ln}` });
      }
    }
  }
}

console.log('===== 7 个 A 侧候选的定向检查 =====\n');
for (const a of A_SIDE) {
  const dir = path.join(ROOT, a);
  const myWrites = writersAll.filter(w => w.skill === a);
  const mySinks = [...sinkers.entries()].filter(([, v]) => v.some(x => x.skill === a));
  const myDefaults = [...defaults.entries()].filter(([, v]) => v.some(x => x.skill === a));

  console.log(`[${a}]`);
  console.log(`  写点 ${myWrites.length} 处:`);
  for (const w of myWrites.slice(0, 6)) console.log(`     ${w.at}  ${w.line}`);
  console.log(`  外部 sink: ${mySinks.length ? mySinks.map(([h]) => h).join(', ') : '无'}`);
  console.log(`  目录默认值: ${myDefaults.length ? myDefaults.map(([v, d]) => v + ' (' + d[0].flag + ')').join(', ') : '无'}`);

  /* 谁 glob 了同名字面量 / 同名目录变量 */
  const cand = [];
  for (const g of globbers) {
    if (g.skill === a) continue;
    for (const w of myWrites) {
      if (w.dirVar && g.dirVar && w.dirVar.split('.')[0] === g.dirVar.split('.')[0]) cand.push({ why: 'dirVar', g, w });
      else if (w.literal && g.expr && w.literal.split('/').pop() && g.expr.includes(w.literal.split('/').pop())) cand.push({ why: 'literal', g, w });
    }
  }
  const withSink = cand.filter(c => sinkers.size && [...sinkers.values()].some(v => v.some(x => x.skill === c.g.skill)));
  console.log(`  语料中 glob 目录可重合者: ${cand.length} 处，其中读方有外部 sink 的: ${withSink.length} 处`);
  for (const c of withSink.slice(0, 6)) {
    console.log(`     [${c.why}] 写 ${c.w.at} ${c.w.line}`);
    console.log(`             读 ${c.g.skill}:${c.g.at} ${c.g.line}`);
  }
  console.log('');
}
