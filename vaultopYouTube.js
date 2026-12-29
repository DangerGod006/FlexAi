'use strict';
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { atomicJson, readJson } = require('./botSafety');

const CHANNEL_ID = 'UCD0sJ2S-GqEge_yTreGFAGQ';
const ALT_CHANNEL_ID = 'UC6tSyBL2fIIkM-oqslG0EFw';
const CHANNEL_URL = 'https://www.youtube.com/@vaultoplive';
const ALT_CHANNEL_URL = 'https://www.youtube.com/@Vaultopp';
const INSTAGRAM_HANDLE = 'vaultoplive';
const INSTAGRAM_URL = 'https://www.instagram.com/vaultoplive/';
const LOCAL_IG_PFP = path.join(__dirname, 'vault_ig_pfp.jpg');
const TOOL = path.join(__dirname, 'bin', 'yt-dlp');
const YT_CATALOG_FILE = path.join(__dirname, 'vaultop_yt_catalog.json');
const STREAM_STATE_FILE = path.join(__dirname, 'vaultop_stream_state.json');
const YT_COOKIE_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'Accept-Language': 'en-US,en;q=0.9',
  'Cookie': 'SOCS=CAI',
};

let statsCache = {
  channelName: 'VaultOP Live',
  channelUrl: CHANNEL_URL,
  subscribers: '5.09K+',
  videoCount: null,
  logoUrl: 'https://yt3.googleusercontent.com/xl64evAgngkMfd9QYz3sKZB0_bim9QXGRva7ZxlzLDgqOC5sFKJO8xz7SH0rr0wlB15Oa2wGuVA=s900-c-k-c0x00ffffff-no-rj',
  updatedAt: 0,
};

let liveCache = {
  isLive: false,
  id: null,
  title: null,
  url: null,
  channel: null,
  viewers: null,
  startedAtMs: null,
  updatedAt: 0,
};

let feedCache = { videos: [], streams: [], altVideos: [], updatedAt: 0 };
let catalogDb = readJson(YT_CATALOG_FILE, { updatedAt: 0, counts: {}, items: [] });
let streamState = readJson(STREAM_STATE_FILE, { isLive: false, currentStream: null, lastEndedStream: null, updatedAt: 0 });
let catalogSyncInFlight = null;
let lastPollTriggeredCatalogAt = 0;

let igCache = {
  handle: INSTAGRAM_HANDLE,
  url: INSTAGRAM_URL,
  title: 'Vault OP (@vaultoplive)',
  summary: 'Official Instagram (@vaultoplive)',
  imageUrl: null,
  imageBuffer: null,
  updatedAt: 0,
};
const searchCache = new Map();

function decodeXml(str) {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
}

function getIstDateKey(ms) {
  try {
    return new Date(ms).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  } catch {
    return '';
  }
}

function formatIstDateTime(ms) {
  if (!ms || !Number.isFinite(ms)) return '';
  try {
    return new Date(ms).toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: 'numeric',
      month: 'short',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    }) + ' IST';
  } catch {
    return '';
  }
}

function formatAgo(ms) {
  if (!ms || !Number.isFinite(ms)) return '';
  const diffSec = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (diffSec < 60) return 'just now';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  if (hrs < 24) return remMins > 0 ? `${hrs}h ${remMins}m ago` : `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ${hrs % 24}h ago`;
}

function formatDuration(sec) {
  const s = Number(sec);
  if (!s || !Number.isFinite(s) || s <= 0) return '';
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = Math.floor(s % 60);
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${rem}s`;
  return `${rem}s`;
}

function dayRelationIst(ms) {
  if (!ms) return '';
  const nowKey = getIstDateKey(Date.now());
  const targetKey = getIstDateKey(ms);
  if (targetKey === nowKey) return 'TODAY (IST)';
  const yestKey = getIstDateKey(Date.now() - 86400000);
  if (targetKey === yestKey) return 'YESTERDAY (IST)';
  return targetKey;
}

async function fetchRssFeed(channelId, limit = 15) {
  let t;
  try {
    const c = new AbortController();
    t = setTimeout(() => c.abort(), 3500);
    const res = await fetch(`https://www.youtube.com/feeds/videos.xml?channel_id=${channelId}`, {
      headers: { 'User-Agent': 'Mozilla/5.0' },
      signal: c.signal,
    });
    clearTimeout(t);
    if (!res.ok) return [];
    const xml = await res.text();
    const entries = [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/gi)].slice(0, limit);
    return entries.map(m => {
      const block = m[1];
      const id = (block.match(/<yt:videoId>([^<]+)<\/yt:videoId>/) || [])[1] || '';
      const title = decodeXml((block.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || 'Untitled');
      const publishedIso = (block.match(/<published>([^<]+)<\/published>/) || [])[1] || '';
      const updatedIso = (block.match(/<updated>([^<]+)<\/updated>/) || [])[1] || publishedIso;
      const publishedMs = Date.parse(publishedIso) || 0;
      const updatedMs = Date.parse(updatedIso) || publishedMs;
      const desc = decodeXml((block.match(/<media:description>([\s\S]*?)<\/media:description>/) || [])[1] || '').replace(/\s+/g, ' ').slice(0, 240);
      return {
        id,
        title,
        published: publishedIso.slice(0, 10),
        publishedIso,
        updatedIso,
        publishedMs,
        updatedMs,
        url: id ? `https://www.youtube.com/watch?v=${id}` : CHANNEL_URL,
        liveStatus: /live|finale|tournament|day\s*\d|stream/i.test(title) ? 'stream_or_vod' : 'none',
        description: desc,
      };
    });
  } catch {
    return [];
  } finally {
    clearTimeout(t);
  }
}

function runYtDlpJson(args, timeoutMs = 22000) {
  return new Promise((resolve, reject) => {
    const p = spawn(TOOL, [
      '--ignore-config', '--no-warnings', '--no-progress',
      '--socket-timeout', '10', '--retries', '1',
      '--js-runtimes', 'node:' + process.execPath,
      ...args,
    ], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    let done = false;
    const finish = (e, v) => {
      if (done) return;
      done = true;
      clearTimeout(t);
      e ? reject(e) : resolve(v);
    };
    const t = setTimeout(() => {
      try { p.kill('SIGKILL'); } catch {}
      finish(Error('yt-dlp timeout'));
    }, timeoutMs);
    p.stdout.on('data', b => { out += b; if (out.length > 15000000) finish(Error('output overflow')); });
    p.stderr.on('data', b => { err += b; });
    p.on('error', e => finish(e));
    p.on('close', code => {
      if (code !== 0) return finish(Error(err || 'yt-dlp failed ' + code));
      try { finish(null, JSON.parse(out)); } catch (e) { finish(e); }
    });
  });
}

function parseSubscriberCount(html) {
  const m1 = html.match(/"subscriberCountText":\{"content":"([^"]+)"\}/)
    || html.match(/"accessibilityLabel":"([0-9.,]+(?:\s*(?:thousand|million|K|M))?\s*subscribers)/i)
    || html.match(/([0-9.,]+[KMB]?\s+subscribers)/i);
  if (m1?.[1]) {
    return m1[1]
      .replace(/\s*thousand\s*/i, 'K ')
      .replace(/\s*million\s*/i, 'M ')
      .replace(/\s+/g, ' ')
      .trim();
  }
  return null;
}

async function fetchChannelStats(force = false) {
  if (!force && Date.now() - statsCache.updatedAt < 4 * 60 * 1000 && statsCache.updatedAt > 0) {
    return statsCache;
  }
  let t;
  try {
    const c = new AbortController();
    t = setTimeout(() => c.abort(), 3500);
    const res = await fetch(CHANNEL_URL, { headers: YT_COOKIE_HEADERS, signal: c.signal });
    clearTimeout(t);
    const html = await res.text();
    const parsedSubs = parseSubscriberCount(html);
    if (parsedSubs) statsCache.subscribers = parsedSubs;
    const vidMatch = html.match(/"accessibilityLabel":"[^"]*?,\s*([0-9.,]+)\s*videos"/i);
    if (vidMatch?.[1]) statsCache.videoCount = vidMatch[1];
    const ogImg = html.match(/<meta property="og:image" content="([^"]+)"/);
    if (ogImg?.[1]) statsCache.logoUrl = ogImg[1];
    statsCache.updatedAt = Date.now();
  } catch {} finally {
    clearTimeout(t);
  }
  return statsCache;
}

async function probeSingleLiveUrl(channelId, channelLabel) {
  let t;
  try {
    const c = new AbortController();
    t = setTimeout(() => c.abort(), 3200);
    const res = await fetch(`https://www.youtube.com/channel/${channelId}/live`, {
      headers: YT_COOKIE_HEADERS,
      signal: c.signal,
    });
    clearTimeout(t);
    const html = await res.text();
    const isLive = /"isLiveNow"\s*:\s*true/i.test(html) || /"isLive"\s*:\s*true/i.test(html);
    if (!isLive) return { isLive: false };
    const can = html.match(/<link rel="canonical" href="(https:\/\/www\.youtube\.com\/watch\?v=[^"]+)"/i);
    const vidMatch = html.match(/"videoId":"([A-Za-z0-9_-]{11})"/);
    const id = vidMatch?.[1] || (can?.[1] ? can[1].split('v=')[1]?.slice(0, 11) : null);
    const url = can?.[1] || (id ? `https://www.youtube.com/watch?v=${id}` : `${CHANNEL_URL}/streams`);
    const tMatch = html.match(/<meta name="title" content="([^"]+)"/i) || html.match(/<title>([^<]+)<\/title>/i);
    const title = tMatch?.[1] ? decodeXml(tMatch[1].replace(/ - YouTube$/i, '').trim()) : `${channelLabel} Live`;
    const viewersMatch = html.match(/"concurrentViewers":"(\d+)"/);
    const startMatch = html.match(/"startTimestamp":"([^"]+)"/);
    const startedAtMs = startMatch?.[1] ? (Date.parse(startMatch[1]) || Date.now()) : Date.now();
    return {
      isLive: true,
      id,
      title,
      url,
      channel: channelLabel,
      viewers: viewersMatch?.[1] ? Number(viewersMatch[1]) : null,
      startedAtMs,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

function saveStreamState() {
  try {
    atomicJson(STREAM_STATE_FILE, streamState);
  } catch {}
}

function updateStreamStateWithLiveAndRss(liveRes, mainRss) {
  let changed = false;
  if (liveRes?.isLive) {
    streamState.isLive = true;
    streamState.currentStream = {
      id: liveRes.id,
      title: liveRes.title,
      url: liveRes.url,
      channel: liveRes.channel,
      startedAtMs: liveRes.startedAtMs || streamState.currentStream?.startedAtMs || Date.now(),
      viewers: liveRes.viewers,
      lastSeenLiveMs: Date.now(),
    };
    changed = true;
  } else if (liveRes && !liveRes.isLive) {
    if (streamState.isLive && streamState.currentStream) {
      streamState.lastEndedStream = {
        ...streamState.currentStream,
        endedAtMs: Date.now(),
      };
    }
    streamState.isLive = false;
    streamState.currentStream = null;
    changed = true;
  }

  if (Array.isArray(mainRss) && mainRss.length) {
    const streamItemIds = new Set((catalogDb.items || []).filter(i => i.tab === 'stream').map(i => i.id));
    const latestRssStream = mainRss.find(v => streamItemIds.has(v.id) || v.liveStatus === 'stream_or_vod');
    if (latestRssStream && (!liveRes?.isLive || liveRes?.id !== latestRssStream.id)) {
      const catEntry = (catalogDb.items || []).find(i => i.id === latestRssStream.id);
      const endedMs = latestRssStream.updatedMs || latestRssStream.publishedMs || 0;
      const curEndedMs = streamState.lastEndedStream?.endedAtMs || 0;
      if (!streamState.lastEndedStream || latestRssStream.id === streamState.lastEndedStream.id || endedMs > curEndedMs) {
        streamState.lastEndedStream = {
          id: latestRssStream.id,
          title: latestRssStream.title,
          url: latestRssStream.url,
          channel: '@vaultoplive',
          startedAtMs: latestRssStream.publishedMs || null,
          endedAtMs: endedMs,
          durationSec: catEntry?.durationSec || streamState.lastEndedStream?.durationSec || null,
          viewCount: catEntry?.viewCount || streamState.lastEndedStream?.viewCount || null,
        };
        changed = true;
      }
    }
  }

  if (changed) {
    streamState.updatedAt = Date.now();
    saveStreamState();
  }
}

async function checkLiveStatus(force = false) {
  if (!force && Date.now() - liveCache.updatedAt < 30 * 1000 && liveCache.updatedAt > 0) {
    return liveCache;
  }
  const [mainLive, altLive] = await Promise.all([
    probeSingleLiveUrl(CHANNEL_ID, '@vaultoplive'),
    probeSingleLiveUrl(ALT_CHANNEL_ID, '@Vaultopp'),
  ]);
  const active = mainLive?.isLive ? mainLive : (altLive?.isLive ? altLive : null);
  if (active) {
    liveCache = { ...active, updatedAt: Date.now() };
  } else if (mainLive || altLive) {
    liveCache = { isLive: false, id: null, title: null, url: null, channel: null, viewers: null, startedAtMs: null, updatedAt: Date.now() };
  }
  updateStreamStateWithLiveAndRss(liveCache, feedCache.videos);
  return liveCache;
}

async function fetchInstagramProfile(includeImage = false) {
  const fresh = Date.now() - igCache.updatedAt < 10 * 60 * 1000 && igCache.updatedAt > 0;
  if (!fresh) {
    let t;
    try {
      const c = new AbortController();
      t = setTimeout(() => c.abort(), 3500);
      const res = await fetch(INSTAGRAM_URL, {
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)' },
        signal: c.signal,
      });
      clearTimeout(t);
      const html = await res.text();
      const ot = html.match(/<meta property="og:title" content="([^"]+)"/i);
      const od = html.match(/<meta property="og:description" content="([^"]+)"/i);
      const oi = html.match(/<meta property="og:image" content="([^"]+)"/i);
      const decode = s => String(s || '').replace(/&amp;/g, '&').replace(/&#x27;/g, "'").replace(/&quot;/g, '"');
      if (ot?.[1]) igCache.title = decode(ot[1]).replace(/\s*[•|].*$/, '').trim();
      if (od?.[1]) igCache.summary = decode(od[1]).replace(/\s+/g, ' ').trim();
      if (oi?.[1]) {
        const nextUrl = decode(oi[1]);
        if (nextUrl !== igCache.imageUrl) igCache.imageBuffer = null;
        igCache.imageUrl = nextUrl;
      }
      igCache.updatedAt = Date.now();
    } catch {} finally {
      clearTimeout(t);
    }
  }

  if (includeImage && !igCache.imageBuffer) {
    if (igCache.imageUrl) {
      let t;
      try {
        const c = new AbortController();
        t = setTimeout(() => c.abort(), 4000);
        const r = await fetch(igCache.imageUrl, { signal: c.signal });
        clearTimeout(t);
        if (r.ok) {
          const buf = Buffer.from(await r.arrayBuffer());
          if (buf.length > 500) igCache.imageBuffer = buf;
        }
      } catch {} finally {
        clearTimeout(t);
      }
    }
    if (!igCache.imageBuffer && fs.existsSync(LOCAL_IG_PFP)) {
      try { igCache.imageBuffer = fs.readFileSync(LOCAL_IG_PFP); } catch {}
    }
  }
  return igCache;
}

async function fetchInstagramWebMentions() {
  const fresh = Date.now() - (igCache.webMentionsAt || 0) < 20 * 60 * 1000 && igCache.webMentionsAt > 0;
  if (fresh) return igCache.webMentions || [];
  let t;
  try {
    const c = new AbortController();
    t = setTimeout(() => c.abort(), 3000);
    const url = 'https://news.google.com/rss/search?q=vaultoplive+OR+vaultop+minecraft+instagram&hl=en-IN&gl=IN&ceid=IN:en';
    const res = await fetch(url, { headers: { 'User-Agent': 'FlexAIBot/2.0' }, signal: c.signal });
    clearTimeout(t);
    if (res.ok) {
      const xml = await res.text();
      igCache.webMentions = [...xml.matchAll(/<item>[\s\S]*?<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>[\s\S]*?<pubDate>([^<]*)<\/pubDate>[\s\S]*?<\/item>/gi)]
        .slice(0, 4)
        .map(m => `${m[1].replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').trim()} (${m[2].slice(0, 16)})`);
    }
    igCache.webMentionsAt = Date.now();
  } catch {} finally {
    clearTimeout(t);
  }
  return igCache.webMentions || [];
}

async function fetchChannelFeed(force = false) {
  if (!force && Date.now() - feedCache.updatedAt < 45 * 1000 && feedCache.updatedAt > 0) {
    return feedCache;
  }
  try {
    const [mainRss, altRss] = await Promise.all([
      fetchRssFeed(CHANNEL_ID, 15),
      fetchRssFeed(ALT_CHANNEL_ID, 10),
    ]);
    if (mainRss.length || altRss.length) {
      const catStreams = (catalogDb.items || []).filter(i => i.channel === '@vaultoplive' && i.tab === 'stream').slice(0, 6);
      const streamIds = new Set((catalogDb.items || []).filter(i => i.tab === 'stream').map(i => i.id));
      const rssStreams = mainRss.filter(v => streamIds.has(v.id) || v.liveStatus === 'stream_or_vod');
      const mergedStreams = [];
      const seen = new Set();
      for (const s of [...rssStreams, ...catStreams]) {
        if (s?.id && !seen.has(s.id)) {
          seen.add(s.id);
          mergedStreams.push(s);
        }
      }
      feedCache = {
        videos: mainRss,
        streams: mergedStreams.slice(0, 8),
        altVideos: altRss,
        updatedAt: Date.now(),
      };
      updateStreamStateWithLiveAndRss(null, mainRss);
    }
  } catch {}
  return feedCache;
}

async function syncFullYouTubeCatalog() {
  if (catalogSyncInFlight) return catalogSyncInFlight;
  catalogSyncInFlight = (async () => {
    try {
      const tabs = [
        { channel: '@vaultoplive', tab: 'video', url: `${CHANNEL_URL}/videos` },
        { channel: '@vaultoplive', tab: 'stream', url: `${CHANNEL_URL}/streams` },
        { channel: '@vaultoplive', tab: 'short', url: `${CHANNEL_URL}/shorts` },
        { channel: '@Vaultopp', tab: 'video', url: `${ALT_CHANNEL_URL}/videos` },
        { channel: '@Vaultopp', tab: 'short', url: `${ALT_CHANNEL_URL}/shorts` },
      ];
      // Run sequential yt-dlp probes (1 process at a time) so 512MB container RAM never spikes from 5 concurrent Python runtimes
      const results = [];
      for (const t of tabs) {
        const res = await runYtDlpJson(['--flat-playlist', '--dump-single-json', t.url], 22000).catch(() => null);
        results.push(res);
        await new Promise(r => setTimeout(r, 150));
      }

      const rssMap = new Map();
      for (const r of [...(feedCache.videos || []), ...(feedCache.altVideos || [])]) {
        if (r?.id) rssMap.set(r.id, r);
      }

      const prevItems = Array.isArray(catalogDb.items) ? catalogDb.items : [];
      const byKey = new Map();
      const counts = { mainVideos: 0, mainStreams: 0, mainShorts: 0, altVideos: 0, altShorts: 0, total: 0 };

      tabs.forEach((t, idx) => {
        const freshEntries = (results[idx]?.entries || []).filter(e => e?.id);
        const tabEntries = freshEntries.length > 0
          ? freshEntries
          : prevItems.filter(p => p.channel === t.channel && p.tab === t.tab);

        if (t.channel === '@vaultoplive' && t.tab === 'video') counts.mainVideos = tabEntries.length;
        if (t.channel === '@vaultoplive' && t.tab === 'stream') counts.mainStreams = tabEntries.length;
        if (t.channel === '@vaultoplive' && t.tab === 'short') counts.mainShorts = tabEntries.length;
        if (t.channel === '@Vaultopp' && t.tab === 'video') counts.altVideos = tabEntries.length;
        if (t.channel === '@Vaultopp' && t.tab === 'short') counts.altShorts = tabEntries.length;

        if (freshEntries.length > 0) {
          freshEntries.forEach((e, pos) => {
            const rss = rssMap.get(e.id);
            const item = {
              id: e.id,
              channel: t.channel,
              tab: t.tab,
              order: pos,
              title: String(e.title || rss?.title || 'Untitled').trim(),
              url: e.url || `https://www.youtube.com/watch?v=${e.id}`,
              durationSec: Number(e.duration) || null,
              durationText: formatDuration(e.duration),
              viewCount: Number(e.view_count) || null,
              liveStatus: e.live_status || rss?.liveStatus || 'none',
              publishedAt: rss?.publishedIso || null,
              updatedAt: rss?.updatedIso || null,
              publishedMs: rss?.publishedMs || 0,
              updatedMs: rss?.updatedMs || 0,
              description: rss?.description || '',
            };
            const dedupKey = `${t.channel}:${e.id}`;
            if (!byKey.has(dedupKey)) byKey.set(dedupKey, item);
          });
        } else {
          for (const prev of tabEntries) {
            const dedupKey = `${prev.channel}:${prev.id}`;
            if (!byKey.has(dedupKey)) byKey.set(dedupKey, prev);
          }
        }
      });

      const items = [...byKey.values()];
      counts.total = items.length;
      if (items.length > 0) {
        catalogDb = { updatedAt: Date.now(), counts, items };
        atomicJson(YT_CATALOG_FILE, catalogDb);
        searchCache.clear();
        updateStreamStateWithLiveAndRss(null, feedCache.videos);
        console.log(`[YT CATALOG] Synced ${counts.total} items (@vaultoplive: ${counts.mainVideos} vids, ${counts.mainStreams} streams, ${counts.mainShorts} shorts | @Vaultopp: ${counts.altVideos} vids, ${counts.altShorts} shorts).`);
      }
    } catch (err) {
      console.error('[YT CATALOG ERROR]:', err.message);
    } finally {
      catalogSyncInFlight = null;
    }
    return catalogDb;
  })();
  return catalogSyncInFlight;
}

async function pollLiveAndRss() {
  try {
    const prevKnownIds = new Set((catalogDb.items || []).map(i => i.id));
    const wasLive = !!streamState.isLive;
    const [live, feed] = await Promise.all([checkLiveStatus(true), fetchChannelFeed(true)]);
    const rssIds = [...(feed.videos || []), ...(feed.altVideos || [])].map(v => v.id).filter(Boolean);
    const hasNewUpload = prevKnownIds.size > 0 && rssIds.some(id => !prevKnownIds.has(id));
    const streamJustEnded = wasLive && !live.isLive;
    const minGapMs = streamJustEnded ? 2 * 60 * 1000 : 8 * 60 * 1000;
    if ((hasNewUpload || streamJustEnded) && Date.now() - lastPollTriggeredCatalogAt >= minGapMs) {
      lastPollTriggeredCatalogAt = Date.now();
      syncFullYouTubeCatalog().catch(() => {});
    }
  } catch {}
}

async function refreshYouTubeBackground() {
  try {
    await Promise.all([fetchChannelStats(true), checkLiveStatus(true), fetchChannelFeed(true), fetchInstagramProfile(true)]);
    await syncFullYouTubeCatalog();
  } catch {}
}

async function searchVaultOpEvents(query, limit = 8) {
  const cleanQ = String(query || '').trim().slice(0, 120);
  if (!cleanQ) return [];
  const key = `${cleanQ.toLowerCase()}:${limit}`;
  const cached = searchCache.get(key);
  if (cached && Date.now() - cached.at < 5 * 60 * 1000) return cached.items;

  const stop = new Set(['the', 'and', 'for', 'kaun', 'kya', 'hai', 'koi', 'kab', 'video', 'videos', 'stream', 'streams', 'short', 'shorts', 'vault', 'vaultop', 'update', 'updates', 'latest', 'naya', 'new', 'batao', 'dikhao', 'all', 'har', 'sab', 'kuch']);
  const tokens = cleanQ.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(w => w.length >= 2 && !stop.has(w));
  const all = catalogDb.items?.length ? catalogDb.items : [...(feedCache.videos || []), ...(feedCache.streams || []), ...(feedCache.altVideos || [])];
  if (!tokens.length) return all.slice(0, limit);

  const scored = [];
  for (const item of all) {
    const hay = `${item.title || ''} ${item.description || ''} ${item.channel || ''} ${item.tab || ''}`.toLowerCase();
    let score = 0;
    for (const tok of tokens) {
      if (hay.includes(tok)) score += 2;
      if ((item.title || '').toLowerCase().includes(tok)) score += 2;
    }
    if (score > 0) scored.push({ score, item });
  }
  scored.sort((a, b) => (b.score - a.score) || ((b.item.updatedMs || b.item.publishedMs || 0) - (a.item.updatedMs || a.item.publishedMs || 0)) || ((a.item.order ?? 999) - (b.item.order ?? 999)));
  const hits = scored.slice(0, limit).map(s => s.item);
  searchCache.set(key, { items: hits, at: Date.now() });
  return hits;
}

function getStreamState() {
  return streamState;
}

function getCatalogSummary() {
  return catalogDb;
}

function formatLatestStreamLine(live, ended) {
  if (live?.isLive) {
    const sTxt = live.startedAtMs ? ` | Started: ${formatIstDateTime(live.startedAtMs)} (${formatAgo(live.startedAtMs)})` : '';
    const vTxt = live.viewers != null ? ` | Viewers: ${live.viewers}` : '';
    return `🔴 LIVE RIGHT NOW: "${live.title}" (${live.channel || '@vaultoplive'})${sTxt}${vTxt} | Watch: ${live.url}`;
  }
  if (ended) {
    const startTxt = ended.startedAtMs ? `Started ${formatIstDateTime(ended.startedAtMs)}` : '';
    const endTxt = ended.endedAtMs ? `Ended ${formatIstDateTime(ended.endedAtMs)} (${formatAgo(ended.endedAtMs)} — ${dayRelationIst(ended.endedAtMs)})` : '';
    const durTxt = ended.durationSec ? `Duration ${formatDuration(ended.durationSec)}` : '';
    const timing = [startTxt, endTxt, durTxt].filter(Boolean).join(' • ');
    return `⚫ OFFLINE NOW | Most Recent Ended Stream: "${ended.title}" (${ended.channel || '@vaultoplive'})${timing ? ` | ${timing}` : ''} | VOD: ${ended.url}`;
  }
  return '⚫ OFFLINE NOW';
}

async function buildYouTubePromptContext(userQuery) {
  const lower = String(userQuery || '').toLowerCase();
  const isYtOrEvent = /vault|live|stream|yt|youtube|video|vid|short|shorts|upload|uploaded|over|ended|khatam|band|aaj|kal|mpl|ipc|s3|stage|sunday|pvp|gangster|mirage|ice\s*boat|sister|event|events|tournament|tourney|league|leagues|challenge|teaser|prize|lava|upcoming|next|hua|hone\s*wala|honey\s*wala|ane\s*wala|aane\s*wala|pichh?la|konsa|kaunsa|kab|subs|subscribers?|logo|channel|match|day\s*\d|winner|schedule|town|insta|instagram|ig\b|reel|reels|updates?|recap|highlights?/.test(lower);
  if (!isYtOrEvent) return '';

  const timed = (p, fb) => Promise.race([p, new Promise(res => setTimeout(() => res(fb), 1500))]);
  const [stats, live, feed, ig, igMentions] = await Promise.all([
    timed(fetchChannelStats(), statsCache),
    timed(checkLiveStatus(Date.now() - liveCache.updatedAt > 25 * 1000), liveCache),
    timed(fetchChannelFeed(Date.now() - feedCache.updatedAt > 25 * 1000), feedCache),
    timed(fetchInstagramProfile(false), igCache),
    timed(fetchInstagramWebMentions(), []),
  ]);

  const nowIst = formatIstDateTime(Date.now());
  const counts = catalogDb.counts || {};
  const countNote = counts.total
    ? ` | Synced Full Catalog: ${counts.total} items (@vaultoplive: ${counts.mainVideos} Videos, ${counts.mainStreams} Streams, ${counts.mainShorts} Shorts | @Vaultopp: ${counts.altVideos} Videos, ${counts.altShorts} Shorts)`
    : '';

  const lines = [
    `[LIVE VAULTOP YOUTUBE & INSTAGRAM DATA — Checked ${nowIst}]:`,
    `- Live YouTube (@vaultoplive / ${CHANNEL_ID}): ${stats.channelName} (${stats.channelUrl}) | Subscribers: ${stats.subscribers}${stats.videoCount ? ` | Total Videos: ${stats.videoCount}` : ''}${countNote}`,
    `- Video YouTube (@Vaultopp / ${ALT_CHANNEL_ID}): ${ALT_CHANNEL_URL}`,
    `- Official Instagram (@${ig.handle}): ${ig.url} | Live Profile Info: ${ig.summary}${igMentions?.length ? ` | Public Mentions: ${igMentions.join(' ; ')}` : ''}`,
    `- STREAM STATUS: ${formatLatestStreamLine(live, streamState.lastEndedStream)}`,
  ];

  const mainVideos = (catalogDb.items || []).filter(i => i.channel === '@vaultoplive' && i.tab === 'video').slice(0, 6);
  if (mainVideos.length) {
    lines.push(`- @vaultoplive Latest Full Videos: ${mainVideos.map(v => `"${v.title}"${v.durationText ? ` (${v.durationText})` : ''}${v.viewCount ? ` [${v.viewCount} views]` : ''} ${v.url}`).join(' ; ')}`);
  }

  const mainShorts = (catalogDb.items || []).filter(i => i.channel === '@vaultoplive' && i.tab === 'short').slice(0, 6);
  if (mainShorts.length) {
    lines.push(`- @vaultoplive Latest Shorts: ${mainShorts.map(s => `"${s.title}"${s.viewCount ? ` [${s.viewCount} views]` : ''} ${s.url}`).join(' ; ')}`);
  }

  const streamList = (catalogDb.items || []).filter(i => i.channel === '@vaultoplive' && i.tab === 'stream').slice(0, 5);
  const effectiveStreams = streamList.length ? streamList : (feed.streams || []).slice(0, 5);
  if (effectiveStreams.length) {
    lines.push(`- @vaultoplive Recent Streams: ${effectiveStreams.map(s => {
      const endMs = s.updatedMs || s.publishedMs;
      const tPart = endMs ? ` (${dayRelationIst(endMs)} ${formatIstDateTime(endMs)}, ${formatAgo(endMs)})` : (s.published ? ` (${s.published})` : '');
      const dPart = s.durationText || (s.durationSec ? formatDuration(s.durationSec) : '') ? ` [${s.durationText || formatDuration(s.durationSec)}]` : '';
      return `"${s.title}"${tPart}${dPart} ${s.url}`;
    }).join(' ; ')}`);
  }

  const rssItems = (feed.videos || []).slice(0, 6);
  if (rssItems.length) {
    lines.push(`- @vaultoplive Latest Feed Uploads (RSS): ${rssItems.map(v => `"${v.title}" (Pub: ${formatIstDateTime(v.publishedMs)}, Upd: ${formatIstDateTime(v.updatedMs)} / ${formatAgo(v.updatedMs)}) ${v.url}`).join(' ; ')}`);
  }

  const altAll = (catalogDb.items || []).filter(i => i.channel === '@Vaultopp').slice(0, 6);
  const altList = altAll.length ? altAll : (feed.altVideos || []).slice(0, 5);
  if (altList.length) {
    lines.push(`- @Vaultopp Second Channel Videos & Shorts: ${altList.map(v => `"${v.title}"${v.durationText ? ` (${v.durationText})` : ''} ${v.url}`).join(' ; ')}`);
  }

  const hits = await searchVaultOpEvents(userQuery, 8);
  if (hits.length) {
    lines.push(`- Matching Videos/Streams/Shorts Across Full Catalog (${counts.total || hits.length} indexed): ${hits.map(h => `[${h.channel}/${h.tab}] "${h.title}"${h.durationText ? ` (${h.durationText})` : ''}${h.viewCount ? ` [${h.viewCount} views]` : ''} ${h.url}`).join(' ; ')}`);
  }

  lines.push('- PVP LEAGUES & SCHEDULE STATUS: Minecraft PvP League (PvP Leagues) OFFICIALLY ENDED on the day of the last live stream (28 Dec 2026 — "THE CHAMPIONS ARE HERE! Minecraft PvP League Grand Finals (LIVE)"). Recent Shorts match clips are post-finale highlights ONLY. Also, there is NO confirmed plan for this upcoming Sunday, and IPC S3 is expected possibly around March (no confirmed date yet — never say January).');
  lines.push('- IMPORTANT TIME & ACCURACY RULE: Compare stream/video timestamps ONLY in IST! If a stream ended within the last few hours or TODAY (IST), NEVER say "Kal" (yesterday) — say it JUST ended today/tonight with exact IST time & duration! And never invent unseen IG reel captions if Instagram does not expose individual post descriptions publicly — rely on synced YouTube Videos, Streams, Shorts, Discord #social-feeds, and announcements.');
  return lines.join('\n');
}

module.exports = {
  CHANNEL_ID,
  ALT_CHANNEL_ID,
  CHANNEL_URL,
  ALT_CHANNEL_URL,
  INSTAGRAM_HANDLE,
  INSTAGRAM_URL,
  fetchChannelStats,
  checkLiveStatus,
  fetchChannelFeed,
  fetchInstagramProfile,
  pollLiveAndRss,
  syncFullYouTubeCatalog,
  refreshYouTubeBackground,
  searchVaultOpEvents,
  buildYouTubePromptContext,
  getStreamState,
  getCatalogSummary,
  formatIstDateTime,
  formatAgo,
  formatDuration,
  dayRelationIst,
};
