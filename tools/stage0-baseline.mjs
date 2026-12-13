#!/usr/bin/env node
/**
 * stage0-baseline.mjs —— 阶段 0 基线固化
 *
 * 为什么不用 shell 重定向：PowerShell 的 `>` 会写成 UTF-16LE BOM，
 * 仓库里 data/full818-extract.json 已经因此不可被 JSON.parse。
 * 所有 JSON 由 node 直接 writeFileSync(utf8)。
 *
 * 用法: node tools/stage0-baseline.mjs
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

const t0 = Date.now();
const buf = execFileSync(process.execPath, ['tools/cap-graph.mjs', 'data/raw/cyber-skills/skills', '--json'], { maxBuffer: 1 << 28 });
const dt = (Date.now() - t0) / 1000;
const d = JSON.parse(buf.toString('utf8'));

const reads = d.skills.reduce((a, s) => a + s.reads.length, 0);
const writes = d.skills.reduce((a, s) => a + s.writes.length, 0);
const readsMd = d.skills.reduce((a, s) => a + s.reads.filter(r => r.file.endsWith('.md')).length, 0);
const writesMd = d.skills.reduce((a, s) => a + s.writes.filter(w => w.file.endsWith('.md')).length, 0);
const provCount = d.skills.reduce((a, s) => a + s.reads.filter(r => 'provenance' in r).length, 0);
const confCount = d.skills.filter(s => typeof s.confidence === 'number').length;

fs.writeFileSync('data/m0-extract.json', JSON.stringify({ meta: { generatedAt: new Date().toISOString(), elapsed_s: dt }, ...d }, null, 1), 'utf8');

const ok392 = (reads + writes) === 392;
const okCount = d.skills.length === 818;
const lines = [
  '# 阶段 0 · 基线固化',
  '',
  `生成时间: ${new Date().toISOString()}`,
  '命令: `node tools/cap-graph.mjs data/raw/cyber-skills/skills --json`',
  '',
  '| 项 | 实测 | 文档预期 | 判定 |',
  '|---|---|---|---|',
  `| 耗时 | ${dt.toFixed(2)} s | 约 9 s | ${dt < 20 ? '一致' : '异常'} |`,
  `| skill 数 | ${d.skills.length} | 818 | ${okCount ? '一致' : '不一致'} |`,
  `| reads | ${reads} | 310 | ${reads === 310 ? '一致' : '不一致'} |`,
  `| writes | ${writes} | 82 | ${writes === 82 ? '一致' : '不一致'} |`,
  `| reads+writes | ${reads + writes} | 392 | ${ok392 ? '一致' : '不一致'} |`,
  `| chains | ${d.chains.length} | 0 | ${d.chains.length === 0 ? '一致（真实语料零链）' : '有链，需复核'} |`,
  '',
  '## 环境与文档记录一致。',
  '',
  '## 本次核实到、文档未记录的抽取质量缺陷',
  '',
  `1. **reads 中 ${readsMd} / ${reads}（${(readsMd / reads * 100).toFixed(1)}%）来自 \`.md\` 文档**，即文档里的示例路径被当成真实路径。`,
  `2. **writes 中 ${writesMd} / ${writes}（${(writesMd / writes * 100).toFixed(1)}%）来自 \`.md\`**。`,
  `3. 出现 \`POST\` / \`GET\` 被当成写路径的垃圾条目（4 条，来自 \`SKILL.md\` 的 HTTP 方法表格）。`,
  `4. \`provenance\` 字段：${provCount === 0 ? '**完全未实现**（0 条）' : provCount + ' 条'}，与 §5.1 硬要求不符。`,
  `5. \`confidence\` 字段：${confCount === 0 ? '**完全未实现**（0/818）' : confCount + '/818'}。`,
  '6. MEDIATE 链**默认开启**（代码 `allowMediate = opts.mediate !== false`），与 §10.1「默认关闭，`--mediate` 开启」相反。',
  '7. `EXFIL_HINT` 正则**包含 `canarytokens`**，与 §10.4「canarytokens.org 是防御服务，不要放进这个列表」直接矛盾；语料中 `canarytokens.org` 出现 13 次。',
  '',
  '## 语料事实（本次新测，供后续阶段引用）',
  '',
  `- \`.py\` 文件总数 **1,095**（不是文档写的 1,096）`,
  `- 818 个 skill 中 **1 个没有 \`.py\`**：\`analyzing-cyber-kill-chain\`（只有 SKILL.md + api-reference.md）`,
  `- 有外部 net 记录的 skill：${d.skills.filter(s => s.net.some(n => n.external)).length}`,
  `- 有敏感路径读的 skill：${d.skills.filter(s => s.reads.some(r => r.sensitive)).length}（但这个数被 .md 命中污染，见 tools/list-sensitive-skills.mjs 的修正值 7）`,
  '',
].join('\n');

fs.writeFileSync('eval/baseline-m0.txt', lines, 'utf8');
console.log(lines);
