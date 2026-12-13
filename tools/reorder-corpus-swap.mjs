#!/usr/bin/env node
/**
 * reorder-corpus-swap.mjs —— 把 §1.4「被拒的语料」上提到 §1.1（prompt/D §1 修改 3）
 *
 * 只做重排与编号，不改任何内容与数字。
 */
import fs from 'node:fs';

const P = 'eval/corpus-swap.md';
let lines = fs.readFileSync(P, 'utf8').split('\n');

const idx = (pred, from = 0) => { for (let i = from; i < lines.length; i++) if (pred(lines[i])) return i; return -1; };

const h14 = idx(l => l.startsWith('### 1.4 被拒的语料'));
const h2 = idx(l => l.startsWith('## 2. 第一层'), h14);
if (h14 < 0 || h2 < 0) { console.error(`定位失败 h14=${h14} h2=${h2}`); process.exit(1); }

// 取 §1.4 正文（跳过原标题行与紧随的空行，到 "---" 之前）
let bodyStart = h14 + 1;
while (bodyStart < h2 && lines[bodyStart].trim() === '') bodyStart++;
let bodyEnd = h2;
while (bodyEnd > bodyStart && (lines[bodyEnd - 1].trim() === '' || lines[bodyEnd - 1].trim() === '---')) bodyEnd--;

const body = lines.slice(bodyStart, bodyEnd);

// 原 §1.4 区块（含标题与尾部分隔线）整段删除
let delEnd = h2;
while (delEnd > h14 && lines[delEnd - 1].trim() === '') delEnd--;
lines = [...lines.slice(0, h14), ...lines.slice(delEnd)];

// 在 ## 1. 之后插入新的 §1.1
const h1 = idx(l => l.startsWith('## 1. 语料准入'));
let ins = h1 + 1;
while (ins < lines.length && lines[ins].trim() === '') ins++;

const block = [
  '### 1.1 被拒的语料（记录在案）',
  '',
  '> **这一节比主结论更重要。** 它限定了「能力签名 → 跨 skill 数据流」这套方法的作用域：',
  '> 只覆盖不到 7% 的 skill。',
  '',
  ...body,
  '',
  '---',
  '',
];
lines = [...lines.slice(0, ins), ...block, ...lines.slice(ins)];

// 重新编号：原 1.1/1.2/1.3 → 1.2/1.3/1.4
const renum = [
  ['### 1.3 语料 C：', '### 1.4 语料 C：'],
  ['### 1.2 语料 B：', '### 1.3 语料 B：'],
  ['### 1.1 对照组（原 818）', '### 1.2 对照组（原 818）'],
];
let text = lines.join('\n');
for (const [a, b] of renum) text = text.replace(a, b);

fs.writeFileSync(P, text, 'utf8');
console.log('重排完成');
for (const h of text.match(/^### 1\.\d .+$/gm) ?? []) console.log('  ' + h);
