#!/usr/bin/env node
/**
 * dsh-fetch-tarball.mjs —— O1/O3 取证用：拉 npm tarball，解出 JS / README
 *
 * prompt/F §5 第 3 层要求对每条 O1/O3 边检查三件事：
 *   1. 这个 config key 在 JS 里实际被读了吗？（读不到 = 死配置，降级）
 *   2. README 里声明了吗？（声明了 = 迁移动作，降级）
 *   3. 覆盖后的值是否放宽了限制？（放宽 = 升级；收紧 = 降级）
 *
 * 用法:
 *   node tools/dsh-fetch-tarball.mjs <pkg> [--json]          # 单个包
 *   node tools/dsh-fetch-tarball.mjs --from-edges <file>     # 批量拉所有 O1/O3 边的包
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const argv = process.argv.slice(2);
const arg = (n, d) => { const i = argv.indexOf(n); return i === -1 ? d : argv[i + 1]; };
const asJson = argv.includes('--json');
const CACHE = 'data/dsh-tarballs';

/** 极简 tar 解析：只取普通文件。够用，避免引第三方依赖。 */
function untar(buf) {
  const out = [];
  let off = 0;
  while (off + 512 <= buf.length) {
    const header = buf.subarray(off, off + 512);
    // 全零块 = 结束
    if (header.every(b => b === 0)) break;
    const nameRaw = header.subarray(0, 100).toString('utf8').replace(/\0.*$/, '');
    const sizeStr = header.subarray(124, 136).toString('utf8').replace(/\0.*$/, '').trim();
    const size = parseInt(sizeStr, 8) || 0;
    const typeflag = String.fromCharCode(header[156]);
    off += 512;
    const data = buf.subarray(off, off + size);
    off += Math.ceil(size / 512) * 512;
    if (typeflag === '0' || typeflag === '\0') {
      out.push({ name: nameRaw, data });
    }
  }
  return out;
}

async function registryMeta(pkg) {
  const u = `https://registry.npmjs.org/${pkg.replace('/', '%2F')}/latest`;
  const res = await fetch(u, { headers: { 'user-agent': 'dsh-override-scan/1.0' }, signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`registry ${res.status}`);
  return res.json();
}

/**
 * 拉一个包的 tarball 并解出文件清单
 * @returns {{pkg, version, files:{name,size}[], readme:string|null, jsSources:{name,text}[], error?:string}}
 */
export async function fetchTarball(pkg) {
  const safe = pkg.replace(/[@/\\:*?"<>|]/g, '_');
  const dir = path.join(CACHE, safe);
  const metaFile = path.join(dir, 'meta.json');

  // 缓存
  if (fs.existsSync(metaFile)) {
    const m = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
    const jsDir = path.join(dir, 'js');
    const jsSources = [];
    if (fs.existsSync(jsDir)) {
      for (const f of fs.readdirSync(jsDir)) {
        jsSources.push({ name: f, text: fs.readFileSync(path.join(jsDir, f), 'utf8') });
      }
    }
    let readme = null;
    const rf = path.join(dir, 'README.md');
    if (fs.existsSync(rf)) readme = fs.readFileSync(rf, 'utf8');
    return { ...m, jsSources, readme, cached: true };
  }

  let meta;
  try { meta = await registryMeta(pkg); }
  catch (e) { return { pkg, error: String(e.message).slice(0, 120), jsSources: [], readme: null, files: [] }; }

  const tarballUrl = meta.dist?.tarball;
  if (!tarballUrl) return { pkg, error: 'no tarball', jsSources: [], readme: null, files: [] };

  let buf;
  try {
    const res = await fetch(tarballUrl, { headers: { 'user-agent': 'dsh-override-scan/1.0' }, signal: AbortSignal.timeout(60000) });
    if (!res.ok) throw new Error(`tarball ${res.status}`);
    buf = Buffer.from(await res.arrayBuffer());
  } catch (e) {
    return { pkg, error: String(e.message).slice(0, 120), jsSources: [], readme: null, files: [] };
  }

  let entries;
  try { entries = untar(zlib.gunzipSync(buf)); }
  catch (e) { return { pkg, error: 'untar: ' + String(e.message).slice(0, 80), jsSources: [], readme: null, files: [] }; }

  fs.mkdirSync(path.join(dir, 'js'), { recursive: true });

  const files = [];
  const jsSources = [];
  let readme = null;

  for (const e of entries) {
    const rel = e.name.replace(/^[^/]+\//, '');   // 去掉 package/ 前缀
    if (!rel) continue;
    files.push({ name: rel, size: e.data.length });

    if (/\.(m?js|cjs|ts)$/.test(rel) && e.data.length < 2_000_000) {
      const text = e.data.toString('utf8');
      jsSources.push({ name: rel, text });
      const flat = rel.replace(/[\/\\]/g, '__');
      fs.writeFileSync(path.join(dir, 'js', flat), text, 'utf8');
    }
    if (/^readme(\.md|\.markdown|\.txt)?$/i.test(rel) && e.data.length < 500_000) {
      readme = e.data.toString('utf8');
      fs.writeFileSync(path.join(dir, 'README.md'), readme, 'utf8');
    }
  }

  const m = {
    pkg, version: meta.version ?? null,
    tarballBytes: buf.length,
    files, fileCount: files.length,
    jsCount: jsSources.length,
    hasReadme: !!readme,
    fetchedAt: new Date().toISOString(),
  };
  fs.writeFileSync(metaFile, JSON.stringify(m, null, 1), 'utf8');
  return { ...m, jsSources, readme, cached: false };
}

/* 在 JS 源码里查找某个 config key 是否被读取 */
export function keyIsRead(jsSources, key) {
  if (!key) return { read: false, hits: [] };
  // 常见读取形态：config.key / cfg.key / ['key'] / destructure { key }
  const patterns = [
    new RegExp(`\\.${escapeRe(key)}\\b`, 'g'),
    new RegExp(`\\[\\s*['"\`]${escapeRe(key)}['"\`]\\s*\\]`, 'g'),
    new RegExp(`\\{[^}]{0,200}\\b${escapeRe(key)}\\b[^}]{0,200}\\}`, 'g'),
  ];
  const hits = [];
  for (const src of jsSources) {
    for (const re of patterns) {
      re.lastIndex = 0;
      const m = re.exec(src.text);
      if (m) {
        const line = src.text.slice(0, m.index).split('\n').length;
        hits.push({ file: src.name, line, snippet: src.text.slice(Math.max(0, m.index - 60), m.index + 100).replace(/\n/g, ' ') });
        break;
      }
    }
    if (hits.length >= 3) break;
  }
  return { read: hits.length > 0, hits };
}

function escapeRe(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

/* ---------------- CLI ---------------- */
const isMain = process.argv[1] && path.resolve(process.argv[1]).endsWith('dsh-fetch-tarball.mjs');
if (isMain) {
  const fromEdges = arg('--from-edges', null);
  let pkgs;
  if (fromEdges) {
    const d = JSON.parse(fs.readFileSync(fromEdges, 'utf8'));
    const edges = d.edges ?? d;
    pkgs = [...new Set(edges.filter(e => e.kind === 'O1' || e.kind === 'O3').map(e => e.package))];
  } else {
    const p = argv.find(a => !a.startsWith('--'));
    if (!p) { console.error('用法: node tools/dsh-fetch-tarball.mjs <pkg> | --from-edges <file>'); process.exit(2); }
    pkgs = [p];
  }

  console.log(`取证包数: ${pkgs.length}`);
  const out = [];
  for (const pkg of pkgs) {
    const r = await fetchTarball(pkg);
    console.log(`  ${pkg.padEnd(40)} ${r.error ? 'ERR ' + r.error : `files=${r.fileCount} js=${r.jsCount} readme=${r.hasReadme}`}`);
    out.push({ pkg, version: r.version, fileCount: r.fileCount, jsCount: r.jsCount, hasReadme: r.hasReadme, error: r.error ?? null });
  }
  if (asJson) console.log(JSON.stringify(out, null, 1));
}
