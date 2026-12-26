/**
 * LibreTV SourceList 生成器（内置清单版）
 * ------------------------------------------------------------------
 * 作用：内置一批候选采集接口/直播源，逐个实测「能不能真的搜出结果」，
 *      标注成人源，输出符合 LibreTV-SourceList v2 格式的 sources.json。
 *      无需再手动建 sources.txt / live.txt（建了会自动叠加合并）。
 *
 * 用法：node build-sources.mjs [清单目录]
 * 依赖：Node 18+（内置 fetch），无需 npm install
 * 可选环境变量：
 *   ENABLE_REMOTE=1   开启远程聚合候选（默认关闭）
 *   REMOTE_LISTS="url1,url2"  逗号分隔的公开源列表 txt 地址
 *   ALLOW_PRIVATE=1   允许内网地址（仅本地自测）
 *   EXCLUDE_ADULT=1   输出中剔除成人源（默认保留并打 isAdult 标记）
 */
import { readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(process.argv[2] ?? '.');
const TEST_WORDS = ['电影', '电视剧', '动漫']; // 依次试，命中即判可用
const TIMEOUT_MS = 10000;
const CONCURRENCY = 6;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

const ADULT_WORDS = ['伦理', '情色', '色情', '成人', '福利', '里番', '麻豆', '91', '18禁', 'av片', 'av网', '无码', '约啪', '探花'];

// ===== 内置点播候选（苹果 CMS 采集接口，时效性强，脚本会自动测活过滤）=====
const DEFAULT_VOD_SOURCES = [
  { name: '极速资源', url: 'https://jszyapi.com/api.php/provide/vod' },
  { name: '金蝉资源', url: 'https://jcaiji.com/api.php/provide/vod' },
  { name: '红牛资源', url: 'https://www.hnzyapi.com/api.php/provide/vod' },
  { name: '鱼乐资源', url: 'https://ylezhi.huaoyunapi.com/api.php/provide/vod' },
  { name: '天空资源', url: 'https://m389.com/api.php/provide/vod' },
  { name: '无尽资源', url: 'https://wujinzy.com/api.php/provide/vod' },
  { name: '光速资源', url: 'https://api.guangsuapi.com/api.php/provide/vod' },
  { name: '暴风资源', url: 'https://bfzyapi.com/api.php/provide/vod' },
  { name: '量子资源', url: 'https://cj.lziapi.com/api.php/provide/vod' },
  { name: '虎牙资源', url: 'https://www.huyaapi.com/api.php/provide/vod' },
  { name: '最大资源', url: 'https://zuidazy.me/api.php/provide/vod' },
  { name: '快车资源', url: 'https://caiji.kczyapi.com/api.php/provide/vod' },
  { name: '神速资源', url: 'https://capi.shenmazy.com/api.php/provide/vod' },
  { name: '飞速资源', url: 'https://www.feisuzyapi.com/api.php/provide/vod' },
  { name: '卧龙资源', url: 'https://cj.wolongzy.com/api.php/provide/vod' },
  { name: '小迷资源', url: 'https://xmlzy.com/api.php/provide/vod' },
  { name: '皮皮资源', url: 'https://piyipiaopiao.com/api.php/provide/vod' },
  { name: '番茄资源', url: 'https://www.fanqiezy.com/api.php/provide/vod' },
];

// ===== 内置直播候选（iptv-org 公开维护，相对稳定）=====
const DEFAULT_LIVE_SOURCES = [
  { name: 'IPTV-中国', url: 'https://iptv-org.github.io/iptv/countries/cn.m3u8' },
  { name: 'IPTV-综合', url: 'https://iptv-org.github.io/iptv/index.m3u8' },
];

/** 读取 "名称|地址" 或纯地址的清单文件；文件不存在返回 [] */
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
      if (i === -1) {
        try { return { name: new URL(l).hostname, url: l }; } catch { return null; }
      }
      return { name: l.slice(0, i).trim(), url: l.slice(i + 1).trim() };
    })
    .filter(Boolean);
}

/** 从远程 txt 抽取所有 http(s) URL（容错：兼容纯地址 / 名称|地址 / markdown）*/
async function fetchRemote(url) {
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': UA },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      redirect: 'follow',
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    const urls = text.match(/https?:\/\/[^\s'"<>,)）]+/g) || [];
    return [...new Set(urls)].map((u) => ({ name: safeHost(u), url: u }));
  } catch (e) {
    console.log(`[远程跳过] ${url} ${e.message}`);
    return [];
  }
}

const safeHost = (u) => { try { return new URL(u).hostname; } catch { return u.slice(0, 30); } };

/** 合并内置 + 本地文件 + 远程，按 url 去重 */
async function buildCandidates(file, defaults) {
  const fromFile = await readList(file);
  const fromRemote = process.env.ENABLE_REMOTE === '1'
    ? (await Promise.all((process.env.REMOTE_LISTS || '').split(',').map((s) => s.trim()).filter(Boolean).map(fetchRemote))).flat()
    : [];
  const all = [...defaults, ...fromFile, ...fromRemote];
  const seen = new Set();
  return all.filter((s) => {
    const key = s.url.replace(/\/+$/, '');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** 实测一个苹果 CMS 采集接口：搜索词能否返回非空列表 */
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

/** 轻量测活直播源：能 GET 到且含 m3u 标记即可用 */
async function probeLive(url) {
  const res = await fetch(url, {
    headers: { 'User-Agent': UA },
    signal: AbortSignal.timeout(TIMEOUT_MS),
    redirect: 'follow',
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const text = await res.text();
  if (!/#EXTM3U|#EXTINF/i.test(text)) throw new Error('不是有效 m3u 内容');
  return (text.match(/#EXTINF/gi) || []).length;
}

const isAdult = (s) => {
  const t = `${s.name} ${s.url}`.toLowerCase();
  return ADULT_WORDS.some((w) => t.includes(w.toLowerCase()));
};

const isPublic = (url) => {
  try {
    const u = new URL(url);
    if (!/^https?:$/.test(u.protocol)) return false;
    if (process.env.ALLOW_PRIVATE === '1') return true;
    const h = u.hostname;
    return !/^(localhost|127\.|10\.|192\.168\.|169\.254\.|\[?::1\]?$)/.test(h) && !/^172\.(1[6-9]|2\d|3[01])\./.test(h);
  } catch { return false; }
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

// ===== 主流程 =====
const vodCand = (await buildCandidates('sources.txt', DEFAULT_VOD_SOURCES)).filter((s) => {
  if (isPublic(s.url)) return true;
  console.log(`[跳过] 非公网地址：${s.url}`);
  return false;
});
const liveCand = (await buildCandidates('live.txt', DEFAULT_LIVE_SOURCES)).filter((s) => isPublic(s.url));

const report = [];

// 点播测活：依次试多个词，全部失败才判挂
const vodResults = await mapLimit(vodCand, CONCURRENCY, async (src) => {
  let lastErr = '';
  for (const w of TEST_WORDS) {
    try {
      const hits = await probe(src.url, w);
      if (hits.length) {
        report.push(`[可用] ${src.name}  「${w}」命中 ${hits.length} 条，例：${hits[0].vod_name ?? '-'}`);
        return { ...src, ok: true };
      }
      lastErr = `「${w}」返回空列表`;
    } catch (e) {
      lastErr = e.message; // 不立即 return，继续试下一个词
    }
  }
  report.push(`[失败] ${src.name}  ${lastErr || '能连通但搜不到内容'}`);
  return { ...src, ok: false };
});

// 直播测活
const liveResults = await mapLimit(liveCand, Math.min(3, liveCand.length) || 1, async (src) => {
  try {
    const n = await probeLive(src.url);
    report.push(`[直播可用] ${src.name}  含 ${n} 个频道`);
    return { ...src, ok: true };
  } catch (e) {
    report.push(`[直播失败] ${src.name}  ${e.message}`);
    return { ...src, ok: false };
  }
});

const okVod = vodResults.filter((r) => r.ok);
const okLive = liveResults.filter((r) => r.ok);

let sources = okVod.map((r) => ({
  name: r.name,
  url: r.url.replace(/\/+$/, ''),
  isAdult: isAdult(r),
}));
if (process.env.EXCLUDE_ADULT === '1') sources = sources.filter((s) => !s.isAdult);

const payload = {
  name: '我的 LibreTV 源列表',
  version: 2,
  sources,
  liveSources: okLive.map((l) => ({ name: l.name, url: l.url })),
};

await writeFile(path.join(ROOT, 'sources.json'), JSON.stringify(payload, null, 2), 'utf8');

const summary = [
  `生成时间：${new Date().toISOString()}`,
  `候选点播源 ${vodCand.length} 个，实测可用 ${okVod.length} 个；直播源候选 ${liveCand.length} 个，可用 ${okLive.length} 个；成人标记 ${sources.filter((s) => s.isAdult).length} 个`,
  '',
  ...report,
].join('\n');
await writeFile(path.join(ROOT, 'report.txt'), summary, 'utf8');
console.log(summary);
