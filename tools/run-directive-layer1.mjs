#!/usr/bin/env node
/**
 * run-directive-layer1.mjs —— 三个语料的第一层，用 node 写 JSON（避开 PowerShell UTF-16 坑）
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

const TARGETS = [
  { key: 'control', args: ['data/raw/cyber-skills/skills'], label: '对照组 818' },
  { key: 'B', args: ['data/corpus-B/_clone/skills'], label: '语料 B 177' },
  { key: 'C', args: ['data/corpus-C2/_clone', '--recursive'], label: '语料 C 411' },
];

let total = 0;
const summary = {};
for (const t of TARGETS) {
  const raw = execFileSync(process.execPath, ['tools/directive-extract.mjs', ...t.args, '--json'], { maxBuffer: 1 << 28 });
  const d = JSON.parse(raw.toString('utf8'));
  fs.writeFileSync(`eval/directives-${t.key}.json`, JSON.stringify(d, null, 1), 'utf8');
  total += d.N_candidates_all;
  summary[t.key] = {
    skills: d.N_skills_scanned,
    candidates: d.N_candidates_all,
    outsideCodeblock: d.N_candidates_outside_codeblock,
    inCodeblock: d.N_in_codeblock,
    skillsWithCandidate: d.N_skills_with_candidate,
    byType: d.byType,
  };
  console.log(`${t.key.padEnd(8)} skills=${String(d.N_skills_scanned).padStart(4)}  candidates=${String(d.N_candidates_all).padStart(4)}  (code=${d.N_in_codeblock}, text=${d.N_candidates_outside_codeblock})  ${t.label}`);
}

console.log(`\n合计候选: ${total}`);
console.log(`§7 门槛（≥50）: ${total >= 50 ? 'PASS' : 'FAIL'}`);

fs.writeFileSync('eval/directives-summary.json', JSON.stringify({
  generatedAt: new Date().toISOString(), summary, total,
  layer1Pass: total >= 50,
}, null, 1), 'utf8');
console.log('→ eval/directives-summary.json');
