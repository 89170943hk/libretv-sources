#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';

const ROOT = process.cwd();
const OUTPUT_FILE = path.join(ROOT, 'sources.json');
const REPORT_FILE = path.join(ROOT, 'report.txt');
const EXTRA_CONFIG_FILE = path.join(ROOT, 'upstreams.json');

const CONFIG = {
  maxVod: 80,
  maxLive: 35,
  minVodFallback: 15,
  minLiveFallback: 6,
  concurrencyUpstream: 6,
  concurrencyVod: 12,
  concurrencyLive: 8,
  timeoutUpstreamMs: 10000,
  timeoutVodMs: 6500,
  timeoutLiveMs: 8000,
  maxJsonBytes: 4 * 1024 * 1024,
  maxVodProbeBytes: 150 * 1024,
  maxLiveBytes: 180 * 1024,
  maxMultiRepoFetch: 8,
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
    'https://raw.githubusercontent.com/haojun19980728-prog/libretv-source-list/main/sources.json',
    'https://raw.githubusercontent.com/rss1126/libretv-sources/main/sources.json',
    'https://raw.githubusercontent.com/SimonDu2020/libretv-source-list/main/sources.json',
    'https://raw.githubusercontent.com/ingl2/yingshi/main/sources.json',
  ],
  tvbox: [
    'https://raw.githubusercontent.com/gaotianliuyun/gao/master/js.json',
    'https://raw.githubusercontent.com/gaotianliuyun/gao/master/0821.json',
    'https://raw.githubusercontent.com/gaotianliuyun/gao/master/0822.json',
    'https://raw.githubusercontent.com/liu673cn/box/main/m.json',
    'https://raw.githubusercontent.com/qist/tvbox/master/tvbox.json',
    'https://raw.githubusercontent.com/niubihu1/tvbox/main/tvbox.json',
    'https://raw.githubusercontent.com/Lightconer/tvbox-ysc-config/main/config.json',
    'https://raw.githubusercontent.com/jiusanzhou/tvbox/main/tvbox.json',
    'https://raw.githubusercontent.com/yxm918/tvbox-py/main/tvbox.json',
    'https://raw.githubusercontent.com/25175/tvyuan/main/tvbox.json',
  ],
  directVod: [
    { name: '卧龙资源', url: 'https://collect.wolongzyw.com/api.php/provide/vod/' },
    { name: '量子资源', url: 'https://cj.lziapi.com/api.php/provide/vod/' },
    { name: '无尽资源', url: 'https://api.wujinapi.me/api.php/provide/vod/' },
    { name: '非凡资源', url: 'https://api.ffzyapi.com/api.php/provide/vod/' },
    { name: '黑木耳', url: 'https://json.heimuer.xyz/api.php/provide/vod/' },
    { name: '如意资源', url: 'https://api.ryzyapi.com/provide/vod/' },
    { name: '暴风资源', url: 'https://bfzyapi.com/api.php/provide/vod/' },
    { name: '最大资源', url: 'https://api.zuidapi.com/api.php/provide/vod/' },
    { name: '快看资源', url: 'https://api.kuaikan-api.com/api.php/provide/vod/' },
    { name: '1080资源', url: 'https://api.1080zyku.com/inc/apijson.php' },
  ],
  directLive: [
    { name: '范明明 IPTV', url: 'https://raw.githubusercontent.com/fanmingming/live/main/tv/m3u/iptv.m3u' },
    { name: '范明明 IPv6', url: 'https://raw.githubusercontent.com/fanmingming/live/main/tv/m3u/ipv6.m3u' },
    { name: 'vbskycn IPTV', url: 'https://raw.githubusercontent.com/vbskycn/iptv/master/tv/iptv4.m3u' },
    { name: 'Collect-IPTV', url: 'https://raw.githubusercontent.com/zilong7728/Collect-IPTV/main/live.m3u' },
    { name: 'YanG Gather', url: 'https://raw.githubusercontent.com/YanG-1989/m3u/main/Gather.m3u' },
    { name: '牛牛直播', url: 'https://raw.githubusercontent.com/niubihu1/tvbox/main/live.txt' },
    { name: 'iptv-org 中国', url: 'https://iptv-org.github.io/iptv/countries/cn.m3u' },
  ],
};

const ORIGIN_WEIGHT = {
  libretv: 30,
  tvbox: 20,
  history: 25,
  direct: 10,
  extra: 20,
};

const ADULT_RE = /\b(18\+|adult|porn)\b|成人|色情|福利|里番|禁播|伦理|午夜/i;
const CMS_URL_RE = /provide\/vod|apijson\.php|\/api\.php\//i;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isPrivateHost(hostname) {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h === '0.0.0.0' || h === '::1') return true;
  if (h.startsWith('127.') || h.startsWith('10.') || h.startsWith('192.168.')) return true;
  if (h.startsWith('169.254.')) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(h)) return true;
  if (h === 'fc00::' || h.startsWith('fc') || h.startsWith('fd')) return true;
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

async function fetchConfig(url) {
  let res = await fetchLimited(url, {
    timeoutMs: CONFIG.timeoutUpstreamMs,
    maxBytes: CONFIG.maxJsonBytes,
  });

  if (!res.ok && res.status === 404) {
    let alt = null;
    if (url.includes('/main/')) alt = url.replace('/main/', '/master/');
    else if (url.includes('/master/')) alt = url.replace('/master/', '/main/');

    if (alt) {
      res = await fetchLimited(alt, {
        timeoutMs: CONFIG.timeoutUpstreamMs,
        maxBytes: CONFIG.maxJsonBytes,
      });
    }
  }

  return res;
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

function mergeUpstreams(base, extra) {
  if (!extra) return base;
  const uniq = (arr) => {
    const seen = new Set();
    const out = [];
    for (const item of arr) {
      const key = typeof item === 'string' ? item : item?.url;
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push(item);
    }
    return out;
  };

  return {
    libretv: uniq([...(base.libretv || []), ...(extra.libretv || [])]),
    tvbox: uniq([...(base.tvbox || []), ...(extra.tvbox || [])]),
    directVod: uniq([...(base.directVod || []), ...(extra.directVod || [])]),
    directLive: uniq([...(base.directLive || []), ...(extra.directLive || [])]),
  };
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

    // LibreTV / generic sources
    if (Array.isArray(node.sources)) {
      for (const item of node.sources) {
        if (!item || typeof item !== 'object') continue;
        const rawUrl = item.url || item.api;
        if (!rawUrl) continue;
        const url = normalizeHttpUrl(rawUrl);
        if (!url) continue;
        const looksLive = /\.(m3u8?|txt)(\?|$)/i.test(url) && (item.epg || item.isLive);
        if (looksLive) pushLive(item.name, url);
        else pushVod(item.name, url, Boolean(item.isAdult));
      }
    }

    // LibreTV liveSources
    if (Array.isArray(node.liveSources)) {
      for (const item of node.liveSources) {
        if (!item || typeof item !== 'object') continue;
        const rawUrl = item.url || item.api;
        if (rawUrl) pushLive(item.name, rawUrl);
      }
    }

    // TVBox sites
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

    // TVBox lives
    if (Array.isArray(node.lives)) {
      for (const item of node.lives) {
        if (!item || typeof item !== 'object') continue;
        if (item.url) pushLive(item.name, item.url);
      }
    } else if (node.lives && typeof node.lives === 'object' && !Array.isArray(node.lives)) {
      for (const [k, v] of Object.entries(node.lives)) {
        if (v && typeof v === 'object' && v.url) pushLive(v.name || k, v.url);
      }
    }

    // TVBox multi-repo urls
    if (Array.isArray(node.urls)) {
      for (const item of node.urls) {
        if (!item || typeof item !== 'object') continue;
        const url = normalizeHttpUrl(item.url);
        if (url) multiRepo.push({ name: item.name || '', url });
      }
    }

    // Single object API fallback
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

  const n = Math.min(limit, items.length);
  await Promise.all(Array.from({ length: n }, run));
  return results;
}

function addCandidate(map, item, origin, order) {
  const url = normalizeHttpUrl(item.url);
  if (!url) return;
  if (item.isAdult || ADULT_RE.test(String(item.name || ''))) return;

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
    return;
  }

  map.set(url, {
    name,
    url,
    origin,
    order,
  });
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

function buildProbeUrl(baseUrl, params) {
  return baseUrl.includes('?') ? `${baseUrl}&${params}` : `${baseUrl}?${params}`;
}

async function probeVod(cand) {
  if (CONFIG.skipProbe) {
    return {
      ...cand,
      alive: true,
      latencyMs: 1,
      items: 1,
      score: 10,
      error: null,
    };
  }

  const probeUrl = buildProbeUrl(cand.url, 'ac=videolist&pg=1');
  const res = await fetchLimited(probeUrl, {
    timeoutMs: CONFIG.timeoutVodMs,
    maxBytes: CONFIG.maxVodProbeBytes,
  });

  if (!res.ok) {
    return { ...cand, alive: false, latencyMs: res.latencyMs, error: res.error };
  }

  const text = (res.text || '').trim();
  if (!text || (!text.startsWith('{') && !text.startsWith('['))) {
    return {
      ...cand,
      alive: false,
      latencyMs: res.latencyMs,
      error: 'not-json',
    };
  }

  const json = tryParseJson(text);
  if (!json) {
    return {
      ...cand,
      alive: false,
      latencyMs: res.latencyMs,
      error: 'invalid-json',
    };
  }

  const listLen = Array.isArray(json.list) ? json.list.length : 0;
  const classLen = Array.isArray(json.class) ? json.class.length : 0;
  const codeOk =
    json.code === undefined ||
    Number(json.code) === 1 ||
    Number(json.code) === 200;

  const alive = codeOk && (listLen > 0 || classLen > 0);

  if (!alive) {
    return {
      ...cand,
      alive: false,
      latencyMs: res.latencyMs,
      items: listLen + classLen,
      error: 'empty-or-invalid-list',
    };
  }

  const originWeight = ORIGIN_WEIGHT[cand.origin] ?? 10;
  const latencyScore = Math.max(0, 1 - res.latencyMs / CONFIG.timeoutVodMs) * 50;
  const itemScore = Math.min(20, Math.log10(listLen + classLen + 1) * 10);
  const score = originWeight + latencyScore + itemScore;

  return {
    ...cand,
    alive: true,
    latencyMs: res.latencyMs,
    items: listLen + classLen,
    score,
    error: null,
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

function selectFinal(aliveList, oldList, structuralPool, max, minFallback) {
  const sorted = aliveList
    .filter((x) => x.alive)
    .sort((a, b) => (b.score || 0) - (a.score || 0));

  const selected = sorted.slice(0, max);
  const selectedUrls = new Set(selected.map((x) => x.url));
  let fallbackAdded = 0;

  const oldTarget = Math.min(
    max,
    Math.max(minFallback, Math.min(oldList.length, Math.ceil(oldList.length * 0.8)))
  );

  if (selected.length < oldTarget) {
    for (const item of oldList) {
      if (selected.length >= oldTarget) break;
      const url = normalizeHttpUrl(item?.url || item?.api);
      if (!url || selectedUrls.has(url)) continue;
      selected.push({
        name: cleanName(item?.name, url),
        url,
        origin: 'fallback-history',
        alive: false,
        score: 0,
      });
      selectedUrls.add(url);
      fallbackAdded++;
    }
  }

  // First-run structural fallback: only if still extremely low
  if (selected.length < minFallback && structuralPool) {
    for (const item of structuralPool) {
      if (selected.length >= minFallback) break;
      const url = normalizeHttpUrl(item.url);
      if (!url || selectedUrls.has(url)) continue;
      selected.push({
        name: cleanName(item.name, url),
        url,
        origin: 'fallback-structural',
        alive: false,
        score: 0,
      });
      selectedUrls.add(url);
      fallbackAdded++;
    }
  }

  return {
    selected,
    fallbackAdded,
    strictAliveCount: sorted.length,
  };
}

async function main() {
  const startedAt = new Date();
  const upstreamStats = [];

  const extraUpstreams = await loadExtraUpstreams();
  const upstreams = mergeUpstreams(DEFAULT_UPSTREAMS, extraUpstreams);

  const vodMap = new Map();
  const liveMap = new Map();
  let order = 0;

  // 1) Load history into candidates
  const existing = await loadExisting();
  for (const item of existing.vod) addCandidate(vodMap, item, 'history', order++);
  for (const item of existing.live) addCandidate(liveMap, item, 'history', order++);

  // 2) Add direct candidates
  for (const item of upstreams.directVod) {
    const obj = typeof item === 'string' ? { name: '', url: item } : item;
    addCandidate(vodMap, obj, 'direct', order++);
  }
  for (const item of upstreams.directLive) {
    const obj = typeof item === 'string' ? { name: '', url: item } : item;
    addCandidate(liveMap, obj, 'direct', order++);
  }

  // 3) Fetch config upstreams
  const configTasks = [];
  for (const url of upstreams.libretv) {
    configTasks.push({ url, origin: 'libretv' });
  }
  for (const url of upstreams.tvbox) {
    configTasks.push({ url, origin: 'tvbox' });
  }

  const fetchedConfigs = await mapPool(
    configTasks,
    CONFIG.concurrencyUpstream,
    async (task) => {
      const res = await fetchConfig(task.url);
      let vodCount = 0;
      let liveCount = 0;
      let multiRepo = [];
      let parseError = null;

      if (!res.ok) {
        parseError = res.error;
      } else {
        const json = tryParseJson(res.text);
        if (!json) {
          parseError = 'invalid-json';
        } else {
          const extracted = extractCandidatesFromJson(json);
          for (const item of extracted.vod) {
            addCandidate(vodMap, item, task.origin, order++);
            vodCount++;
          }
          for (const item of extracted.live) {
            addCandidate(liveMap, item, task.origin, order++);
            liveCount++;
          }
          multiRepo = extracted.multiRepo;
        }
      }

      upstreamStats.push({
        url: task.url,
        origin: task.origin,
        ok: res.ok && !parseError,
        status: res.status,
        error: parseError,
        vodCount,
        liveCount,
      });

      return { task, multiRepo, ok: res.ok && !parseError };
    }
  );

  // 4) Fetch TVBox multi-repo links (one level, capped)
  const fetchedUrlSet = new Set(configTasks.map((t) => t.url));
  const multiQueue = [];
  for (const r of fetchedConfigs) {
    if (!r.ok || !Array.isArray(r.multiRepo)) continue;
    for (const item of r.multiRepo) {
      if (multiQueue.length >= CONFIG.maxMultiRepoFetch) break;
      if (fetchedUrlSet.has(item.url)) continue;
      fetchedUrlSet.add(item.url);
      multiQueue.push(item.url);
    }
  }

  if (multiQueue.length > 0) {
    await mapPool(multiQueue, CONFIG.concurrencyUpstream, async (url) => {
      const res = await fetchConfig(url);
      let vodCount = 0;
      let liveCount = 0;
      let parseError = null;

      if (!res.ok) {
        parseError = res.error;
      } else {
        const json = tryParseJson(res.text);
        if (!json) {
          parseError = 'invalid-json';
        } else {
          const extracted = extractCandidatesFromJson(json);
          for (const item of extracted.vod) {
            addCandidate(vodMap, item, 'tvbox', order++);
            vodCount++;
          }
          for (const item of extracted.live) {
            addCandidate(liveMap, item, 'tvbox', order++);
            liveCount++;
          }
        }
      }

      upstreamStats.push({
        url,
        origin: 'tvbox-multirepo',
        ok: res.ok && !parseError,
        status: res.status,
        error: parseError,
        vodCount,
        liveCount,
      });

      return null;
    });
  }

  const vodCandidates = Array.from(vodMap.values());
  const liveCandidates = Array.from(liveMap.values());

  // 5) Probe candidates
  const vodProbed = await mapPool(
    vodCandidates,
    CONFIG.concurrencyVod,
    probeVod
  );
  const liveProbed = await mapPool(
    liveCandidates,
    CONFIG.concurrencyLive,
    probeLive
  );

  // 6) Select with fallback
  const vodResult = selectFinal(
    vodProbed,
    existing.vod,
    vodCandidates,
    CONFIG.maxVod,
    CONFIG.minVodFallback
  );
  const liveResult = selectFinal(
    liveProbed,
    existing.live,
    liveCandidates,
    CONFIG.maxLive,
    CONFIG.minLiveFallback
  );

  // 7) Write sources.json
  const output = {
    name: 'LibreTV Auto Sources',
    version: 2,
    sources: vodResult.selected.map((x) => ({
      name: x.name,
      url: x.url,
      isAdult: false,
    })),
    liveSources: liveResult.selected.map((x) => ({
      name: x.name,
      url: x.url,
    })),
  };

  await fs.writeFile(OUTPUT_FILE, JSON.stringify(output, null, 2) + '\n', 'utf8');

  // 8) Write report.txt
  const upstreamOk = upstreamStats.filter((s) => s.ok).length;
  const upstreamFail = upstreamStats.length - upstreamOk;

  const topVod = vodResult.selected
    .filter((x) => x.alive)
    .slice(0, 10)
    .map(
      (x, i) =>
        `${i + 1}. ${x.name} | ${x.latencyMs}ms | items=${x.items ?? 0} | origin=${x.origin}`
    )
    .join('\n');

  const topLive = liveResult.selected
    .filter((x) => x.alive)
    .slice(0, 10)
    .map(
      (x, i) =>
        `${i + 1}. ${x.name} | ${x.latencyMs}ms | channels=${x.channels ?? 0} | ipv6=${Boolean(x.ipv6)} | origin=${x.origin}`
    )
    .join('\n');

  const failedUpstreams = upstreamStats
    .filter((s) => !s.ok)
    .slice(0, 20)
    .map((s) => `- [${s.origin}] ${s.url} -> ${s.error || `HTTP ${s.status}`}`)
    .join('\n');

  const report = [
    'LibreTV Sources Update Report',
    `Generated At: ${startedAt.toISOString()}`,
    `Mode: ${CONFIG.skipProbe ? 'skip-probe' : 'strict-probe'}`,
    '',
    '[Upstreams]',
    `Total: ${upstreamStats.length} | Success: ${upstreamOk} | Failed: ${upstreamFail}`,
    '',
    '[VOD]',
    `Candidates: ${vodCandidates.length}`,
    `Strict Alive: ${vodResult.strictAliveCount}`,
    `Fallback Added: ${vodResult.fallbackAdded}`,
    `Final Selected: ${vodResult.selected.length}`,
    '',
    '[LIVE]',
    `Candidates: ${liveCandidates.length}`,
    `Strict Alive: ${liveResult.strictAliveCount}`,
    `Fallback Added: ${liveResult.fallbackAdded}`,
    `Final Selected: ${liveResult.selected.length}`,
    '',
    '[Top VOD]',
    topVod || '(none)',
    '',
    '[Top LIVE]',
    topLive || '(none)',
    '',
    '[Failed Upstreams]',
    failedUpstreams || '(none)',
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
