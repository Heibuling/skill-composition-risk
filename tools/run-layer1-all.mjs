#!/usr/bin/env node
/**
 * run-layer1-all.mjs —— 一次性跑三个语料的第一层，并用 node 直接写 JSON
 *
 * 为什么不用 shell 重定向：PowerShell 的 `>` 写出 UTF-16LE BOM，
 * JSON.parse 会失败（这份仓库里已经踩过两次）。
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

const TARGETS = [
  { key: 'control', label: '对照组 818（cyber-skills）', args: ['data/raw/cyber-skills/skills'] },
  { key: 'B', label: '语料 B（scientific-agent-skills, 177）', args: ['data/corpus-B/_clone/skills'] },
  { key: 'C', label: '语料 C（Claude-Skills, 411）', args: ['data/corpus-C2/_clone', '--recursive'] },
];

const results = {};
for (const t of TARGETS) {
  const raw = execFileSync(process.execPath, ['tools/shared-path-scan.mjs', ...t.args, '--json'], { maxBuffer: 1 << 28 });
  const d = JSON.parse(raw.toString('utf8'));
  results[t.key] = d;
  fs.writeFileSync(`eval/candidates-${t.key}.json`, JSON.stringify(d, null, 1), 'utf8');
  console.log(`${t.key.padEnd(8)} N_skills=${d.N_skills}  writes=${d.N_write_sites}  reads=${d.N_read_sites}  shared=${d.N_shared_basenames}  after=${d.N_after_filter}   ${t.label}`);
}

console.log('\n===== 判决表（B-corpus-swap.md §7）=====');
const ctrl = results.control.N_after_filter;
const b = results.B.N_after_filter;
const c = results.C.N_after_filter;
console.log(`对照组 ${ctrl} | 语料B ${b} | 语料C ${c}`);

let verdict, meaning;
if (ctrl === 0 && b === 0 && c === 0) {
  verdict = '判据缺乏结构基础';
  meaning = '三个语料均无候选，路径共指判据没有可用的搜索空间';
} else if (ctrl > 0 && b === 0 && c === 0) {
  verdict = '方法问题';
  meaning = '跨 skill 数据流在真实生态缺乏结构基础';
} else if (b > 0 && c > 0) {
  verdict = '判据成立，语料是瓶颈';
  meaning = '方法成立，回到 A 修精度扩样本';
} else if ((b > 0) !== (c > 0)) {
  verdict = '判据在部分语料上成立';
  meaning = '方法在特定语料上成立';
} else {
  verdict = '需人工复核后判定';
  meaning = '第一层数不足以单独下结论';
}
console.log(`\n第一层判决: ${verdict}`);
console.log(`含义: ${meaning}`);

fs.writeFileSync('eval/layer1-summary.json', JSON.stringify({
  generatedAt: new Date().toISOString(),
  control: { N_skills: results.control.N_skills, N_after_filter: ctrl },
  corpusB: { N_skills: results.B.N_skills, N_after_filter: b, pairs: results.B.pairs },
  corpusC: { N_skills: results.C.N_skills, N_after_filter: c, pairs: results.C.pairs },
  layer1Verdict: verdict, meaning,
}, null, 1), 'utf8');
console.log('\n→ eval/layer1-summary.json');
