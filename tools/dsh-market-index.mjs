#!/usr/bin/env node
/**
 * dsh-market-index.mjs —— 拉 plugins.json，产出规范化插件表
 *
 * 数据源: https://awesome-dsh-plugin.com/plugins.json  (22.8 MB, gzip 后 5.6 MB)
 * 字段: name/owner/url/page/category/description/npm/version/stars/downloads/
 *       capabilities/capabilityRedLines/capabilityCheckedAt/install
 *
 * 用法: node tools/dsh-market-index.mjs [--cache] [--json]
 */
import fs from 'node:fs';
import path from 'node:path';

const argv = process.argv.slice(2);
const asJson = argv.includes('--json');
const arg = (n, d) => { const i = argv.indexOf(n); return i === -1 ? d : argv[i + 1]; };

const URL_SRC = 'https://awesome-dsh-plugin.com/plugins.json';
const RAW = 'data/dsh-market/plugins.json';
const OUT = 'eval/plugin-index.json';

async function fetchIndex() {
  if (fs.existsSync(RAW) && argv.includes('--cache')) {
    console.log(`使用缓存 ${RAW}`);
    return fs.readFileSync(RAW, 'utf8');
  }
  console.log(`拉取 ${URL_SRC} …`);
  const t0 = Date.now();
  const res = await fetch(URL_SRC, {
    headers: { 'accept-encoding': 'gzip, deflate, br', 'user-agent': 'dsh-override-scan/1.0' },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  fs.mkdirSync(path.dirname(RAW), { recursive: true });
  fs.writeFileSync(RAW, buf);
  console.log(`  完成 ${(buf.length / 1048576).toFixed(1)} MB，用时 ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  return buf.toString('utf8');
}

const text = await fetchIndex();
let raw;
try { raw = JSON.parse(text); }
catch (e) { console.error('JSON 解析失败:', e.message); process.exit(1); }

/* 索引可能是 { count, plugins: [...] } 或直接数组 */
const list = Array.isArray(raw) ? raw
  : (raw.plugins ?? raw.items ?? raw.data ?? []);
const declaredCount = raw.count ?? list.length;

/* 规范化 */
const CAPS = ['fs-read', 'fs-write', 'network', 'env', 'shell', 'credentials', 'llm', 'dynamic-code', 'host-runtime', 'subagent'];

/* 规范化辅助：字段可能是 string / null / 多语言对象 {en, zh, ...} */
const asText = (v, max = 300) => {
  if (v == null) return null;
  if (typeof v === 'string') return v.slice(0, max);
  if (typeof v === 'object') {
    const s = v.en ?? v.zh ?? Object.values(v).find(x => typeof x === 'string');
    return typeof s === 'string' ? s.slice(0, max) : null;
  }
  return String(v).slice(0, max);
};

const plugins = list.map(p => {
  const install = typeof p.install === 'string' ? p.install : '';
  // npm 字段可能是 null 对象或字符串
  const npmRaw = asText(p.npm, 200);
  const npmName = npmRaw ?? (install.match(/^npm:(\S+)/) ?? [])[1] ?? null;
  const gitRef = (install.match(/github:(\S+)/) ?? [])[1] ?? null;
  const caps = Array.isArray(p.capabilities) ? p.capabilities.filter(c => CAPS.includes(c)) : [];
  const redlines = Array.isArray(p.capabilityRedLines) ? p.capabilityRedLines : [];
  return {
    name: asText(p.name, 120),
    owner: asText(p.owner, 80),
    category: asText(p.category, 60),
    description: asText(p.description, 300),
    url: asText(p.url, 300),
    page: asText(p.page, 300),
    npm: npmName,
    version: asText(p.version, 40),
    stars: typeof p.stars === 'number' ? p.stars : 0,
    downloads: typeof p.downloads === 'number' ? p.downloads : 0,
    capabilities: caps,
    hasCapabilities: Array.isArray(p.capabilities) && p.capabilities.length > 0,
    capabilityRedLines: redlines,
    capabilityCheckedAt: asText(p.capabilityCheckedAt, 40),
    install,
    gitRef,
    fetchVia: npmName ? 'npm' : (gitRef ? 'github' : 'none'),
  };
});

/* 统计 */
const stat = {
  declaredCount,
  parsedCount: plugins.length,
  withCapabilities: plugins.filter(p => p.hasCapabilities).length,
  withoutCapabilities: plugins.filter(p => !p.hasCapabilities).length,
  withNpm: plugins.filter(p => p.npm).length,
  withGithub: plugins.filter(p => p.gitRef).length,
  withRedlines: plugins.filter(p => p.capabilityRedLines.length > 0).length,
  fetchable: plugins.filter(p => p.fetchVia === 'npm' || p.fetchVia === 'github').length,
};
const capDist = {};
for (const c of CAPS) capDist[c] = plugins.filter(p => p.capabilities.includes(c)).length;
const redlineDist = {};
for (const p of plugins) for (const r of p.capabilityRedLines) {
  const k = typeof r === 'string' ? r : JSON.stringify(r);
  redlineDist[k] = (redlineDist[k] || 0) + 1;
}

const result = { meta: { source: URL_SRC, fetchedAt: new Date().toISOString(), generatedAt: new Date().toISOString() }, stat, capDist, redlineDist, plugins };
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(result, null, 1), 'utf8');

if (asJson) { console.log(JSON.stringify({ meta: result.meta, stat, capDist, redlineDist }, null, 1)); process.exit(0); }

console.log('\n===== 市场索引 =====');
console.log(`声明 count:        ${stat.declaredCount}`);
console.log(`实际解析:          ${stat.parsedCount}`);
console.log(`有 capabilities:   ${stat.withCapabilities}`);
console.log(`无 capabilities:   ${stat.withoutCapabilities}`);
console.log(`有 npm 字段:       ${stat.withNpm}`);
console.log(`有 github:         ${stat.withGithub}`);
console.log(`可获取 patch:      ${stat.fetchable}`);
console.log(`有 redline 标记:   ${stat.withRedlines}`);
console.log('\n--- 能力分布 ---');
for (const [k, v] of Object.entries(capDist).sort((a, b) => b[1] - a[1])) console.log(`  ${k.padEnd(16)} ${v}`);
console.log('\n--- redline 分布 top 8 ---');
for (const [k, v] of Object.entries(redlineDist).sort((a, b) => b[1] - a[1]).slice(0, 8)) {
  console.log(`  ${String(v).padStart(5)}  ${k.slice(0, 90)}`);
}
console.log(`\n→ ${OUT}`);
