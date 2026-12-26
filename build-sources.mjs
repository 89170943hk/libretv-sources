/**
 * LibreTV SourceList 生成器
 * ------------------------------------------------------------------
 * 作用：读取 sources.txt / live.txt 里的候选接口，逐个实测「能不能真的搜出结果」，
 *      标注成人源，输出符合 LibreTV-SourceList v2 格式的 sources.json，
 *      供 LibreTV「设置 → 源管理 → 数据源订阅」订阅，并可设 24 小时静默刷新。
 *
 * 用法：node build-sources.mjs [清单目录]
 * 依赖：Node 18+（内置 fetch），无需 npm install
 */
import { readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(process.argv[2] ?? '.');
const TEST_WORDS = ['电影', '电视剧']; // 用于验证「能搜出结果」
const TIMEOUT_MS = 8000;
const CONCURRENCY = 6;
const ADULT_WORDS = ['伦理', '情色', '色情', '成人', '福利', '里番', '麻豆', '91', '18禁', 'av片', 'av网', '无码', '约啪', '探花'];
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

/** 读取 "名称|地址" 或纯地址的清单文件 */
async function readList(file) {
  const p = path.join(ROOT, file);
  if (!existsSync(p)) return [];
  const text = await readFile(p, 'utf8');
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'))
    .map((l) => {
      const i = l.indexOf('|');
      return i === -1
        ? { name: new URL(l).hostname, url: l }
        : { name: l.slice(0, i).trim(), url: l.slice(i + 1).trim() };
    });
}

/** 实测一个 Apple CMS 采集接口：搜索词能否返回非空列表 */
async function probe(baseUrl, word) {
  const u = new URL(baseUrl);
  u.searchParams.set('ac', 'videolist');
  u.searchParams.set('wd', word);
  const res = await fetch(u, {
    headers: { 'User-Agent': UA, Accept: 'application/json,text/plain,*/*' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
    redirect: 'follow',
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = JSON.parse(await res.text());
  if (Number(json.code) !== 1 && !Array.isArray(json.list)) throw new Error('返回不是采集接口结构');
  const list = Array.isArray(json.list) ? json.list : [];
  return list.filter((x) => x && (x.vod_name || x.vod_id));
}

const isAdult = (s) => {
  const t = `${s.name} ${s.url}`.toLowerCase();
  return ADULT_WORDS.some((w) => t.includes(w.toLowerCase()));
};

const isPublic = (url) => {
  try {
    const u = new URL(url);
    if (!/^https?:$/.test(u.protocol)) return false;
    if (process.env.ALLOW_PRIVATE === '1') return true; // 仅本地自测用
    const h = u.hostname;
    return !/^(localhost|127\.|10\.|192\.168\.|169\.254\.|\[?::1\]?$)/.test(h) && !/^172\.(1[6-9]|2\d|3[01])\./.test(h);
  } catch {
    return false;
  }
};

async function mapLimit(items, limit, fn) {
  const out = [];
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (i < items.length) {
        const idx = i++;
        out[idx] = await fn(items[idx], idx);
      }
    }),
  );
  return out;
}

const cand = (await readList('sources.txt')).filter((s) => {
  if (isPublic(s.url)) return true;
  console.log(`[跳过] 非公网地址：${s.url}`);
  return false;
});
const lives = (await readList('live.txt')).filter((s) => isPublic(s.url));

const report = [];
const results = await mapLimit(cand, CONCURRENCY, async (src) => {
  for (const w of TEST_WORDS) {
    try {
      const hits = await probe(src.url, w);
      if (hits.length) {
        report.push(`[可用] ${src.name}  「${w}」命中 ${hits.length} 条，例：${hits[0].vod_name ?? '-'}`);
        return { ...src, ok: true, sample: hits[0].vod_name ?? '' };
      }
    } catch (e) {
      report.push(`[失败] ${src.name}  ${e.message}`);
      return { ...src, ok: false };
    }
  }
  report.push(`[空结果] ${src.name}  能连通但搜不到内容`);
  return { ...src, ok: false };
});

const ok = results.filter((r) => r.ok);
const payload = {
  name: '我的 LibreTV 源列表',
  version: 2,
  sources: ok.map((r) => ({
    name: r.name,
    url: r.url.replace(/\/+$/, ''),
    isAdult: isAdult(r),
  })),
  liveSources: lives.map((l) => ({ name: l.name, url: l.url })),
};

await writeFile(path.join(ROOT, 'sources.json'), JSON.stringify(payload, null, 2), 'utf8');
const summary = [
  `生成时间：${new Date().toISOString()}`,
  `候选点播源 ${cand.length} 个，实测可用 ${ok.length} 个；直播源 ${lives.length} 个；成人标记 ${payload.sources.filter((s) => s.isAdult).length} 个`,
  '',
  ...report,
].join('\n');
await writeFile(path.join(ROOT, 'report.txt'), summary, 'utf8');
console.log(summary);
