#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { createHash } from 'node:crypto';

const ROOT = process.cwd();
const OUTPUT_FILE = path.join(ROOT, 'sources.json');
const REPORT_FILE = path.join(ROOT, 'report.txt');
const POOL_FILE = path.join(ROOT, 'upstream-pool.json');
const EXTRA_CONFIG_FILE = path.join(ROOT, 'upstreams.json');

const GITHUB_TOKEN = process.env.GITHUB_TOKEN || '';
const DISABLE_DISCOVERY =
  process.env.DISABLE_DISCOVERY === 'true' ||
  process.env.DISABLE_DISCOVERY === '1';

const VOD_PROBE_KEYWORDS = (process.env.VOD_PROBE_KEYWORDS || '电影,电视剧')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

const CONFIG = {
  // 点播：主用 8 + 备用 6，避免本地并发搜索雪崩
  maxVodPrimary: Number(process.env.MAX_VOD_PRIMARY || 8),
  maxVodBackup: Number(process.env.MAX_VOD_BACKUP || 6),
  minVodFallback: 5,

  // 直播精简到 24，减少加载压力
  maxLive: Number(process.env.MAX_LIVE || 24),
  minLiveFallback: 6,

  concurrencyUpstream: 6,
  concurrencyVod: 10,
  concurrencyLive: 8,

  timeoutUpstreamMs: 10000,
  timeoutVodMs: 5500,
  timeoutLiveMs: 8000,

  maxJsonBytes: 4 * 1024 * 1024,
  maxVodProbeBytes: 220 * 1024,
  maxLiveBytes: 180 * 1024,

  maxVodCandidates: 180,
  maxLiveCandidates: 180,

  maxMultiRepoFetch: 8,

  // 指纹/相似度
  titleSampleLimit: 20,
  titleSimilarityThreshold: 0.82,
  minTitlesForSimilarity: 5,

  // pool / discovery limits
  maxConfigUpstreamsPerRun: 26,
  maxNewDiscoveredPerRun: 6,
  maxProbationPerRun: 4,
  maxPoolEntries: 140,
  maxSearchCalls: GITHUB_TOKEN ? 3 : 1,
  maxContentsCalls: GITHUB_TOKEN ? 8 : 2,
  maxSearchResultsPerQuery: 6,
  maxFailBeforeDisable: 4,
  maxZeroContributionBeforeDisable: 4,

  skipProbe: process.env.SKIP_PROBE === 'true' || process.env.SKIP_PROBE === '1',
};

const DEFAULT_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  Accept: 'application/json, text/plain, */*',
  'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
};

const DEFAULT_UPSTREAMS = {
  libretv: [
    'https://raw.githubusercontent.com/wangjian2056/libretv-sources/main/sources.json',
    'https://raw.githubusercontent.com/e915779-rgb/libretv-sources/main/sources.json',
    'https://raw.githubusercontent.com/dannyvxe88/libretv-sources/main/libretv-sources.json',
    'https://raw.githubusercontent.com/haojun19980728-prog/libretv-source-list/main/libretv-sources.json',
    'https://raw.githubusercontent.com/rss1126/libretv-sources/main/libretv-sources.json',
  ],
  tvbox: [
    'https://raw.githubusercontent.com/TVboxorg/TVbox/main/dist/official.json',
    'https://raw.githubusercontent.com/a97083435/tvboxniu/main/tvbox.json',
    'https://raw.githubusercontent.com/gaotianliuyun/gao/master/js.json',
    'https://raw.githubusercontent.com/gaotianliuyun/gao/master/0821.json',
  ],
  directVod: [
    { name: '量子资源', url: 'https://cj.lziapi.com/api.php/provide/vod/' },
    { name: '非凡资源', url: 'https://api.ffzyapi.com/api.php/provide/vod/' },
    { name: '无尽资源', url: 'https://api.wujinapi.me/api.php/provide/vod/' },
    { name: '暴风资源', url: 'https://bfzyapi.com/api.php/provide/vod/' },
    { name: '如意资源', url: 'https://api.ryzyapi.com/provide/vod/' },
    { name: '金鹰资源', url: 'https://jyzyapi.com/api.php/provide/vod/' },
    { name: '红牛资源', url: 'https://www.hongniuzy2.com/api.php/provide/vod/' },
    { name: '百度资源', url: 'https://api.apibdzy.com/api.php/provide/vod/' },
    { name: '光速资源', url: 'https://api.guangsuapi.com/api.php/provide/vod/' },
    { name: '卧龙资源', url: 'https://collect.wolongzyw.com/api.php/provide/vod/' },
    { name: '最大资源', url: 'https://api.zuidapi.com/api.php/provide/vod/' },
    { name: '快看资源', url: 'https://api.kuaikan-api.com/api.php/provide/vod/' },
  ],
  directLive: [
    { name: '范明明 IPTV', url: 'https://raw.githubusercontent.com/fanmingming/live/main/tv/m3u/iptv.m3u' },
    { name: 'vbskycn IPTV', url: 'https://raw.githubusercontent.com/vbskycn/iptv/master/tv/iptv4.m3u' },
    { name: 'YanG Gather', url: 'https://raw.githubusercontent.com/YanG-1989/m3u/main/Gather.m3u' },
    { name: 'iptv-org 中国', url: 'https://iptv-org.github.io/iptv/countries/cn.m3u' },
  ],
};

const ORIGIN_WEIGHT = {
  manual: 45,
  seed: 32,
  libretv: 30,
  tvbox: 20,
  history: 15,
  direct: 12,
  discovered: 18,
};

const ADULT_RE = /\b(18\+|adult|porn)\b|成人|色情|福利|里番|禁播|伦理|午夜/i;
const CMS_URL_RE = /provide\/vod|apijson\.php|\/api\.php\//i;

const apiStats = {
  searchCalls: 0,
  contentsCalls: 0,
  rateLimitRemaining: null,
  rateLimitLimit: null,
  stoppedByRateLimit: false,
  errors: [],
};

function nowIso() {
  return new Date().toISOString();
}

function daysAgoDate(days) {
  return new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
}

function isPrivateHost(hostname) {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h === '0.0.0.0' || h === '::1') return true;
  if (h.startsWith('127.') || h.startsWith('10.') || h.startsWith('192.168.')) return true;
  if (h.startsWith('169.254.')) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(h)) return true;
  if (h.startsWith('fc') || h.startsWith('fd')) return true;
  if (h.endsWith('.local')) return true;
  return false;
}

function normalizeHttpUrl(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const s = raw.trim();
  if (!/^https?:\/\//i.test(s)) return null;
  try {
    const u = new URL(s);
    if (!['http:', 'https:'].includes(u.protocol)) return null;
    if (isPrivateHost(u.hostname)) return null;
    u.hash = '';
    return u.toString().replace(/\/+$/, '');
  } catch {
    return null;
  }
}

function normalizeVodRoot(rawUrl) {
  try {
    const u = new URL(rawUrl);
    const p = u.pathname.replace(/\/+$/, '');
    return `${u.hostname.toLowerCase()}${p.toLowerCase()}`;
  } catch {
    return rawUrl.toLowerCase();
  }
}

function cleanName(name, fallbackUrl) {
  let n = String(name || '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!n) {
    try {
      n = new URL(fallbackUrl).hostname.replace(/^www\./i, '');
    } catch {
      n = '未命名源';
    }
  }
  return n.slice(0, 48);
}

function tryParseJson(text) {
  const t = String(text || '').trim().replace(/^\uFEFF/, '');
  if (!t) return null;
  try {
    return JSON.parse(t);
  } catch {
    return null;
  }
}

async function fetchLimited(
  url,
  { timeoutMs = 8000, maxBytes = 512 * 1024, headers = {} } = {}
) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const started = Date.now();

  try {
    const res = await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: { ...DEFAULT_HEADERS, ...headers },
    });

    const contentType = res.headers.get('content-type') || '';

    if (!res.ok) {
      try {
        await res.body?.cancel();
      } catch {}
      return {
        ok: false,
        status: res.status,
        contentType,
        text: '',
        latencyMs: Date.now() - started,
        error: `HTTP ${res.status}`,
      };
    }

    let text = '';
    let truncated = false;

    if (res.body) {
      const reader = res.body.getReader();
      const decoder = new TextDecoder('utf-8', { fatal: false });
      let total = 0;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        total += value.byteLength;
        if (total > maxBytes) {
          const remain = maxBytes - (total - value.byteLength);
          if (remain > 0) {
            text += decoder.decode(value.subarray(0, remain), { stream: true });
          }
          truncated = true;
          try {
            await reader.cancel();
          } catch {}
          break;
        }
        text += decoder.decode(value, { stream: true });
      }
      text += decoder.decode();
    } else {
      text = await res.text();
    }

    return {
      ok: true,
      status: res.status,
      contentType,
      text,
      truncated,
      latencyMs: Date.now() - started,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      contentType: '',
      text: '',
      latencyMs: Date.now() - started,
      error: err?.name === 'AbortError' ? 'timeout' : String(err?.message || err),
    };
  } finally {
    clearTimeout(timer);
  }
}

function toJsDelivr(url) {
  if (!url.startsWith('https://raw.githubusercontent.com/')) return null;
  const rest = url.slice('https://raw.githubusercontent.com/'.length);
  const parts = rest.split('/');
  if (parts.length < 4) return null;
  const [user, repo, branch, ...fileParts] = parts;
  const file = fileParts.join('/');
  return `https://cdn.jsdelivr.net/gh/${user}/${repo}@${branch}/${file}`;
}

async function fetchConfig(url) {
  const candidates = [url];

  if (url.includes('/main/')) candidates.push(url.replace('/main/', '/master/'));
  else if (url.includes('/master/')) candidates.push(url.replace('/master/', '/main/'));

  const jsd = toJsDelivr(url);
  if (jsd) candidates.push(jsd);

  let last = null;

  for (const u of candidates) {
    const res = await fetchLimited(u, {
      timeoutMs: CONFIG.timeoutUpstreamMs,
      maxBytes: CONFIG.maxJsonBytes,
    });

    if (res.ok) return { ...res, finalUrl: u };

    last = { ...res, finalUrl: u };
    if (res.status !== 404 && res.status !== 403) break;
  }

  return last;
}

function githubHeaders() {
  const h = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'LibreTV-Auto-Sources/3.0',
  };
  if (GITHUB_TOKEN) h.Authorization = `Bearer ${GITHUB_TOKEN}`;
  return h;
}

async function githubApiGet(endpoint) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);

  try {
    const res = await fetch(`https://api.github.com${endpoint}`, {
      method: 'GET',
      signal: controller.signal,
      headers: githubHeaders(),
    });

    const remaining = res.headers.get('x-ratelimit-remaining');
    const limit = res.headers.get('x-ratelimit-limit');
    if (remaining !== null) apiStats.rateLimitRemaining = Number(remaining);
    if (limit !== null) apiStats.rateLimitLimit = Number(limit);

    if (res.status === 403 || res.status === 429) {
      const retryAfter = res.headers.get('retry-after');
      apiStats.stoppedByRateLimit = true;
      apiStats.errors.push(
        `API ${endpoint} -> HTTP ${res.status}${retryAfter ? ` retry-after=${retryAfter}` : ''}`
      );
      return { ok: false, status: res.status, data: null };
    }

    if (!res.ok) {
      apiStats.errors.push(`API ${endpoint} -> HTTP ${res.status}`);
      return { ok: false, status: res.status, data: null };
    }

    const data = await res.json();
    return { ok: true, status: res.status, data };
  } catch (err) {
    apiStats.errors.push(
      `API ${endpoint} -> ${err?.name === 'AbortError' ? 'timeout' : String(err?.message || err)}`
    );
    return { ok: false, status: 0, data: null };
  } finally {
    clearTimeout(timer);
  }
}

async function loadExtraUpstreams() {
  try {
    const raw = await fs.readFile(EXTRA_CONFIG_FILE, 'utf8');
    const data = JSON.parse(raw);
    return {
      libretv: Array.isArray(data.libretv) ? data.libretv : [],
      tvbox: Array.isArray(data.tvbox) ? data.tvbox : [],
      directVod: Array.isArray(data.directVod) ? data.directVod : [],
      directLive: Array.isArray(data.directLive) ? data.directLive : [],
    };
  } catch {
    return null;
  }
}

async function loadExisting() {
  try {
    const raw = await fs.readFile(OUTPUT_FILE, 'utf8');
    const data = JSON.parse(raw);
    return {
      vod: Array.isArray(data.sources) ? data.sources : [],
      live: Array.isArray(data.liveSources) ? data.liveSources : [],
    };
  } catch {
    return { vod: [], live: [] };
  }
}

async function loadPoolFile() {
  try {
    const raw = await fs.readFile(POOL_FILE, 'utf8');
    const data = JSON.parse(raw);
    if (data && Array.isArray(data.entries)) return data;
  } catch {}
  return { version: 1, updatedAt: nowIso(), entries: [] };
}

function createPoolEntry({ url, kind, name, source, status = 'active', priority = 0 }) {
  return {
    url,
    kind,
    name: name || '',
    source,
    status,
    priority,
    successCount: 0,
    failCount: 0,
    zeroContributionCount: 0,
    lastSuccessAt: null,
    lastFailAt: null,
    lastCheckedAt: null,
    lastError: null,
    lastVodCandidates: 0,
    lastLiveCandidates: 0,
    lastAliveVod: 0,
    lastAliveLive: 0,
    firstSeenAt: nowIso(),
  };
}

function inferKindFromUrl(url, fallbackKind = 'libretv') {
  const lower = url.toLowerCase();
  if (/\.(m3u8?|txt)(\?|$)/i.test(lower)) return 'live';
  if (lower.includes('tvbox') || lower.includes('config.json')) return 'tvbox';
  if (lower.includes('libretv') || lower.includes('sources.json')) return 'libretv';
  return fallbackKind;
}

function normalizePool(pool) {
  const map = new Map();

  for (const raw of pool.entries || []) {
    const url = normalizeHttpUrl(raw?.url);
    if (!url) continue;
    const kind = raw.kind || inferKindFromUrl(url);
    map.set(url, {
      ...createPoolEntry({
        url,
        kind,
        name: raw.name || '',
        source: raw.source || 'discovered',
        status: raw.status || 'active',
        priority: Number(raw.priority) || 0,
      }),
      ...raw,
      url,
      kind,
      status: raw.status || 'active',
    });
  }

  return map;
}

function addPoolCandidate(map, { url, kind, name, source, status = 'active', priority = 0 }) {
  const u = normalizeHttpUrl(url);
  if (!u) return null;

  if (map.has(u)) {
    const e = map.get(u);
    const rank = { manual: 3, seed: 2, discovered: 1, history: 0 };
    if ((rank[source] || 0) > (rank[e.source] || 0)) {
      e.source = source;
      e.status = status;
    }
    if (!e.name && name) e.name = name;
    return e;
  }

  const entry = createPoolEntry({ url: u, kind, name, source, status, priority });
  map.set(u, entry);
  return entry;
}

function syncSeedAndManual(poolMap, extra) {
  let added = 0;

  const push = (item, kind, source, status = 'active') => {
    const obj = typeof item === 'string' ? { name: '', url: item } : item;
    const url = normalizeHttpUrl(obj?.url);
    if (!url) return;
    if (ADULT_RE.test(String(obj?.name || ''))) return;
    const existed = poolMap.has(url);
    addPoolCandidate(poolMap, {
      url,
      kind,
      name: obj.name || '',
      source,
      status,
      priority: source === 'manual' ? 100 : 50,
    });
    if (!existed) added++;
  };

  for (const x of DEFAULT_UPSTREAMS.libretv) push(x, 'libretv', 'seed');
  for (const x of DEFAULT_UPSTREAMS.tvbox) push(x, 'tvbox', 'seed');
  for (const x of DEFAULT_UPSTREAMS.directVod) push(x, 'vod', 'seed');
  for (const x of DEFAULT_UPSTREAMS.directLive) push(x, 'live', 'seed');

  if (extra) {
    for (const x of extra.libretv) push(x, 'libretv', 'manual');
    for (const x of extra.tvbox) push(x, 'tvbox', 'manual');
    for (const x of extra.directVod) push(x, 'vod', 'manual');
    for (const x of extra.directLive) push(x, 'live', 'manual');
  }

  return added;
}

function rawUrlForRepo(fullName, branch, filePath) {
  const encoded = filePath
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  return `https://raw.githubusercontent.com/${fullName}/${encodeURIComponent(branch)}/${encoded}`;
}

async function discoverUpstreams(poolMap) {
  if (DISABLE_DISCOVERY) {
    return { searched: 0, added: 0, checkedRepos: 0 };
  }

  const since = daysAgoDate(90);
  const queries = [
    `libretv-sources in:name,description pushed:>${since}`,
    `libretv source in:name,description,readme pushed:>${since}`,
    `tvbox config in:name,description pushed:>${since}`,
  ];

  const repos = [];
  const seenRepo = new Set();

  for (const q of queries) {
    if (apiStats.searchCalls >= CONFIG.maxSearchCalls) break;
    if (apiStats.stoppedByRateLimit) break;
    if (apiStats.rateLimitRemaining !== null && apiStats.rateLimitRemaining <= 5) {
      apiStats.stoppedByRateLimit = true;
      break;
    }

    apiStats.searchCalls++;
    const endpoint =
      `/search/repositories?q=${encodeURIComponent(q)}` +
      `&sort=updated&order=desc&per_page=${CONFIG.maxSearchResultsPerQuery}`;

    const res = await githubApiGet(endpoint);
    if (!res.ok || !res.data?.items) continue;

    for (const repo of res.data.items) {
      if (!repo?.full_name || seenRepo.has(repo.full_name)) continue;
      seenRepo.add(repo.full_name);
      repos.push(repo);
    }
  }

  let added = 0;
  let checkedRepos = 0;

  const likelyFileNames = [
    { path: 'sources.json', kind: 'libretv' },
    { path: 'libretv-sources.json', kind: 'libretv' },
    { path: 'tvbox.json', kind: 'tvbox' },
    { path: 'config.json', kind: 'tvbox' },
    { path: 'live.m3u', kind: 'live' },
  ];

  for (const repo of repos) {
    if (added >= CONFIG.maxNewDiscoveredPerRun) break;
    if (apiStats.stoppedByRateLimit) break;

    const fullName = repo.full_name;
    const branch = repo.default_branch || 'main';

    let files = [];
    if (
      apiStats.contentsCalls < CONFIG.maxContentsCalls &&
      (apiStats.rateLimitRemaining === null || apiStats.rateLimitRemaining > 10)
    ) {
      apiStats.contentsCalls++;
      checkedRepos++;
      const endpoint = `/repos/${fullName}/contents?ref=${encodeURIComponent(branch)}`;
      const res = await githubApiGet(endpoint);

      if (res.ok && Array.isArray(res.data)) {
        files = res.data
          .filter((f) => f?.type === 'file' && typeof f.name === 'string')
          .filter((f) => {
            const n = f.name.toLowerCase();
            return (
              /^(sources|libretv[-_]?sources|tvbox|config|api)\.json$/.test(n) ||
              /live.*\.(m3u|m3u8|txt)$/.test(n) ||
              /^(tv|iptv).*\.(m3u|m3u8|txt)$/.test(n)
            );
          })
          .slice(0, 3)
          .map((f) => {
            const n = f.name.toLowerCase();
            let kind = 'libretv';
            if (/live|m3u|txt/.test(n)) kind = 'live';
            else if (/tvbox|config/.test(n)) kind = 'tvbox';
            return { path: f.path || f.name, kind };
          });
      }
    }

    if (files.length === 0) {
      files = likelyFileNames.slice(0, 2);
    }

    for (const f of files) {
      if (added >= CONFIG.maxNewDiscoveredPerRun) break;
      const url = rawUrlForRepo(fullName, branch, f.path);
      if (poolMap.has(url)) continue;

      addPoolCandidate(poolMap, {
        url,
        kind: f.kind,
        name: `${repo.name || fullName} / ${f.path}`,
        source: 'discovered',
        status: 'probation',
        priority: 10,
      });
      added++;
    }
  }

  return { searched: repos.length, added, checkedRepos };
}

function extractCandidatesFromJson(data) {
  const vod = [];
  const live = [];
  const multiRepo = [];

  const pushVod = (name, rawUrl, isAdult = false) => {
    const url = normalizeHttpUrl(rawUrl);
    if (!url) return;
    if (isAdult || ADULT_RE.test(String(name || ''))) return;
    vod.push({ name: cleanName(name, url), url, isAdult: false });
  };

  const pushLive = (name, rawUrl) => {
    const url = normalizeHttpUrl(rawUrl);
    if (!url) return;
    live.push({ name: cleanName(name, url), url });
  };

  const walk = (node) => {
    if (!node) return;

    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }

    if (typeof node !== 'object') return;

    if (Array.isArray(node.sources)) {
      for (const item of node.sources) {
        if (!item || typeof item !== 'object') continue;
        const rawUrl = item.url || item.api;
        if (!rawUrl) continue;
        const url = normalizeHttpUrl(rawUrl);
        if (!url) continue;
        const looksLive =
          /\.(m3u8?|txt)(\?|$)/i.test(url) && (item.epg || item.isLive);
        if (looksLive) pushLive(item.name, url);
        else pushVod(item.name, url, Boolean(item.isAdult));
      }
    }

    if (Array.isArray(node.liveSources)) {
      for (const item of node.liveSources) {
        if (!item || typeof item !== 'object') continue;
        const rawUrl = item.url || item.api;
        if (rawUrl) pushLive(item.name, rawUrl);
      }
    }

    if (Array.isArray(node.sites)) {
      for (const item of node.sites) {
        if (!item || typeof item !== 'object') continue;
        const rawUrl = item.api || item.url;
        if (!rawUrl) continue;
        const url = normalizeHttpUrl(rawUrl);
        if (!url) continue;

        const type = item.type;
        const isCmsType =
          type === 1 ||
          type === '1' ||
          (type === undefined && CMS_URL_RE.test(url));
        const isSpider = /csp_/i.test(url) || /\.jar(\?|$)/i.test(url);

        if (isCmsType && !isSpider) {
          pushVod(item.name, url, Boolean(item.isAdult));
        }
      }
    }

    if (Array.isArray(node.lives)) {
      for (const item of node.lives) {
        if (!item || typeof item !== 'object') continue;
        if (item.url) pushLive(item.name, item.url);
      }
    } else if (
      node.lives &&
      typeof node.lives === 'object' &&
      !Array.isArray(node.lives)
    ) {
      for (const [k, v] of Object.entries(node.lives)) {
        if (v && typeof v === 'object' && v.url) pushLive(v.name || k, v.url);
      }
    }

    if (Array.isArray(node.urls)) {
      for (const item of node.urls) {
        if (!item || typeof item !== 'object') continue;
        const url = normalizeHttpUrl(item.url);
        if (url) multiRepo.push({ name: item.name || '', url });
      }
    }

    if (typeof node.api === 'string') {
      const url = normalizeHttpUrl(node.api);
      if (url && CMS_URL_RE.test(url)) {
        pushVod(node.name, url, Boolean(node.isAdult));
      }
    }
  };

  walk(data);
  return { vod, live, multiRepo };
}

async function mapPool(items, limit, worker) {
  const results = new Array(items.length);
  let idx = 0;

  async function run() {
    while (true) {
      const i = idx++;
      if (i >= items.length) break;
      try {
        results[i] = await worker(items[i], i);
      } catch (err) {
        results[i] = {
          ...items[i],
          alive: false,
          error: String(err?.message || err),
        };
      }
    }
  }

  const n = Math.min(Math.max(1, limit), items.length);
  await Promise.all(Array.from({ length: n }, run));
  return results;
}

function addCandidate(map, item, origin, order, originUrl = null) {
  const url = normalizeHttpUrl(item.url);
  if (!url) return false;
  if (item.isAdult || ADULT_RE.test(String(item.name || ''))) return false;

  const name = cleanName(item.name, url);

  if (map.has(url)) {
    const existing = map.get(url);
    const fallbackHost = (() => {
      try {
        return new URL(existing.url).hostname.replace(/^www\./i, '');
      } catch {
        return '';
      }
    })();
    if (existing.name === fallbackHost && name && name !== fallbackHost) {
      existing.name = name;
    }
    return false;
  }

  map.set(url, {
    name,
    url,
    origin,
    originUrl,
    order,
  });
  return true;
}

function buildProbeUrl(baseUrl, params) {
  return baseUrl.includes('?') ? `${baseUrl}&${params}` : `${baseUrl}?${params}`;
}

function looksLikeChallengeOrHtml(text) {
  const t = (text || '').trim().toLowerCase();
  if (!t) return true;
  if (t.startsWith('<!doctype html') || t.startsWith('<html')) return true;
  if (t.includes('cloudflare') && t.includes('challenge')) return true;
  if (t.includes('just a moment')) return true;
  return false;
}

function extractVodFingerprint(json) {
  const list = Array.isArray(json?.list) ? json.list : [];
  const titles = [];
  const titleSet = new Set();
  const playFroms = new Set();
  const picHosts = new Set();
  let freshCount = 0;

  for (const item of list) {
    if (!item || typeof item !== 'object') continue;

    const rawTitle = String(item.vod_name || item.name || item.title || '').trim();
    if (rawTitle) {
      const norm = rawTitle.toLowerCase().replace(/\s+/g, '');
      if (!titleSet.has(norm) && titles.length < CONFIG.titleSampleLimit) {
        titleSet.add(norm);
        titles.push(rawTitle);
      }
    }

    const playFrom = String(item.vod_play_from || '').trim();
    if (playFrom) {
      for (const p of playFrom.split(/\$\$\$|,/)) {
        const x = p.trim().toLowerCase();
        if (x) playFroms.add(x);
      }
    }

    const pic = String(item.vod_pic || '').trim();
    if (pic) {
      try {
        const u = new URL(pic);
        picHosts.add(u.hostname.toLowerCase());
      } catch {}
    }

    const timeStr = String(item.vod_time || '').trim();
    if (timeStr) {
      const yearMatch = timeStr.match(/(20\d{2})/);
      if (!yearMatch || Number(yearMatch[1]) >= 2020) freshCount++;
    } else {
      freshCount++;
    }
  }

  const sortedTitles = [...titles].sort();
  const sortedPlay = [...playFroms].sort();
  const sortedPics = [...picHosts].sort();

  const hashInput = JSON.stringify({
    titles: sortedTitles,
    playFroms: sortedPlay,
    picHosts: sortedPics,
  });

  const contentHash = createHash('sha256')
    .update(hashInput)
    .digest('hex')
    .slice(0, 16);

  return {
    titles,
    titleSet,
    playFroms: sortedPlay,
    picHosts: sortedPics,
    contentHash,
    freshCount,
  };
}

async function probeVod(cand) {
  if (CONFIG.skipProbe) {
    return {
      ...cand,
      alive: true,
      latencyMs: 1,
      items: 1,
      classCount: 0,
      freshCount: 1,
      fingerprint: {
        titles: [],
        titleSet: new Set(),
        playFroms: [],
        picHosts: [],
        contentHash: `skip-${cand.url}`,
        freshCount: 1,
      },
      score: 10,
      error: null,
      probeKeyword: '',
    };
  }

  let lastError = 'unknown';
  let lastLatency = 0;

  for (const keyword of VOD_PROBE_KEYWORDS) {
    const params = new URLSearchParams({
      ac: 'videolist',
      wd: keyword,
      pg: '1',
    }).toString();

    const probeUrl = buildProbeUrl(cand.url, params);
    const res = await fetchLimited(probeUrl, {
      timeoutMs: CONFIG.timeoutVodMs,
      maxBytes: CONFIG.maxVodProbeBytes,
    });

    lastLatency = res.latencyMs;

    if (!res.ok) {
      lastError = res.error || `HTTP ${res.status}`;
      if (res.status === 403 || res.status === 429) break;
      continue;
    }

    const text = (res.text || '').trim();
    if (looksLikeChallengeOrHtml(text)) {
      lastError = 'html-or-challenge';
      continue;
    }
    if (!text.startsWith('{') && !text.startsWith('[')) {
      lastError = 'not-json';
      continue;
    }

    const json = tryParseJson(text);
    if (!json) {
      lastError = 'invalid-json';
      continue;
    }

    const listLen = Array.isArray(json.list) ? json.list.length : 0;
    const classLen = Array.isArray(json.class) ? json.class.length : 0;
    const codeOk =
      json.code === undefined ||
      Number(json.code) === 1 ||
      Number(json.code) === 200;

    if (!codeOk) {
      lastError = `bad-code:${json.code}`;
      continue;
    }

    const fp = extractVodFingerprint(json);
    const hasValidTitles = fp.titles.length > 0;
    const alive = listLen > 0 && hasValidTitles;

    if (!alive) {
      lastError = listLen === 0 ? 'empty-search-list' : 'no-title';
      continue;
    }

    const originWeight = ORIGIN_WEIGHT[cand.origin] ?? 10;
    const latencyScore = Math.max(0, 1 - res.latencyMs / CONFIG.timeoutVodMs) * 50;
    const itemScore = Math.min(20, Math.log10(listLen + classLen + 1) * 10);
    const freshRatio = listLen > 0 ? fp.freshCount / listLen : 0;
    const freshScore = freshRatio * 8;
    const titleRichness = Math.min(8, fp.titles.length / 2);

    const score =
      originWeight + latencyScore + itemScore + freshScore + titleRichness;

    return {
      ...cand,
      alive: true,
      latencyMs: res.latencyMs,
      items: listLen,
      classCount: classLen,
      freshCount: fp.freshCount,
      fingerprint: fp,
      rootKey: normalizeVodRoot(cand.url),
      score,
      error: null,
      probeKeyword: keyword,
    };
  }

  return {
    ...cand,
    alive: false,
    latencyMs: lastLatency,
    error: lastError,
  };
}

async function probeLive(cand) {
  if (CONFIG.skipProbe) {
    return {
      ...cand,
      alive: true,
      latencyMs: 1,
      channels: 10,
      ipv6: false,
      score: 20,
      error: null,
    };
  }

  const res = await fetchLimited(cand.url, {
    timeoutMs: CONFIG.timeoutLiveMs,
    maxBytes: CONFIG.maxLiveBytes,
  });

  if (!res.ok) {
    return { ...cand, alive: false, latencyMs: res.latencyMs, error: res.error };
  }

  const text = res.text || '';
  const trimmed = text.trim();

  if (!trimmed || /^<!doctype html/i.test(trimmed) || /^<html/i.test(trimmed)) {
    return {
      ...cand,
      alive: false,
      latencyMs: res.latencyMs,
      error: 'html-or-empty',
    };
  }

  const extinf = (text.match(/#EXTINF/gi) || []).length;
  const urlLines = (text.match(/^\s*https?:\/\/\S+/gim) || []).length;
  const txtLines = (text.match(/^[^#\s][^,\r\n]*,\s*https?:\/\/\S+/gm) || []).length;
  const channels = Math.max(extinf, urlLines, txtLines);
  const hasM3u = /#EXTM3U/i.test(text);

  const alive = channels >= 2 || (hasM3u && channels >= 1);
  if (!alive) {
    return {
      ...cand,
      alive: false,
      latencyMs: res.latencyMs,
      channels,
      error: 'no-valid-channels',
    };
  }

  const ipv6 =
    /ipv6/i.test(cand.url) ||
    /\[[0-9a-f]{1,4}:/i.test(cand.url) ||
    /\[[0-9a-f]{1,4}:/i.test(text);

  const originWeight = ORIGIN_WEIGHT[cand.origin] ?? 10;
  const latencyScore = Math.max(0, 1 - res.latencyMs / CONFIG.timeoutLiveMs) * 40;
  const channelScore = Math.min(30, Math.log10(channels + 1) * 12);
  const ipv6Penalty = ipv6 ? 25 : 0;
  const score = originWeight + latencyScore + channelScore - ipv6Penalty;

  return {
    ...cand,
    alive: true,
    latencyMs: res.latencyMs,
    channels,
    ipv6,
    score,
    error: null,
  };
}

function jaccardSimilarity(setA, setB) {
  if (!setA || !setB) return 0;
  const a = setA.size <= setB.size ? setA : setB;
  const b = setA.size <= setB.size ? setB : setA;
  if (a.size === 0) return 0;
  let inter = 0;
  for (const x of a) {
    if (b.has(x)) inter++;
  }
  const union = setA.size + setB.size - inter;
  return union === 0 ? 0 : inter / union;
}

function dedupeVodByFingerprint(aliveList) {
  const sorted = [...aliveList].sort((a, b) => (b.score || 0) - (a.score || 0));
  const unique = [];
  const dupStats = {
    root: 0,
    hash: 0,
    title: 0,
    totalRemoved: 0,
  };

  for (const cand of sorted) {
    if (!cand.alive) continue;

    const rootKey = cand.rootKey || normalizeVodRoot(cand.url);
    const hash = cand.fingerprint?.contentHash || '';
    const titleSet = cand.fingerprint?.titleSet || new Set();

    let isDup = false;

    for (const kept of unique) {
      const keptRoot = kept.rootKey || normalizeVodRoot(kept.url);
      if (rootKey && keptRoot && rootKey === keptRoot) {
        dupStats.root++;
        isDup = true;
        break;
      }

      const keptHash = kept.fingerprint?.contentHash || '';
      if (hash && keptHash && hash === keptHash) {
        dupStats.hash++;
        isDup = true;
        break;
      }

      const keptSet = kept.fingerprint?.titleSet || new Set();
      if (
        titleSet.size >= CONFIG.minTitlesForSimilarity &&
        keptSet.size >= CONFIG.minTitlesForSimilarity
      ) {
        const sim = jaccardSimilarity(titleSet, keptSet);
        if (sim >= CONFIG.titleSimilarityThreshold) {
          dupStats.title++;
          isDup = true;
          break;
        }
      }
    }

    if (!isDup) {
      unique.push(cand);
    } else {
      dupStats.totalRemoved++;
    }
  }

  return { unique, dupStats };
}

function dedupeLive(aliveList, max) {
  const sorted = [...aliveList].sort((a, b) => (b.score || 0) - (a.score || 0));
  const seenUrl = new Set();
  const seenRoot = new Set();
  const out = [];

  for (const c of sorted) {
    if (!c.alive) continue;
    if (seenUrl.has(c.url)) continue;

    let root = c.url;
    try {
      const u = new URL(c.url);
      root = `${u.hostname.toLowerCase()}${u.pathname.toLowerCase()}`;
    } catch {}

    if (seenRoot.has(root)) continue;

    seenUrl.add(c.url);
    seenRoot.add(root);
    out.push(c);

    if (out.length >= max) break;
  }

  return out;
}

function selectVodFinal({
  aliveProbed,
  oldList,
}) {
  const { unique, dupStats } = dedupeVodByFingerprint(aliveProbed);

  const primary = unique.slice(0, CONFIG.maxVodPrimary);
  const backup = unique.slice(
    CONFIG.maxVodPrimary,
    CONFIG.maxVodPrimary + CONFIG.maxVodBackup
  );

  let fallbackAdded = 0;
  const usedRoots = new Set(
    [...primary, ...backup].map((x) => x.rootKey || normalizeVodRoot(x.url))
  );

  const finalList = [
    ...primary.map((x) => ({ ...x, tier: 'primary' })),
    ...backup.map((x) => ({ ...x, tier: 'backup' })),
  ];

  if (finalList.length < CONFIG.minVodFallback) {
    for (const item of oldList) {
      if (finalList.length >= CONFIG.minVodFallback) break;
      const url = normalizeHttpUrl(item?.url || item?.api);
      if (!url) continue;

      const root = normalizeVodRoot(url);
      if (usedRoots.has(root)) continue;

      finalList.push({
        name: cleanName(item?.name, url),
        url,
        origin: 'fallback-history',
        tier: 'backup',
        alive: false,
        score: 0,
        rootKey: root,
      });
      usedRoots.add(root);
      fallbackAdded++;
    }
  }

  return {
    selected: finalList,
    primaryCount: primary.length,
    backupCount: backup.length,
    fallbackAdded,
    strictAliveCount: aliveProbed.filter((x) => x.alive).length,
    uniqueAliveCount: unique.length,
    dupStats,
  };
}

function selectLiveFinal(aliveProbed, oldList) {
  const unique = dedupeLive(aliveProbed, CONFIG.maxLive);
  const finalList = [...unique];

  let fallbackAdded = 0;
  if (finalList.length < CONFIG.minLiveFallback) {
    const used = new Set(finalList.map((x) => x.url));
    for (const item of oldList) {
      if (finalList.length >= CONFIG.minLiveFallback) break;
      const url = normalizeHttpUrl(item?.url || item?.api);
      if (!url || used.has(url)) continue;
      finalList.push({
        name: cleanName(item?.name, url),
        url,
        origin: 'fallback-history',
        alive: false,
        score: 0,
      });
      used.add(url);
      fallbackAdded++;
    }
  }

  return {
    selected: finalList,
    fallbackAdded,
    strictAliveCount: aliveProbed.filter((x) => x.alive).length,
    uniqueAliveCount: unique.length,
  };
}

function selectConfigUpstreamsForRun(poolMap) {
  const entries = Array.from(poolMap.values()).filter(
    (e) => e.kind === 'libretv' || e.kind === 'tvbox'
  );

  const manual = entries.filter((e) => e.source === 'manual' && e.status !== 'disabled');
  const seedActive = entries.filter(
    (e) => e.source === 'seed' && e.status === 'active'
  );
  const discoveredActive = entries
    .filter((e) => e.source === 'discovered' && e.status === 'active')
    .sort((a, b) => {
      if (b.successCount !== a.successCount) return b.successCount - a.successCount;
      const at = a.lastCheckedAt || '';
      const bt = b.lastCheckedAt || '';
      return at.localeCompare(bt);
    });
  const probation = entries
    .filter((e) => e.status === 'probation')
    .sort((a, b) => {
      const at = a.lastCheckedAt || '';
      const bt = b.lastCheckedAt || '';
      return at.localeCompare(bt);
    })
    .slice(0, CONFIG.maxProbationPerRun);

  const selected = [];
  const seen = new Set();

  const push = (e) => {
    if (!e || seen.has(e.url)) return;
    seen.add(e.url);
    selected.push(e);
  };

  for (const e of manual) push(e);
  for (const e of seedActive) push(e);
  for (const e of discoveredActive) push(e);
  for (const e of probation) push(e);

  return selected.slice(0, CONFIG.maxConfigUpstreamsPerRun);
}

function updatePoolAfterRun(poolMap, {
  fetchedEntries,
  fetchResultsByUrl,
  vodProbed,
  liveProbed,
  directCheckedUrls,
}) {
  const now = nowIso();

  for (const e of poolMap.values()) {
    e.lastVodCandidates = 0;
    e.lastLiveCandidates = 0;
    e.lastAliveVod = 0;
    e.lastAliveLive = 0;
  }

  for (const entry of fetchedEntries) {
    entry.lastCheckedAt = now;
    const r = fetchResultsByUrl.get(entry.url);
    if (!r) continue;

    entry.lastVodCandidates = r.vodCount || 0;
    entry.lastLiveCandidates = r.liveCount || 0;

    if (r.ok) {
      entry.successCount = (entry.successCount || 0) + 1;
      entry.failCount = 0;
      entry.lastSuccessAt = now;
      entry.lastError = null;
      if (entry.status !== 'active') entry.status = 'active';
    } else {
      entry.failCount = (entry.failCount || 0) + 1;
      entry.lastFailAt = now;
      entry.lastError = r.error || `HTTP ${r.status}`;
      if (entry.source !== 'manual' && entry.failCount >= CONFIG.maxFailBeforeDisable) {
        entry.status = 'disabled';
      } else if (entry.failCount >= 2) {
        entry.status = 'probation';
      }
    }
  }

  const aliveByOrigin = new Map();
  const bump = (originUrl, kind) => {
    if (!originUrl) return;
    const obj = aliveByOrigin.get(originUrl) || { vod: 0, live: 0 };
    obj[kind]++;
    aliveByOrigin.set(originUrl, obj);
  };

  for (const v of vodProbed) {
    if (v.alive && v.originUrl) bump(v.originUrl, 'vod');
  }
  for (const l of liveProbed) {
    if (l.alive && l.originUrl) bump(l.originUrl, 'live');
  }

  for (const [originUrl, cnt] of aliveByOrigin.entries()) {
    const e = poolMap.get(originUrl);
    if (!e) continue;
    e.lastAliveVod = cnt.vod;
    e.lastAliveLive = cnt.live;
    if (cnt.vod + cnt.live > 0) {
      e.successCount = (e.successCount || 0) + 1;
      e.failCount = 0;
      e.zeroContributionCount = 0;
    }
  }

  for (const e of poolMap.values()) {
    if (e.kind !== 'vod' && e.kind !== 'live') continue;
    if (!directCheckedUrls.has(e.url)) continue;

    e.lastCheckedAt = now;
    const alive =
      e.kind === 'vod'
        ? vodProbed.some((x) => x.url === e.url && x.alive)
        : liveProbed.some((x) => x.url === e.url && x.alive);

    if (alive) {
      e.successCount = (e.successCount || 0) + 1;
      e.failCount = 0;
      e.zeroContributionCount = 0;
      e.lastSuccessAt = now;
      e.lastError = null;
      e.status = 'active';
      if (e.kind === 'vod') e.lastAliveVod = 1;
      else e.lastAliveLive = 1;
    } else {
      e.failCount = (e.failCount || 0) + 1;
      e.lastFailAt = now;
      e.lastError = 'probe-failed';
      if (e.source !== 'manual' && e.failCount >= CONFIG.maxFailBeforeDisable) {
        e.status = 'disabled';
      } else if (e.failCount >= 2) {
        e.status = 'probation';
      }
    }
  }

  for (const e of poolMap.values()) {
    if (e.source !== 'discovered') continue;
    if (e.status === 'disabled') continue;
    if (e.lastCheckedAt !== now) continue;

    const contributed =
      (e.lastVodCandidates || 0) + (e.lastLiveCandidates || 0) > 0 ||
      (e.lastAliveVod || 0) + (e.lastAliveLive || 0) > 0;

    if (!contributed && e.failCount === 0) {
      e.zeroContributionCount = (e.zeroContributionCount || 0) + 1;
      if (e.zeroContributionCount >= CONFIG.maxZeroContributionBeforeDisable) {
        e.status = 'disabled';
      }
    }
  }

  if (poolMap.size > CONFIG.maxPoolEntries) {
    const entries = Array.from(poolMap.values()).sort((a, b) => {
      const score = (e) =>
        (e.source === 'manual' ? 1000 : 0) +
        (e.source === 'seed' ? 500 : 0) +
        (e.status === 'active' ? 100 : e.status === 'probation' ? 20 : 0) +
        (e.successCount || 0) * 5;
      return score(b) - score(a);
    });

    const keep = new Set(entries.slice(0, CONFIG.maxPoolEntries).map((e) => e.url));
    for (const url of Array.from(poolMap.keys())) {
      if (!keep.has(url)) poolMap.delete(url);
    }
  }
}

async function main() {
  const startedAt = new Date();

  const extraUpstreams = await loadExtraUpstreams();
  const existing = await loadExisting();

  const poolData = await loadPoolFile();
  const poolMap = normalizePool(poolData);
  const seedsAdded = syncSeedAndManual(poolMap, extraUpstreams);

  const discovery = await discoverUpstreams(poolMap);
  const configEntries = selectConfigUpstreamsForRun(poolMap);

  const vodMap = new Map();
  const liveMap = new Map();
  let order = 0;

  // 1) 先放直接源（优先级高）
  const directCheckedUrls = new Set();
  for (const e of poolMap.values()) {
    if (e.kind !== 'vod' && e.kind !== 'live') continue;
    if (e.status === 'disabled') continue;

    if (e.kind === 'vod') {
      addCandidate(
        vodMap,
        { name: e.name, url: e.url },
        e.source === 'manual' ? 'manual' : 'direct',
        order++,
        e.url
      );
    } else {
      addCandidate(
        liveMap,
        { name: e.name, url: e.url },
        e.source === 'manual' ? 'manual' : 'direct',
        order++,
        e.url
      );
    }
    directCheckedUrls.add(e.url);
  }

  // 2) 抓配置型上游
  const fetchResultsByUrl = new Map();
  const upstreamStats = [];

  const fetchedConfigs = await mapPool(
    configEntries,
    CONFIG.concurrencyUpstream,
    async (entry) => {
      const res = await fetchConfig(entry.url);
      let vodCount = 0;
      let liveCount = 0;
      let multiRepo = [];
      let parseError = null;
      let ok = false;

      if (!res.ok) {
        parseError = res.error || `HTTP ${res.status}`;
      } else {
        const json = tryParseJson(res.text);
        if (!json) {
          parseError = 'invalid-json';
        } else {
          ok = true;
          const extracted = extractCandidatesFromJson(json);
          for (const item of extracted.vod) {
            if (addCandidate(vodMap, item, entry.kind, order++, entry.url)) {
              vodCount++;
            }
          }
          for (const item of extracted.live) {
            if (addCandidate(liveMap, item, entry.kind, order++, entry.url)) {
              liveCount++;
            }
          }
          multiRepo = extracted.multiRepo;
        }
      }

      const stat = {
        url: entry.url,
        origin: entry.source,
        kind: entry.kind,
        ok,
        status: res.status,
        error: parseError,
        vodCount,
        liveCount,
      };
      upstreamStats.push(stat);
      fetchResultsByUrl.set(entry.url, stat);

      return { entry, multiRepo, ok };
    }
  );

  // 3) TVBox 多仓展开一层
  const fetchedUrlSet = new Set(configEntries.map((e) => e.url));
  const multiQueue = [];

  for (const r of fetchedConfigs) {
    if (!r?.ok || !Array.isArray(r.multiRepo)) continue;
    for (const item of r.multiRepo) {
      if (multiQueue.length >= CONFIG.maxMultiRepoFetch) break;
      if (fetchedUrlSet.has(item.url)) continue;
      fetchedUrlSet.add(item.url);
      multiQueue.push(item);
    }
  }

  if (multiQueue.length > 0) {
    await mapPool(multiQueue, CONFIG.concurrencyUpstream, async (item) => {
      const res = await fetchConfig(item.url);
      let vodCount = 0;
      let liveCount = 0;
      let parseError = null;
      let ok = false;

      if (!res.ok) {
        parseError = res.error || `HTTP ${res.status}`;
      } else {
        const json = tryParseJson(res.text);
        if (!json) {
          parseError = 'invalid-json';
        } else {
          ok = true;
          const extracted = extractCandidatesFromJson(json);
          for (const v of extracted.vod) {
            if (addCandidate(vodMap, v, 'tvbox', order++, item.url)) vodCount++;
          }
          for (const l of extracted.live) {
            if (addCandidate(liveMap, l, 'tvbox', order++, item.url)) liveCount++;
          }
        }
      }

      upstreamStats.push({
        url: item.url,
        origin: 'tvbox-multirepo',
        kind: 'tvbox',
        ok,
        status: res.status,
        error: parseError,
        vodCount,
        liveCount,
      });

      return null;
    });
  }

  // 4) 历史源放最后，只作为保底
  for (const item of existing.vod) addCandidate(vodMap, item, 'history', order++);
  for (const item of existing.live) addCandidate(liveMap, item, 'history', order++);

  // 5) 探活
  const vodCandidates = Array.from(vodMap.values()).slice(0, CONFIG.maxVodCandidates);
  const liveCandidates = Array.from(liveMap.values()).slice(0, CONFIG.maxLiveCandidates);

  const vodProbed = await mapPool(vodCandidates, CONFIG.concurrencyVod, probeVod);
  const liveProbed = await mapPool(liveCandidates, CONFIG.concurrencyLive, probeLive);

  // 6) 更新池状态
  updatePoolAfterRun(poolMap, {
    fetchedEntries: configEntries,
    fetchResultsByUrl,
    vodProbed,
    liveProbed,
    directCheckedUrls,
  });

  // 7) 指纹去重 + 主备分级
  const vodResult = selectVodFinal({
    aliveProbed: vodProbed,
    oldList: existing.vod,
  });

  const liveResult = selectLiveFinal(liveProbed, existing.live);

  // 8) 写 sources.json
  const output = {
    name: 'LibreTV Auto Sources',
    version: 2,
    sources: vodResult.selected.map((x) => ({
      name: `${x.tier === 'primary' ? '[主]' : '[备]'} ${x.name}`.slice(0, 50),
      url: x.url,
      isAdult: false,
    })),
    liveSources: liveResult.selected.map((x) => ({
      name: x.name,
      url: x.url,
    })),
  };

  await fs.writeFile(OUTPUT_FILE, JSON.stringify(output, null, 2) + '\n', 'utf8');

  // 9) 写 upstream-pool.json
  const poolOut = {
    version: 1,
    updatedAt: nowIso(),
    entries: Array.from(poolMap.values()).sort((a, b) => {
      const rank = (e) =>
        (e.source === 'manual' ? 4 : 0) +
        (e.source === 'seed' ? 3 : 0) +
        (e.status === 'active' ? 2 : e.status === 'probation' ? 1 : 0);
      return rank(b) - rank(a) || (b.successCount || 0) - (a.successCount || 0);
    }),
  };
  await fs.writeFile(POOL_FILE, JSON.stringify(poolOut, null, 2) + '\n', 'utf8');

  // 10) 报告
  const poolEntries = Array.from(poolMap.values());
  const poolActive = poolEntries.filter((e) => e.status === 'active').length;
  const poolProbation = poolEntries.filter((e) => e.status === 'probation').length;
  const poolDisabled = poolEntries.filter((e) => e.status === 'disabled').length;

  const upstreamOk = upstreamStats.filter((s) => s.ok).length;
  const upstreamFail = upstreamStats.length - upstreamOk;

  const topVod = vodResult.selected
    .filter((x) => x.alive)
    .slice(0, 12)
    .map(
      (x, i) =>
        `${i + 1}. [${x.tier}] ${x.name} | ${x.latencyMs}ms | items=${x.items ?? 0} | kw=${x.probeKeyword || '-'} | fp=${x.fingerprint?.contentHash || '-'} | origin=${x.origin}`
    )
    .join('\n');

  const topLive = liveResult.selected
    .slice(0, 10)
    .map(
      (x, i) =>
        `${i + 1}. ${x.name} | ${x.latencyMs}ms | channels=${x.channels ?? 0} | ipv6=${Boolean(x.ipv6)} | origin=${x.origin}`
    )
    .join('\n');

  const failedVod = vodProbed
    .filter((x) => !x.alive)
    .slice(0, 20)
    .map((x) => `- ${x.name} | ${x.url} -> ${x.error || 'failed'}`)
    .join('\n');

  const failedUpstreams = upstreamStats
    .filter((s) => !s.ok)
    .slice(0, 20)
    .map((s) => `- [${s.origin}/${s.kind}] ${s.url} -> ${s.error || `HTTP ${s.status}`}`)
    .join('\n');

  const report = [
    'LibreTV Sources Update Report',
    `Generated At: ${startedAt.toISOString()}`,
    `Mode: ${CONFIG.skipProbe ? 'skip-probe' : 'strict-probe'} (true-search)`,
    `VOD Keywords: ${VOD_PROBE_KEYWORDS.join(', ')}`,
    `GitHub Token: ${GITHUB_TOKEN ? 'yes' : 'no'}`,
    '',
    '[Pool]',
    `Total: ${poolEntries.length} | Active: ${poolActive} | Probation: ${poolProbation} | Disabled: ${poolDisabled}`,
    `Seeds/Manual Added To Pool: ${seedsAdded}`,
    '',
    '[Discovery]',
    `Enabled: ${DISABLE_DISCOVERY ? 'no' : 'yes'}`,
    `Repos Found: ${discovery.searched} | Repos Checked: ${discovery.checkedRepos} | New Added: ${discovery.added}`,
    `API Search Calls: ${apiStats.searchCalls}/${CONFIG.maxSearchCalls} | Contents Calls: ${apiStats.contentsCalls}/${CONFIG.maxContentsCalls}`,
    `Rate Limit Remaining: ${apiStats.rateLimitRemaining ?? 'unknown'} / ${apiStats.rateLimitLimit ?? 'unknown'}`,
    `Stopped By Rate Limit: ${apiStats.stoppedByRateLimit ? 'yes' : 'no'}`,
    '',
    '[Upstreams This Run]',
    `Total: ${upstreamStats.length} | Success: ${upstreamOk} | Failed: ${upstreamFail}`,
    '',
    '[VOD]',
    `Candidates: ${vodCandidates.length}`,
    `Probe Alive: ${vodResult.strictAliveCount}`,
    `Unique Alive After Fingerprint: ${vodResult.uniqueAliveCount}`,
    `Fingerprint Dup Removed: ${vodResult.dupStats.totalRemoved} (root=${vodResult.dupStats.root}, hash=${vodResult.dupStats.hash}, title=${vodResult.dupStats.title})`,
    `Primary: ${vodResult.primaryCount} | Backup: ${vodResult.backupCount} | Fallback Added: ${vodResult.fallbackAdded}`,
    `Final Selected: ${vodResult.selected.length}`,
    '',
    '[LIVE]',
    `Candidates: ${liveCandidates.length}`,
    `Probe Alive: ${liveResult.strictAliveCount}`,
    `Unique Alive: ${liveResult.uniqueAliveCount}`,
    `Fallback Added: ${liveResult.fallbackAdded}`,
    `Final Selected: ${liveResult.selected.length}`,
    '',
    '[Top VOD (Primary / Backup)]',
    topVod || '(none)',
    '',
    '[Top LIVE]',
    topLive || '(none)',
    '',
    '[Failed VOD Samples]',
    failedVod || '(none)',
    '',
    '[Failed Upstreams]',
    failedUpstreams || '(none)',
    '',
    '[API Errors]',
    apiStats.errors.slice(0, 20).join('\n') || '(none)',
    '',
  ].join('\n');

  await fs.writeFile(REPORT_FILE, report, 'utf8');
  console.log(report);
}

main().catch(async (err) => {
  const msg = `[FATAL] ${err?.stack || err}\n`;
  console.error(msg);
  try {
    await fs.appendFile(REPORT_FILE, '\n' + msg, 'utf8');
  } catch {}
  process.exit(1);
});
