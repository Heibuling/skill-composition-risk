#!/usr/bin/env node
/**
 * dsh-fetch-pkg.mjs —— prompt/I §8：按 npm/github 拉单个包，缓存到 data/dsh-pkg-js/
 *
 * 不覆盖 data/dsh-tarballs/（prompt F 的缓存）。复用其 untar 逻辑。
 *
 * 用法:
 *   node tools/dsh-fetch-pkg.mjs <npmPkg> [--out data/dsh-pkg-js]
 *   node tools/dsh-fetch-pkg.mjs --from-candidates eval/i-candidates.json --side A
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const OUT_ROOT = (() => {
  const i = process.argv.indexOf('--out');
  return i === -1 ? 'data/dsh-pkg-js' : process.argv[i + 1];
})();

/** 极简 tar 解析（不会丢你，只取普通文件） */
function untar(buf) {
  const out = [];
  let off = 0;
  while (off + 512 <= buf.length) {
    const header = buf.subarray(off, off + 512);
    if (header.every(b => b === 0)) break;
    const nameRaw = header.subarray(0, 100).toString('utf8').replace(/\0.*$/, '');
    const sizeStr = header.subarray(124, 136).toString('utf8').replace(/\0.*$/, '').trim();
    const size = parseInt(sizeStr, 8) || 0;
    const typeflag = String.fromCharCode(header[156]);
    off += 512;
    const data = buf.subarray(off, off + size);
    off += Math.ceil(size / 512) * 512;
    if (typeflag === '0' || typeflag === '\0') out.push({ name: nameRaw, data });
  }
  return out;
}

const safeName = s => String(s).replace(/[@/\\:*?"<>|]/g, '_');

export async function fetchPkg(pkg) {
  const dir = path.join(OUT_ROOT, safeName(pkg));
  const metaFile = path.join(dir, 'meta.json');
  if (fs.existsSync(metaFile)) {
    const m = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
    return { ...m, cached: true };
  }
  // registry metadata
  let meta;
  try {
    const r = await fetch(`https://registry.npmjs.org/${encodeURIComponent(pkg).replace('%40','@').replace('%2F','/')}/latest`,
      { headers: { 'user-agent': 'dsh-js-extract/1.0' }, signal: AbortSignal.timeout(20000) });
    if (!r.ok) return { pkg, error: `registry ${r.status}` };
    meta = await r.json();
  } catch (e) { return { pkg, error: 'registry ' + String(e.message).slice(0, 80) }; }

  const url = meta.dist?.tarball;
  if (!url) return { pkg, error: 'no tarball' };
  let buf;
  try {
    const r = await fetch(url, { headers: { 'user-agent': 'dsh-js-extract/1.0' }, signal: AbortSignal.timeout(60000) });
    if (!r.ok) return { pkg, error: `tarball ${r.status}` };
    buf = Buffer.from(await r.arrayBuffer());
  } catch (e) { return { pkg, error: 'tarball ' + String(e.message).slice(0, 80) }; }

  let entries;
  try { entries = untar(zlib.gunzipSync(buf)); }
  catch (e) { return { pkg, error: 'untar ' + String(e.message).slice(0, 60) }; }

  fs.mkdirSync(path.join(dir, 'js'), { recursive: true });
  const jsFiles = [];
  let readme = null;
  for (const e of entries) {
    const rel = e.name.replace(/^[^/]+\//, '');
    if (!rel) continue;
    if (/\.(m?js|cjs)$/.test(rel) && e.data.length < 2_000_000) {
      const flat = rel.replace(/[\/\\]/g, '__');
      fs.writeFileSync(path.join(dir, 'js', flat), e.data, 'utf8');
      jsFiles.push(rel);
    }
    if (/^readme(\.md|\.markdown|\.txt)?$/i.test(rel) && e.data.length < 500_000) {
      readme = e.data.toString('utf8');
      fs.writeFileSync(path.join(dir, 'README.md'), readme, 'utf8');
    }
  }
  const m = {
    pkg, version: meta.version ?? null, tarballBytes: buf.length,
    jsCount: jsFiles.length, jsFiles: jsFiles.slice(0, 50), hasReadme: !!readme,
    fetchedAt: new Date().toISOString(),
  };
  fs.writeFileSync(metaFile, JSON.stringify(m, null, 1), 'utf8');
  return { ...m, cached: false };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]).endsWith('dsh-fetch-pkg.mjs');
if (isMain) {
  const args = process.argv.slice(2);
  if (args.includes('--from-candidates')) {
    const candFile = args[args.indexOf('--from-candidates') + 1];
    const side = args.includes('--side') ? args[args.indexOf('--side') + 1] : 'A';
    const data = JSON.parse(fs.readFileSync(candFile, 'utf8'));
    const list = data[side] ?? [];
    const npm = list.filter(p => p.npm);
    console.log(`拉 ${npm.length} 个 npm 包（side=${side}）→ ${OUT_ROOT}`);
    let ok = 0, fail = 0, cached = 0;
    const fails = [];
    const CONC = 6;
    let cursor = 0;
    await Promise.all(Array.from({ length: CONC }, async () => {
      while (cursor < npm.length) {
        const p = npm[cursor++];
        const r = await fetchPkg(p.npm);
        if (r.error) { fail++; fails.push({ pkg: p.npm, error: r.error }); }
        else { ok++; if (r.cached) cached++; }
        if ((ok + fail) % 20 === 0) console.log(`  [${ok + fail}/${npm.length}] ok=${ok} fail=${fail}`);
      }
    }));
    console.log(`\n完成: ok=${ok} (cached ${cached}) fail=${fail}`);
    if (fails.length) console.log('失败样例:', JSON.stringify(fails.slice(0, 5), null, 1));
    fs.writeFileSync(path.join(OUT_ROOT, '_fetch-stats.json'), JSON.stringify({ ok, fail, cached, fails }, null, 1), 'utf8');
  } else {
    const pkg = args.find(a => !a.startsWith('--'));
    if (!pkg) { console.error('用法: node tools/dsh-fetch-pkg.mjs <npmPkg>'); process.exit(2); }
    const r = await fetchPkg(pkg);
    console.log(JSON.stringify(r, null, 1).slice(0, 400));
  }
}
