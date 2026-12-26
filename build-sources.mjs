/**
 * LibreTV SourceList 生成器（自动发现版 v2）
 * 用法：node build-sources.mjs [清单目录]
 * 依赖：Node 18+（内置 fetch），无需 npm install
 *
 * 源发现三级机制：
 *   L0 内置保底候选（DEFAULT_VOD_SOURCES）
 *   L1 抓取 SEED_PAGES / DISCOVER_SEEDS 指定的聚合清单页，正则抠出所有采集接口
 *   L2 本地 sources.txt + 远程 REMOTE_LISTS（手动补充）
 * 全部合并去重后统一测活，只有真能搜到内容的才写入 sources.json
 */
import { readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(process.argv[2] ?? '.');
const TEST_WORDS = ['电影', '电视剧', '动漫'];
const TIMEOUT_MS = 10000;
const CONCURRENCY = 6;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

const ADULT_WORDS = ['伦理', '情色', '色情', '成人', '福利', '里番', '麻豆', '91', '18禁', 'av片', 'av网', '无码', '约啪', '探花'];

// ===== L1：自动发现的种子页面 =====
// 必须是「采集接口大全」类的纯文本/JSON 文件，且 raw 链接能在浏览器直接打开。
// 这里刻意留空：请把你核验过可用的地址填进来，或用环境变量 DISCOVER_SEEDS 追加。
const SEED_PAGES = [
  // 'https://raw.githubusercontent.com/xxx/xxx/main/vod.txt',
];

// ===== L0：内置保底候选 =====
// 前 6 个是你 report.txt 里连续两轮实测通过的，稳定。
// 后面几个是待验证补充项，挂了会自动被过滤掉，不影响产出。
const DEFAULT_VOD_SOURCES = [
  { name: '极速资源', url: 'https://jszyapi.com/api.php/provide/vod' },
  { name: '光速资源', url: 'https://api.guangsuapi.com/api.php/provide/vod' },
  { name: '暴风资源', url: 'https://bfzyapi.com/api.php/provide/vod' },
  { name: '最大资源', url: 'https://zuidazy.me/api.php/provide/vod' },
  { name: '虎牙资源', url: 'https://www.huyaapi.com/api.php/provide/vod' },
  { name: '量子资源', url: 'https://cj.lziapi.com/api.php/provide/vod' },
  { name: '红牛资源(新)', url: 'https://www.hongniuzy2.com/api.php/provide/vod/' },
  { name: '火狐资源', url: 'https://hhzyapi.com/api.php/provide/vod' },
  { name: '奇虎资源', url: 'https://caiji.qhzyapi.com/api.php/provide/vod' },
  { name: '天堂资源', url: 'http://vipmv.cc/api.php/provide/vod' },
  { name: '乐活影视', url: 'http://lehootv.com/api.php/provide/vod' },
  { name: '酷点资源', url: 'http://api.kuapi.cc/api.php/provide/vod' },
  { name: '海外看资源', url: 'http://haiwaikan.com/api.php/provide/vod' },
  { name: '饭团影视', url: 'https://www.fantuan.tv/api.php/provide/vod/' },
];

// ===== 直播候选 =====
// 注意：Actions runner 在海外，国内台常限制境外 IP，可能出现 CI 测不出但本地能播。
// 若持续 404，请到 github.com/iptv-org/iptv 的 README「How to use」段落照抄实际链接。
const DEFAULT_LIVE_SOURCES = [
  { name: 'IPTV-中国', url: 'https://iptv-org.github.io/iptv/countries/cn.m3u' },
  { name: 'IPTV-综合', url: 'https://iptv-org.github.io/iptv/index.m3u' },
];

/* ---------------- 工具函数 ---------------- */

const safeHost = (u) => { try { return new URL(u).hostname; } catch { return u.slice(0, 30); } };

/** 规范化采集接口 URL：去掉尾部斜杠、丢掉 ac/pg/wd 等查询串 */
function normalizeApiUrl(raw) {
  let u = String(raw || '').trim();
  u = u.replace(/\/+$/, '');
  const q = u.indexOf('?');
  if (q > -1 && /[?&](ac|pg|wd|t|h)=/.test(u.slice(q))) u = u.slice(0, q);
  return u;
}

/** 判断是否像采集接口（放宽匹配，兼容 /from/xxx 形式） */
const looksLikeApi = (u) => /api\.php\/provide\/vod/i.test(u) || /inc\/api\.php/i.test(u);

/** 通用抓取：返回文本；失败返回 null（不抛异常，保证整体不中断） */
async function grabText(url) {
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': UA, Accept: 'application/json,text/plain,*/*' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      redirect: 'follow',
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    if (!text || !text.trim()) throw new Error('响应内容为空');
    return text;
  } catch (e) {
    console.log(`[抓取跳过] ${url} ${e.message}`);
    return null;
  }
}

/** L1 核心：从任意文本（txt/json/md 均可）里抠出所有采集接口地址 */
function extractApis(text, sourceTag) {
  if (!text) return [];
  const found = text.match(/https?:\/\/[^\s"'<>,\\)\]，、】]+/g) || [];
  const hits = [];
  for (const raw of found) {
    const url = normalizeApiUrl(raw);
    if (looksLikeApi(url)) hits.push({ name: safeHost(url), url, from: sourceTag });
  }
  return hits;
}

/** 读取 "名称|地址" 或纯地址的本地清单；文件不存在返回 [] */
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
        try { return { name: new URL(l).hostname, url: normalizeApiUrl(l) }; } catch { return null; }
      }
      return { name: l.slice(0, i).trim(), url: normalizeApiUrl(l.slice(i + 1)) };
    })
    .filter(Boolean);
}

/** 按规范化后的 url 合并去重 */
function dedupe(list) {
  const seen = new Set();
  const out = [];
  for (const s of list) {
    if (!s || !s.url) continue;
    const key = s.url.replace(/\/+$/, '').toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(s);
  }
  return out;
}

/* ---------------- 源发现主流程 ---------------- */

async function discover() {
  const pools = [];

  // L0 内置
  pools.push(DEFAULT_VOD_SOURCES.map((s) => ({ ...s, url: normalizeApiUrl(s.url), from: '内置' })));

  // L2a 本地文件
  pools.push((await readList('sources.txt')).map((s) => ({ ...s, from: 'sources.txt' })));

  // L2b 远程清单
  for (const u of (process.env.REMOTE_LISTS || '').split(',').map((x) => x.trim()).filter(Boolean)) {
    const t = await grabText(u);
    const apis = extractApis(t, 'REMOTE');
    console.log(`[远程清单] ${u} → 提取到 ${apis.length} 个采集接口`);
    pools.push(apis);
  }

  // L1 自动发现
  if (process.env.ENABLE_DISCOVER !== '0') {
    const seeds = [...SEED_PAGES];
    for (const s of (process.env.DISCOVER_SEEDS || '').split(',').map((x) => x.trim()).filter(Boolean)) {
      seeds.push(s);
    }
    if (!seeds.length) {
      console.log('[自动发现] 未配置任何种子页（SEED_PAGES / DISCOVER_SEEDS 均为空），本层跳过');
    }
    for (const page of seeds) {
      const text = await grabText(page);
      const apis = extractApis(text, '自动发现');
      console.log(`[自动发现] ${page} → 提取到 ${apis.length} 个采集接口`);
      pools.push(apis);
    }
  }

  const MAX = Number(process.env.MAX_CANDIDATES || 120);
  const all = dedupe(pools.flat());
  const pub = all.filter((s) => isPublic(s.url));
  const trimmed = pub.slice(0, MAX);
  if (pub.length > MAX) {
    console.log(`[提示] 候选 ${pub.length} 个超过上限 ${MAX}，仅测前 ${MAX} 个（可调 MAX_CANDIDATES）`);
  }
  return trimmed;
}

/* ---------------- 测活 ---------------- */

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

  const raw = await res.text();
  if (raw.trimStart().startsWith('<')) {
    throw new Error('返回 HTML 而非 JSON（疑似被拦截）');
  }
  let json;
  try { json = JSON.parse(raw); } catch { throw new Error('JSON 解析失败'); }

  if (Number(json.code) !== 1 && !Array.isArray(json.list)) throw new Error('不是采集接口结构');
  const list = Array.isArray(json.list) ? json.list : [];
  return list.filter((x) => x && (x.vod_name || x.vod_id));
}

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

/* ---------------- 主流程 ---------------- */

const vodCand = await discover();
const liveCand = dedupe([
  ...DEFAULT_LIVE_SOURCES,
  ...(await readList('live.txt')),
]).filter((s) => isPublic(s.url));

const report = [];
report.push(`候选来源分布：内置 ${DEFAULT_VOD_SOURCES.length}｜自动发现+远程新增 ${Math.max(0, vodCand.length - DEFAULT_VOD_SOURCES.length)}｜合计 ${vodCand.length}`);

// 点播测活：多个词全失败才判挂
const vodResults = await mapLimit(vodCand, CONCURRENCY, async (src) => {
  let lastErr = '';
  for (const w of TEST_WORDS) {
    try {
      const hits = await probe(src.url, w);
      if (hits.length) {
        report.push(`[可用] ${src.name}(${src.from || '?'})  「${w}」命中 ${hits.length} 条，例：${hits[0].vod_name ?? '-'}`);
        return { ...src, ok: true };
      }
      lastErr = `「${w}」返回空列表`;
    } catch (e) {
      lastErr = e.message;
    }
  }
  report.push(`[失败] ${src.name}(${src.from || '?'})  ${lastErr || '能连通但搜不到内容'}`);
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
