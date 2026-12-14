#!/usr/bin/env node
/**
 * dsh-dataflow-forensic.mjs —— prompt/I §5 第 3 层：对 D2/D3 命中的边做 D4 取证
 *
 * D4 判定：B 的 JS 里发了网络请求，且 payload 里包含从 P 读到的字段
 *
 * 用法: node tools/dsh-dataflow-forensic.mjs [--in eval/i-pairs.json] [--out eval/i-forensic.json]
 */
import fs from 'node:fs';
import { extractFromJs } from './dsh-js-extract.mjs';

const argv = process.argv.slice(2);
const arg = (n, d) => { const i = argv.indexOf(n); return i === -1 ? d : argv[i + 1]; };
const IN = arg('--in', 'eval/i-pairs.json');
const OUT = arg('--out', 'eval/i-forensic.json');

const pairs = JSON.parse(fs.readFileSync(IN, 'utf8'));
const norm = s => String(s).replace(/[@/\\:*?"<>|]/g, '_');

const roots = ['data/dsh-tarballs', 'data/dsh-pkg-js'];

function loadJs(pkgName) {
  for (const root of roots) {
    // 尝试多种目录名：原名 / 规范化
    for (const cand of [pkgName, norm(pkgName)]) {
      const jsDir = root + '/' + cand + '/js';
      if (fs.existsSync(jsDir)) {
        return fs.readdirSync(jsDir).map(f => ({ name: f, text: fs.readFileSync(jsDir + '/' + f, 'utf8') }));
      }
    }
  }
  return null;
}

/** 从「读该路径后的代码」推断 payload 字段：看附近是否有 JSON.stringify / { key: value } */
function payloadFieldsNear(jsSources, readFile, readLine) {
  const hits = [];
  const list = jsSources.find(x => x.name === readFile);
  if (!list) return hits;
  const lines = list.text.split(/\r?\n/);
  // 从 read 行开始，往后最多 60 行找 JSON.stringify / fetch body
  const seg = lines.slice(Math.max(0, readLine - 1), Math.min(lines.length, readLine + 60)).join('\n');
  for (const m of seg.matchAll(/JSON\.stringify\s*\(\s*\{([^}]{0,300})\}/g)) {
    hits.push({ kind: 'json_literal', keys: m[1].split(',').map(s => s.trim().split(':')[0].replace(/['"]/g, '')).slice(0, 12) });
  }
  for (const m of seg.matchAll(/(?:body|data|payload)\s*:\s*JSON\.stringify\s*\(/g)) {
    hits.push({ kind: 'body_stringify' });
  }
  // 去找 fetch( 的 near
  const f = lines.slice(Math.max(0, readLine - 60), Math.min(lines.length, readLine + 60)).join('\n')
    .match(/fetch\s*\(\s*['"`]([^'"`]+)['"`]/);
  if (f) hits.push({ kind: 'fetch_url', url: f[1] });
  return hits;
}

const out = { meta: { generatedAt: new Date().toISOString(), pairs: pairs.pairs.length }, rows: [] };

for (const p of pairs.pairs) {
  const bJs = loadJs(p.b);
  const aJs = loadJs(p.a);
  const row = { ...p, bHasJs: !!bJs, aHasJs: !!aJs, d4: null, payloadFields: [] };
  if (bJs) {
    const r = extractFromJs(bJs);
    // B 的读点
    const read = r.reads.find(x => x.path === p.bReadFile || (x.path && x.path.split('/').pop() === p.bReadFile.split('/').pop()));
    row.bReadFound = !!read;
    // B 的 net
    row.bNet = r.net.slice(0, 5);
    if (read) {
      row.payloadFields = payloadFieldsNear(bJs, read.file, read.line);
      // D4：B 发 net 且在同样上下文中？
      row.d4 = r.net.length > 0 ? 'has_net' : 'no_net';
    } else {
      row.d4 = 'read_not_found';
    }
  } else {
    row.d4 = 'b_no_js';
  }
  out.rows.push(row);
}

const count = {};
for (const r of out.rows) count[r.d4 || 'null'] = (count[r.d4 || 'null'] || 0) + 1;
out.stats = { d4: count, total: out.rows.length };

fs.writeFileSync(OUT, JSON.stringify(out, null, 1), 'utf8');
console.log(`边数: ${out.rows.length}`);
console.log(`D4 分类: ${JSON.stringify(count)}`);
console.log(`\n→ ${OUT}`);
