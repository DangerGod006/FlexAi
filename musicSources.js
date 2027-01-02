'use strict';
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { PassThrough, Readable } = require('stream');
const yts = require('yt-search');
const { resolveYtDlpPath, resolveFfmpegPath, getYtDlpEnv } = require('./mediaBootstrap');
const { decryptSaavnMediaUrl } = require('./saavnCrypto');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const cache = new Map();
const inflight = new Map();
const directStreamUrlCache = new Map();
const inflightDirectUrl = new Map();
const inflightWarmTrack = new Map();
const saavnTrackCache = new Map();
const MAX_PLAYLIST_TRACKS = 75;
let ytBotBlockedUntil = 0;
let saavnCdnBlockedUntil = 0;

function isYtBotBlocked() {
  return Date.now() < ytBotBlockedUntil;
}

function markYtBotBlocked(errText = '') {
  if (/sign in to confirm|not a bot|login_required|cookies-from-browser/i.test(String(errText || ''))) {
    ytBotBlockedUntil = Date.now() + 60 * 60 * 1000;
  }
}

function isSaavnBlocked() {
  return Date.now() < saavnCdnBlockedUntil;
}

function markSaavnBlocked() {
  saavnCdnBlockedUntil = Date.now() + 20 * 60 * 1000;
}

function resolveCookiesPath() {
  const candidate = process.env.YTDLP_COOKIES_FILE || path.join(__dirname, 'cookies.txt');
  return candidate && fs.existsSync(candidate) ? candidate : null;
}

const RADIO = {
  title: 'Groove Salad · SomaFM live radio',
  url: 'https://ice2.somafm.com/groovesalad-128-mp3',
  artist: 'SomaFM',
  duration: 'LIVE',
  source: 'radio',
};

function stopChild(child) {
  if (!child) return;
  try {
    if (process.platform !== 'win32') process.kill(-child.pid, 'SIGKILL');
    else child.kill('SIGKILL');
  } catch {}
}

const clean = s => String(s || '').replace(/https?:\/\/\S+/g, '[source]').slice(-350);
const stamp = n => Number.isFinite(n) && n > 0 ? `${Math.floor(n / 60)}:${String(Math.floor(n % 60)).padStart(2, '0')}` : 'LIVE';

const BLOCKED_SONG_MSG = '🚫 Ye gaana allow nahi hai! Server VC mein **Trollywood**, gaali-wale ya abusive troll songs blocked hain.';
const BLOCKED_MUSIC_REGEX = /(?:\btrol{1,2}y?\s*wood\b|\bshudh\s*desi\s*gaali\b|\b(?:gaali|gali)\s*(?:version|song|songs|parody|rap|mix|edit|remix)\b|\b(?:abusive|gaali\s*galoch)\s*(?:song|songs|parody|version|rap|diss)\b|\bear\s*rape\b|\bmoan(?:ing)?\s*(?:prank|10\s*h|sound|audio|loop)\b|\b(?:bhosdi(?:ke|wala|wale)?|bsdk|madarchod|behenchod|bhenchod|chutiya(?:pa)?|randi(?:khana)?|gandu|loda|lauda|lund|choot|haramzada|haramkhor|jhant|tatti\s*song|hentai\s*moan|nsfw\s*audio)\b)/i;

function isBlockedMusicContent(...fields) {
  const combined = fields.filter(Boolean).join(' ').replace(/[_.-]+/g, ' ');
  return BLOCKED_MUSIC_REGEX.test(combined);
}

function filterCleanTracks(tracks, isPlaylist = false) {
  const kept = [];
  let blockedCount = 0;
  for (const t of tracks || []) {
    if (isBlockedMusicContent(t?.title, t?.artist, t?.streamQuery, t?.url)) {
      blockedCount++;
    } else {
      kept.push(t);
    }
  }
  if (!kept.length && blockedCount > 0) {
    throw Error(BLOCKED_SONG_MSG);
  }
  if (!isPlaylist && blockedCount > 0) {
    throw Error(BLOCKED_SONG_MSG);
  }
  return { tracks: kept, skippedBlockedCount: blockedCount };
}

function isSafePublicUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
    const h = u.hostname.toLowerCase();
    if (!h || h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal')) return false;
    if (/^(?:127\.|10\.|0\.|169\.254\.|192\.168\.)/.test(h)) return false;
    const m172 = h.match(/^172\.(\d+)\./);
    if (m172 && Number(m172[1]) >= 16 && Number(m172[1]) <= 31) return false;
    if (h === '::1' || h.startsWith('fc') || h.startsWith('fd') || h.startsWith('fe80')) return false;
    return true;
  } catch {
    return false;
  }
}

function ytDlpArgs(allowPlaylist = false, playlistLimit = MAX_PLAYLIST_TRACKS) {
  const args = [
    '--ignore-config',
    '--no-warnings',
    '--no-progress',
    '--socket-timeout', '6',
    '--retries', '1',
    '--fragment-retries', '1',
    '--js-runtimes', 'node:' + process.execPath,
    allowPlaylist ? '--yes-playlist' : '--no-playlist',
    ...(allowPlaylist ? ['--playlist-end', String(playlistLimit)] : []),
  ];
  const cookiesPath = resolveCookiesPath();
  if (cookiesPath) args.push('--cookies', cookiesPath);
  return args;
}

function parseHostname(value) {
  try {
    const u = new URL(value);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    return u;
  } catch {
    return null;
  }
}

function ytUrl(value) {
  const u = parseHostname(value);
  return !!(u && ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be', 'music.youtube.com'].includes(u.hostname.toLowerCase()));
}

function isYoutubePlaylistUrl(value) {
  const u = parseHostname(value);
  if (!u || !ytUrl(value)) return false;
  const listId = u.searchParams.get('list') || '';
  if (u.pathname.includes('/playlist') && listId) return true;
  // Queue real playlists/albums (`PL...`, `OLAK...`, `UU...`), not ephemeral radio mix `RD...` unless /playlist
  return Boolean(listId && !/^RD/i.test(listId));
}

function isYtDlpSupportedSite(value) {
  const u = parseHostname(value);
  if (!u) return false;
  const h = u.hostname.toLowerCase().replace(/^www\./, '');
  return (
    ytUrl(value) ||
    /(?:^|\.)(?:soundcloud\.com|snd\.sc|bandcamp\.com|mixcloud\.com|audiomack\.com|twitch\.tv|vimeo\.com|dailymotion\.com|tiktok\.com)$/i.test(h)
  );
}

function isDirectAudioUrl(value) {
  const u = parseHostname(value);
  if (!u || !isSafePublicUrl(value)) return false;
  return /\.(?:mp3|wav|ogg|opus|flac|m4a|aac|m3u8)(?:$|\?)/i.test(u.pathname + u.search);
}

function detectPlatformLabel(urlOrSource) {
  const s = String(urlOrSource || '').toLowerCase();
  if (s === 'spotify' || s.includes('spotify.com')) return 'Spotify';
  if (s === 'soundcloud' || s.includes('soundcloud.com')) return 'SoundCloud';
  if (s === 'applemusic' || s.includes('music.apple.com')) return 'Apple Music';
  if (s === 'deezer' || s.includes('deezer.com')) return 'Deezer';
  if (s === 'jiosaavn' || s.includes('jiosaavn.com')) return 'JioSaavn';
  if (s === 'bandcamp' || s.includes('bandcamp.com')) return 'Bandcamp';
  if (s === 'audiomack' || s.includes('audiomack.com')) return 'Audiomack';
  if (s === 'gaana' || s.includes('gaana.com')) return 'Gaana';
  if (s === 'radio' || s === 'stream') return 'Radio / Stream';
  if (s === 'local') return 'Local Library';
  return 'YouTube';
}

function extractYtDlpJson(input, { allowPlaylist = false, playlistLimit = MAX_PLAYLIST_TRACKS, timeoutMs = null } = {}) {
  const effectiveTimeout = timeoutMs || (allowPlaylist ? 28000 : 12000);
  return new Promise((resolve, reject) => {
    const p = spawn(resolveYtDlpPath(), [...ytDlpArgs(allowPlaylist, playlistLimit), '--flat-playlist', '--dump-single-json', input], {
      detached: process.platform !== 'win32',
      env: getYtDlpEnv(),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '', err = '', settled = false;
    const finish = (e, v) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      e ? reject(e) : resolve(v);
    };
    const timer = setTimeout(() => {
      stopChild(p);
      finish(Error('Music search timed out. Please retry.'));
    }, effectiveTimeout);
    p.stdout.on('data', b => {
      out += b;
      if (out.length > 12000000) {
        stopChild(p);
        finish(Error('Playlist response too large.'));
      }
    });
    p.stderr.on('data', b => { err = clean(err + b); markYtBotBlocked(err); });
    p.on('error', () => finish(Error('Music extractor is unavailable.')));
    p.on('close', code => {
      if (code !== 0) {
        markYtBotBlocked(err);
        return finish(Error('Music source could not be reached. ' + err));
      }
      try {
        finish(null, JSON.parse(out));
      } catch {
        finish(Error('Music source returned no usable results.'));
      }
    });
  });
}

async function fetchTextSafe(url, timeoutMs = 9000) {
  if (!isSafePublicUrl(url)) throw Error('Blocked unsafe URL.');
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'text/html,application/json,*/*' }, redirect: 'follow', signal: c.signal });
    const finalUrl = res.url || url;
    const text = await res.text();
    return { ok: res.ok, status: res.status, text, url: finalUrl };
  } finally {
    clearTimeout(t);
  }
}

async function resolveShortUrl(rawUrl) {
  const u = parseHostname(rawUrl);
  if (!u || !isSafePublicUrl(rawUrl)) return rawUrl;
  const h = u.hostname.toLowerCase();
  if (/^(?:spotify\.link|spoti\.fi|on\.soundcloud\.com|snd\.sc|deezer\.page\.link)$/i.test(h)) {
    try {
      const r = await fetchTextSafe(rawUrl, 7000);
      if (r.url && isSafePublicUrl(r.url)) return r.url;
    } catch {}
  }
  return rawUrl;
}

function decodeHtmlEntities(s) {
  return String(s || '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&#x27;/gi, "'").replace(/\u00a0/g, ' ').trim();
}

function parseSpotifyUriOrUrl(raw) {
  const s = String(raw || '').trim();
  const uriM = s.match(/^spotify:(track|album|playlist):([a-zA-Z0-9]+)$/i);
  if (uriM) return { kind: uriM[1].toLowerCase(), id: uriM[2], hasPt: false };
  const urlM = s.match(/open\.spotify\.com\/(?:intl-[a-z-]+\/)?(track|album|playlist)\/([a-zA-Z0-9]+)/i);
  if (!urlM) return null;
  let hasPt = false;
  try {
    const u = new URL(s);
    hasPt = Boolean(u.searchParams.get('pt'));
  } catch {}
  return { kind: urlM[1].toLowerCase(), id: urlM[2], hasPt };
}

async function resolveSpotify(spInfo, originalUrl) {
  const embedUrl = `https://open.spotify.com/embed/${spInfo.kind}/${spInfo.id}`;
  const res = await fetchTextSafe(embedUrl, 10000);
  const nextM = res.text.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i);
  if (!nextM) throw Error('Could not read that Spotify link. Check that it is public and valid.');
  const jd = JSON.parse(nextM[1]);
  const pageProps = jd?.props?.pageProps || {};
  const ent = pageProps?.state?.data?.entity;

  if (pageProps.status === 404 || !ent || !ent.type) {
    if (spInfo.kind === 'playlist') {
      throw Error('Ye Spotify playlist **Private** hai (invite link ya hidden)! Spotify app mein playlist khol ke **3 dots (⋮) -> Make public** karo, phir link bhejo.');
    }
    throw Error('Spotify link not found or is private.');
  }

  const cover = ent.coverArt?.sources?.[0]?.url || ent.visualIdentity?.image?.[0]?.url || null;
  if (spInfo.kind === 'track' || ent.type === 'track') {
    const title = ent.title || ent.name || 'Spotify Track';
    const artist = (ent.artists || []).map(a => a.name).filter(Boolean).join(', ') || ent.subtitle || 'Spotify';
    const durSec = ent.duration ? Math.round(ent.duration / 1000) : 0;
    return {
      platform: 'Spotify',
      playlistTitle: null,
      tracks: [{
        title: `${title}${artist && artist !== 'Spotify' ? ` — ${artist}` : ''}`,
        url: `https://open.spotify.com/track/${ent.id || spInfo.id}`,
        artist,
        duration: stamp(durSec),
        thumbnail: cover,
        source: 'spotify',
        streamQuery: `${title} ${artist} official audio`.trim(),
      }],
    };
  }

  const list = Array.isArray(ent.trackList) ? ent.trackList : [];
  if (!list.length) {
    throw Error(`Spotify ${spInfo.kind} khali hai ya tracks readable nahi hain.`);
  }
  const tracks = list.slice(0, MAX_PLAYLIST_TRACKS).map(item => {
    const tTitle = item.title || item.name || 'Track';
    const tArtist = String(item.subtitle || ent.subtitle || 'Spotify').replace(/\u00a0/g, ' ').trim();
    const tid = String(item.uri || '').split(':').pop();
    const tUrl = tid ? `https://open.spotify.com/track/${tid}` : originalUrl;
    const durSec = item.duration ? Math.round(item.duration / 1000) : 0;
    return {
      title: `${tTitle}${tArtist && tArtist !== 'Spotify' ? ` — ${tArtist}` : ''}`,
      url: tUrl,
      artist: tArtist || 'Spotify',
      duration: stamp(durSec),
      thumbnail: cover,
      source: 'spotify',
      streamQuery: `${tTitle} ${tArtist} official audio`.trim(),
    };
  });
  return {
    platform: 'Spotify',
    playlistTitle: ent.title || ent.name || `Spotify ${spInfo.kind}`,
    playlistUrl: `https://open.spotify.com/${spInfo.kind}/${spInfo.id}`,
    tracks,
  };
}

async function resolveAppleMusic(url) {
  const res = await fetchTextSafe(url, 10000);
  if (!res.ok) throw Error('Apple Music link unreachable or not found.');
  const ssrM = res.text.match(/<script[^>]*id="serialized-server-data"[^>]*>([\s\S]*?)<\/script>/i);
  const ogTitle = decodeHtmlEntities(res.text.match(/<meta property="og:title" content="([^"]+)"/i)?.[1] || '');
  const ogImage = res.text.match(/<meta property="og:image" content="([^"]+)"/i)?.[1] || null;
  const cleanPageTitle = ogTitle.replace(/\s+on Apple Music$/i, '').trim();

  if (ssrM) {
    try {
      const data = JSON.parse(ssrM[1]);
      const rawTracks = [];
      const seen = new Set();
      const walk = (o) => {
        if (!o || typeof o !== 'object' || rawTracks.length >= MAX_PLAYLIST_TRACKS) return;
        if (Array.isArray(o)) return o.forEach(walk);
        if (o.trackNumber && o.title && (o.artistName || o.subtitleLinks?.length)) {
          const tTitle = String(o.title).trim();
          const tArtist = String(o.artistName || o.subtitleLinks?.[0]?.title || 'Apple Music').trim();
          const key = `${tTitle}::${tArtist}`.toLowerCase();
          if (!seen.has(key)) {
            seen.add(key);
            rawTracks.push({
              title: `${tTitle} — ${tArtist}`,
              url,
              artist: tArtist,
              duration: o.duration ? stamp(Math.round(o.duration / 1000)) : 'Audio',
              thumbnail: ogImage,
              source: 'applemusic',
              streamQuery: `${tTitle} ${tArtist} official audio`,
            });
          }
        }
        for (const v of Object.values(o)) walk(v);
      };
      walk(data);
      if (rawTracks.length > 0) {
        return {
          platform: 'Apple Music',
          playlistTitle: rawTracks.length > 1 ? (cleanPageTitle || 'Apple Music Collection') : null,
          playlistUrl: url,
          tracks: rawTracks,
        };
      }
    } catch {}
  }

  if (!cleanPageTitle) throw Error('Could not parse Apple Music link.');
  const fallbackSearch = cleanPageTitle.replace(/\s+by\s+/i, ' ').trim();
  return {
    platform: 'Apple Music',
    playlistTitle: null,
    tracks: [{
      title: cleanPageTitle,
      url,
      artist: 'Apple Music',
      duration: 'Audio',
      thumbnail: ogImage,
      source: 'applemusic',
      streamQuery: `${fallbackSearch} official audio`,
    }],
  };
}

async function resolveDeezer(url) {
  const m = url.match(/deezer\.com\/(?:[a-z]{2}\/)?(track|album|playlist)\/(\d+)/i);
  if (!m) throw Error('Invalid Deezer link.');
  const [, kind, id] = m;
  const res = await fetchTextSafe(`https://api.deezer.com/${kind.toLowerCase()}/${id}`, 9000);
  const d = JSON.parse(res.text);
  if (d?.error) throw Error(d.error.message || 'Deezer track/playlist not found.');

  if (kind.toLowerCase() === 'track') {
    const artist = d.artist?.name || 'Deezer';
    return {
      platform: 'Deezer',
      playlistTitle: null,
      tracks: [{
        title: `${d.title} — ${artist}`,
        url: d.link || url,
        artist,
        duration: stamp(d.duration),
        thumbnail: d.album?.cover_medium || null,
        source: 'deezer',
        streamQuery: `${d.title} ${artist} official audio`,
      }],
    };
  }

  const list = Array.isArray(d.tracks?.data) ? d.tracks.data : [];
  if (!list.length) throw Error('Deezer playlist/album is empty.');
  const cover = d.cover_medium || d.picture_medium || null;
  return {
    platform: 'Deezer',
    playlistTitle: d.title || `Deezer ${kind}`,
    playlistUrl: d.link || url,
    tracks: list.slice(0, MAX_PLAYLIST_TRACKS).map(t => ({
      title: `${t.title}${t.artist?.name ? ` — ${t.artist.name}` : ''}`,
      url: t.link || url,
      artist: t.artist?.name || 'Deezer',
      duration: stamp(t.duration),
      thumbnail: cover,
      source: 'deezer',
      streamQuery: `${t.title} ${t.artist?.name || ''} official audio`.trim(),
    })),
  };
}

async function resolveGenericWebMusic(url) {
  const res = await fetchTextSafe(url, 9000);
  if (!res.ok) throw Error(`Could not load music link (HTTP ${res.status}).`);
  const ogTitle = decodeHtmlEntities(
    res.text.match(/<meta property="og:title" content="([^"]+)"/i)?.[1] ||
    res.text.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1] ||
    ''
  );
  const ogDesc = decodeHtmlEntities(res.text.match(/<meta property="og:description" content="([^"]+)"/i)?.[1] || '');
  const ogImg = res.text.match(/<meta property="og:image" content="([^"]+)"/i)?.[1] || null;
  const cleanedTitle = ogTitle
    .replace(/\s*[-|•]\s*(?:JioSaavn|Gaana(?:\.com)?|Wynk Music|Amazon Music|TIDAL|Shazam).*$/i, '')
    .replace(/\s+Song\s+by\s+/i, ' ')
    .trim();
  if (!cleanedTitle) throw Error('Could not extract song title from that link.');

  let artistHint = '';
  const artistM = ogDesc.match(/(?:by|artist|singer)\s+([a-z0-9\s,&.-]{2,45})/i);
  if (artistM) artistHint = artistM[1].trim();
  const q = `${cleanedTitle} ${artistHint}`.trim();
  const plat = detectPlatformLabel(url);
  return {
    platform: plat,
    playlistTitle: null,
    tracks: [{
      title: cleanedTitle,
      url,
      artist: artistHint || plat,
      duration: 'Audio',
      thumbnail: ogImg,
      source: plat.toLowerCase().replace(/\s+/g, ''),
      streamQuery: `${q} official audio`,
    }],
  };
}

async function searchJioSaavn(query, limit = 6) {
  const q = String(query || '').trim();
  if (!q) return [];
  const u = `https://www.jiosaavn.com/api.php?__call=search.getResults&_format=json&_marker=0&cc=in&includeMetaTags=1&n=${Math.min(10, Math.max(1, limit))}&p=1&q=${encodeURIComponent(q)}`;
  const res = await fetchTextSafe(u, 4500);
  if (!res.ok) return [];
  const j = JSON.parse(res.text);
  const rows = Array.isArray(j?.results) ? j.results : [];
  const out = [];
  for (const r of rows) {
    const enc = r?.encrypted_media_url || r?.more_info?.encrypted_media_url;
    if (!r?.id || !enc) continue;
    const title = decodeHtmlEntities(r.song || r.title || '');
    const artist = decodeHtmlEntities(
      r.primary_artists ||
      r?.more_info?.artistMap?.primary_artists?.map(a => a.name).join(', ') ||
      r.singers ||
      'JioSaavn'
    );
    if (!title || isBlockedMusicContent(title, artist, r.perma_url)) continue;
    const durSec = Number(r.duration || r?.more_info?.duration || 0) || 0;
    const thumb = typeof r.image === 'string' ? r.image.replace('150x150', '500x500') : null;
    const item = {
      id: String(r.id),
      title: artist && !title.toLowerCase().includes(artist.split(',')[0].trim().toLowerCase()) ? `${title} — ${artist}` : title,
      rawTitle: title,
      artist,
      duration: stamp(durSec),
      durationSec: durSec,
      thumbnail: thumb,
      url: (typeof r.perma_url === 'string' && isSafePublicUrl(r.perma_url)) ? r.perma_url : `https://www.jiosaavn.com/song/${r.id}`,
      encUrl: enc,
      source: 'jiosaavn',
      saavnId: String(r.id),
      streamQuery: `${title} ${artist}`.trim(),
      value: `saavn:${r.id}`,
    };
    if (saavnTrackCache.size > 300) saavnTrackCache.clear();
    saavnTrackCache.set(item.saavnId, item);
    out.push(item);
  }
  return out;
}

async function resolveSaavnStreamUrl(encUrl) {
  if (!encUrl || isSaavnBlocked()) return null;
  const cached = getCachedDirectUrl(`saavn_enc:${encUrl}`);
  if (cached) return cached;

  const baseDecrypted = decryptSaavnMediaUrl(encUrl);
  if (!baseDecrypted) return null;

  let saw403OrBlock = false;
  for (const suffix of ['_320.mp4', '_96.mp4']) {
    const candidate = baseDecrypted.replace(/_(?:320|160|96)\.mp4$/i, suffix);
    if (!isSafePublicUrl(candidate)) continue;
    const check = await fetch(candidate, {
      method: 'GET',
      headers: { Range: 'bytes=0-63', 'User-Agent': UA, Referer: 'https://www.jiosaavn.com/' },
      signal: AbortSignal.timeout(3000),
    }).catch(() => null);
    const ct = String(check?.headers?.get('content-type') || '').toLowerCase();
    if (check && (check.status === 200 || check.status === 206) && !ct.includes('text/html')) {
      setCachedDirectUrl(`saavn_enc:${encUrl}`, candidate);
      return candidate;
    }
    if (check && (check.status === 403 || check.status === 451)) saw403OrBlock = true;
    if (check?.status === 404) continue;
  }
  if (saw403OrBlock) markSaavnBlocked();
  return null;
}

async function resolveJioSaavnById(saavnId) {
  const id = String(saavnId || '').trim();
  if (!id) return null;
  const cached = saavnTrackCache.get(id);
  if (cached) {
    const streamUrl = await resolveSaavnStreamUrl(cached.encUrl).catch(() => null);
    if (streamUrl) return { ...cached, streamUrl };
  }
  const u = `https://www.jiosaavn.com/api.php?__call=song.getDetails&_format=json&_marker=0&cc=in&pids=${encodeURIComponent(id)}`;
  const res = await fetchTextSafe(u, 5000);
  if (!res.ok) return null;
  const j = JSON.parse(res.text);
  const r = j?.songs?.[0] || j?.[id];
  const enc = r?.encrypted_media_url || r?.more_info?.encrypted_media_url;
  if (!r || !enc) return null;
  const title = decodeHtmlEntities(r.song || r.title || 'Track');
  const artist = decodeHtmlEntities(r.primary_artists || r.singers || 'JioSaavn');
  if (isBlockedMusicContent(title, artist, r.perma_url)) throw Error(BLOCKED_SONG_MSG);
  const streamUrl = await resolveSaavnStreamUrl(enc);
  if (!streamUrl) return null;
  const durSec = Number(r.duration || 0) || 0;
  return {
    title: artist && !title.toLowerCase().includes(artist.split(',')[0].trim().toLowerCase()) ? `${title} — ${artist}` : title,
    rawTitle: title,
    artist,
    url: (typeof r.perma_url === 'string' && isSafePublicUrl(r.perma_url)) ? r.perma_url : `https://www.jiosaavn.com/song/${id}`,
    duration: stamp(durSec),
    durationSec: durSec,
    thumbnail: typeof r.image === 'string' ? r.image.replace('150x150', '500x500') : null,
    source: 'jiosaavn',
    saavnId: id,
    encUrl: enc,
    streamUrl,
    streamQuery: `${title} ${artist}`.trim(),
  };
}

async function searchDeezerFast(query, limit = 6) {
  const q = String(query || '').trim();
  if (!q) return [];
  const res = await fetchTextSafe(`https://api.deezer.com/search?q=${encodeURIComponent(q)}&limit=${Math.min(10, Math.max(1, limit))}`, 3500);
  if (!res.ok) return [];
  const j = JSON.parse(res.text);
  const rows = Array.isArray(j?.data) ? j.data : [];
  return rows
    .filter(r => r?.title && r?.link && !isBlockedMusicContent(r.title, r.artist?.name, r.link))
    .map(r => {
      const title = String(r.title || '').trim();
      const artist = String(r.artist?.name || '').trim();
      return {
        title: artist ? `${title} — ${artist}` : title,
        rawTitle: title,
        artist,
        duration: stamp(r.duration || 0),
        durationSec: Number(r.duration || 0) || 0,
        thumbnail: r.album?.cover_medium || null,
        url: r.link,
        source: 'deezer',
        value: r.link && r.link.length <= 100 ? r.link : `${title} ${artist}`.slice(0, 100),
      };
    });
}

function isReasonableTrackMatch(query, candidateTitle = '', candidateArtist = '') {
  const stop = new Set(['song', 'songs', 'official', 'audio', 'video', 'lyric', 'lyrics', 'music', 'full', 'hd', '4k', 'by', 'ft', 'feat', 'the', 'and', 'of', 'in', 'a']);
  const tokens = String(query || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(t => t.length >= 2 && !stop.has(t));
  if (!tokens.length) return true;
  const hay = `${candidateTitle} ${candidateArtist}`.toLowerCase().replace(/[^a-z0-9\s]/g, ' ');
  const hits = tokens.filter(t => hay.includes(t)).length;
  return hits >= Math.min(2, tokens.length) || (tokens.length === 1 && hits === 1) || (tokens.length >= 3 && hits / tokens.length >= 0.45);
}

function isStudioRemixOrNiche(query) {
  return /\b(?:slowed|reverb|lofi|lo-fi|nightcore|phonk|mashup|remix|bgm|ost|8d|sped\s*up|amv|bass\s*boosted|karaoke|instrumental|cover|podcast|interview|episode)\b/i.test(String(query || ''));
}

async function resolveJioSaavnPlayableForQuery(query) {
  const rows = await searchJioSaavn(query, 5).catch(() => []);
  let tries = 0;
  for (const item of rows) {
    if (!isReasonableTrackMatch(query, item.rawTitle || item.title, item.artist)) continue;
    const streamUrl = await resolveSaavnStreamUrl(item.encUrl).catch(() => null);
    if (streamUrl) return { ...item, streamUrl };
    if (++tries >= 2) break;
  }
  return null;
}

async function searchItunesFast(query, limit = 6) {
  const q = String(query || '').trim();
  if (!q) return [];
  const res = await fetchTextSafe(`https://itunes.apple.com/search?media=music&entity=song&limit=${Math.min(10, Math.max(1, limit))}&term=${encodeURIComponent(q)}`, 2800).catch(() => null);
  if (!res?.ok) return [];
  const j = JSON.parse(res.text);
  const rows = Array.isArray(j?.results) ? j.results : [];
  return rows
    .filter(r => r?.trackName && !isBlockedMusicContent(r.trackName, r.artistName))
    .map(r => {
      const rawTitle = String(r.trackName || '').trim();
      const artist = String(r.artistName || '').trim();
      const durSec = r.trackTimeMillis ? Math.round(r.trackTimeMillis / 1000) : 0;
      const cleanName = rawTitle.replace(/\s*\((?:From|feat\.|ft\.|with)[^)]*\)/gi, '').trim();
      const primaryArtist = artist.split(/[,&]/)[0].trim();
      return {
        title: artist ? `${rawTitle} — ${artist}` : rawTitle,
        rawTitle,
        artist,
        duration: stamp(durSec),
        durationSec: durSec,
        thumbnail: r.artworkUrl100 ? r.artworkUrl100.replace('100x100bb', '500x500bb') : null,
        url: r.trackViewUrl || '',
        source: 'itunes',
        value: `${cleanName} ${primaryArtist}`.replace(/\s+/g, ' ').trim().slice(0, 100),
      };
    });
}

async function searchYtsFast(query, limit = 6) {
  const q = String(query || '').trim();
  if (!q) return [];
  const res = await Promise.race([
    yts(q),
    new Promise((_, rej) => setTimeout(() => rej(Error('yt-search timeout')), 3000)),
  ]).catch(() => null);
  const vids = Array.isArray(res?.videos) ? res.videos : [];
  return vids
    .filter(v => v?.url && v?.title && !isBlockedMusicContent(v.title, v.author?.name, v.url))
    .slice(0, limit)
    .map(v => {
      const title = String(v.title || '').trim();
      const artist = String(v.author?.name || '').trim();
      const cleanQueryVal = `${title.replace(/\s*[([].*?[)\]]\s*/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 72)} ${artist.slice(0, 24)}`.trim();
      return {
        title,
        rawTitle: title,
        artist,
        duration: v.timestamp || stamp(v.seconds || 0),
        durationSec: Number(v.seconds || 0) || 0,
        thumbnail: v.thumbnail || v.image || null,
        url: v.url,
        source: 'youtube',
        value: cleanQueryVal.slice(0, 100),
      };
    });
}

async function searchAudiusTracks(query, limit = 5) {
  const q = String(query || '').trim();
  if (!q) return [];
  const res = await fetchTextSafe(`https://discoveryprovider.audius.co/v1/tracks/search?query=${encodeURIComponent(q)}&limit=${Math.min(8, Math.max(1, limit))}`, 3500).catch(() => null);
  if (!res?.ok) return [];
  const j = JSON.parse(res.text);
  const rows = Array.isArray(j?.data) ? j.data : [];
  const studioWanted = isStudioRemixOrNiche(q);
  return rows
    .filter(r => r?.id && r?.title && r?.is_streamable !== false && (!r.duration || r.duration >= 45) && !isBlockedMusicContent(r.title, r.user?.name))
    .map(r => {
      const title = String(r.title || '').trim();
      const artist = String(r.user?.name || 'Audius').trim();
      const streamUrl = `https://discoveryprovider.audius.co/v1/tracks/${encodeURIComponent(r.id)}/stream`;
      const isDerivative = /\b(?:cover|slowed|reverb|lofi|remix|mashup|8d|sped\s*up)\b/i.test(title);
      const score = (isReasonableTrackMatch(q, title, artist) ? 4 : 0) - (!studioWanted && isDerivative ? 3 : 0);
      return {
        title: title.toLowerCase().includes(artist.toLowerCase()) ? title : `${title} — ${artist}`,
        rawTitle: title,
        artist,
        duration: stamp(r.duration || 0),
        durationSec: Number(r.duration || 0) || 0,
        thumbnail: r.artwork?.['480x480'] || r.artwork?.['150x150'] || null,
        url: r.permalink ? `https://audius.co${r.permalink}` : streamUrl,
        streamUrl,
        source: 'audius',
        streamQuery: `${title} ${artist}`.trim(),
        _score: score,
      };
    })
    .sort((a, b) => b._score - a._score);
}

async function resolveAudiusPlayable(query) {
  const hits = await searchAudiusTracks(query, 5).catch(() => []);
  for (const h of hits) {
    if (!isReasonableTrackMatch(query, h.rawTitle, h.artist)) continue;
    const chk = await fetch(h.streamUrl, { method: 'GET', headers: { Range: 'bytes=0-255', 'User-Agent': UA }, redirect: 'follow', signal: AbortSignal.timeout(4000) }).catch(() => null);
    const ct = String(chk?.headers?.get('content-type') || '').toLowerCase();
    if (chk && (chk.status === 200 || chk.status === 206) && !ct.includes('text/html')) {
      return h;
    }
  }
  return null;
}

function scoreSoundCloudTrack(track, query) {
  const q = String(query || '');
  const title = String(track?.title || '');
  const artist = String(track?.artist || '');
  const studioWanted = isStudioRemixOrNiche(q);
  const stop = new Set(['song', 'songs', 'official', 'audio', 'video', 'the', 'and', 'a']);
  const tokens = q.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(t => t.length >= 2 && !stop.has(t));
  const hay = `${title} ${artist}`.toLowerCase();
  let score = tokens.filter(t => hay.includes(t)).length * 2;
  if (!studioWanted && /\b(?:cover|slowed|reverb|lofi|lo-fi|remix|mashup|8d|sped\s*up|dj|karaoke|instrumental)\b/i.test(title)) {
    score -= 4;
  }
  if (Number(track?.durationSec || 0) > 480) score -= 2; // avoid long DJ mixes
  return score;
}

async function searchSoundCloudFullTracks(query, limit = 5, timeoutMs = 9500) {
  const data = await extractYtDlpJson(`scsearch${limit}:${query}`, { timeoutMs }).catch(() => null);
  const entries = (Array.isArray(data?.entries) ? data.entries : [data]).filter(Boolean);
  return entries
    .filter(x => {
      const url = x.webpage_url || x.url || '';
      const dur = Number(x.duration || 0);
      return url && !/\/preview\//i.test(url) && (dur === 0 || dur >= 45) && !isBlockedMusicContent(x.title, x.uploader, url);
    })
    .map(x => {
      const tr = {
        title: x.title || 'SoundCloud Track',
        url: x.webpage_url || x.url,
        artist: x.uploader || x.channel || 'SoundCloud',
        duration: stamp(x.duration),
        durationSec: Number(x.duration || 0) || 0,
        thumbnail: x.thumbnail || x.thumbnails?.at(-1)?.url || null,
        source: 'soundcloud',
      };
      tr._score = scoreSoundCloudTrack(tr, query);
      return tr;
    })
    .sort((a, b) => b._score - a._score);
}

async function fastSuggest(query) {
  const cleanQ = String(query || '').trim().slice(0, 120);
  if (!cleanQ || cleanQ.length < 2) return [];
  if (isBlockedMusicContent(cleanQ)) return [];

  let deezerItems = [];
  let itunesItems = [];
  let saavnItems = [];
  let audiusItems = [];

  let timer;
  const tasks = [
    searchDeezerFast(cleanQ, 5).then(r => { if (Array.isArray(r)) deezerItems = r; }).catch(() => {}),
    searchItunesFast(cleanQ, 6).then(r => { if (Array.isArray(r)) itunesItems = r; }).catch(() => {}),
    (isSaavnBlocked() ? Promise.resolve([]) : searchJioSaavn(cleanQ, 4)).then(r => { if (Array.isArray(r)) saavnItems = r; }).catch(() => {}),
    searchAudiusTracks(cleanQ, 3).then(r => { if (Array.isArray(r)) audiusItems = r; }).catch(() => {}),
  ];
  await Promise.race([
    Promise.allSettled(tasks),
    new Promise(resolve => { timer = setTimeout(resolve, 1650); }),
  ]);
  clearTimeout(timer);

  const seen = new Set();
  const merged = [];
  const buckets = [itunesItems, deezerItems, saavnItems, audiusItems];
  const maxLen = Math.max(...buckets.map(b => b.length));
  for (let i = 0; i < maxLen && merged.length < 10; i++) {
    for (const bucket of buckets) {
      const src = bucket[i];
      if (!src) continue;
      const baseTitle = (src.rawTitle || src.title || '').replace(/\s*[([].*?[)\]]\s*/g, ' ').trim();
      const dedupeKey = `${baseTitle.toLowerCase().slice(0, 28)}::${(src.artist || '').toLowerCase().split(/[,&]/)[0].trim()}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      let label = `${src.rawTitle || src.title}${src.artist ? ` – ${src.artist}` : ''} [${src.duration || 'Audio'}]`;
      if (label.length > 100) label = label.slice(0, 97) + '...';
      // Pass clean playable text query so /play always routes through the multi-platform resilient resolver
      const cleanPlayVal = (src.source === 'itunes' || src.source === 'deezer' || src.source === 'jiosaavn')
        ? (src.value && !src.value.startsWith('http') && !src.value.startsWith('saavn:')
          ? src.value
          : `${baseTitle} ${String(src.artist || '').split(/[,&]/)[0].trim()}`.replace(/\s+/g, ' ').trim().slice(0, 100))
        : String(src.value || src.url || `${baseTitle} ${src.artist}`).slice(0, 100);
      if (!cleanPlayVal) continue;
      merged.push({ name: label, value: cleanPlayVal });
      if (merged.length >= 10) break;
    }
  }
  return merged;
}

async function search(query) {
  query = String(query || '').trim().slice(0, 300);
  if (!query) return { videos: [] };
  if (isBlockedMusicContent(query)) throw Error(BLOCKED_SONG_MSG);
  if (/^https?:/i.test(query) || /^saavn:/i.test(query)) {
    const resolved = await resolveMany(query);
    return {
      videos: resolved.tracks.map(t => ({
        title: t.title,
        url: t.url,
        author: { name: t.artist },
        timestamp: t.duration,
        duration: 0,
        thumbnail: t.thumbnail,
      })),
    };
  }

  let searchTerm = query;
  let searchPrefix = 'ytsearch5:';
  if (/^(?:sc|soundcloud)\s*[:\-]\s*/i.test(searchTerm)) {
    searchPrefix = 'scsearch5:';
    searchTerm = searchTerm.replace(/^(?:sc|soundcloud)\s*[:\-]\s*/i, '').trim();
  } else if (/^(?:yt|youtube|ytm)\s*[:\-]\s*/i.test(searchTerm)) {
    searchTerm = searchTerm.replace(/^(?:yt|youtube|ytm)\s*[:\-]\s*/i, '').trim();
  }

  const key = `${searchPrefix}${searchTerm}`.toLowerCase();
  const hit = cache.get(key);
  if (hit && hit.expires > Date.now()) return hit.value;
  if (inflight.has(key)) return inflight.get(key);

  const task = (async () => {
    let rawVideos = [];
    if (searchPrefix === 'ytsearch5:') {
      const [ytsHits, deezerHits, audiusHits, saavnHits] = await Promise.allSettled([
        searchYtsFast(searchTerm, 5),
        searchDeezerFast(searchTerm, 4),
        searchAudiusTracks(searchTerm, 4),
        isSaavnBlocked() ? Promise.resolve([]) : searchJioSaavn(searchTerm, 4),
      ]);
      const combined = [
        ...(ytsHits.status === 'fulfilled' ? ytsHits.value : []),
        ...(saavnHits.status === 'fulfilled' ? saavnHits.value : []),
        ...(deezerHits.status === 'fulfilled' ? deezerHits.value : []),
        ...(audiusHits.status === 'fulfilled' ? audiusHits.value : []),
      ];
      rawVideos = combined.map(x => ({
        title: x.title,
        url: x.url,
        author: { name: x.artist },
        timestamp: x.duration,
        duration: x.durationSec,
        thumbnail: x.thumbnail,
      }));
    }

    if (!rawVideos.length) {
      const scHits = await searchSoundCloudFullTracks(searchTerm, 5);
      rawVideos = scHits.map(s => ({
        title: s.title,
        url: s.url,
        author: { name: s.artist },
        timestamp: s.duration,
        duration: s.durationSec,
        thumbnail: s.thumbnail,
      }));
    }

    const cleanVideos = rawVideos.filter(v => !isBlockedMusicContent(v.title, v.author?.name, v.url));
    if (rawVideos.length && !cleanVideos.length) throw Error(BLOCKED_SONG_MSG);
    const value = { videos: cleanVideos };
    cache.set(key, { value, expires: Date.now() + 900000 });
    if (cache.size > 200) cache.delete(cache.keys().next().value);
    return value;
  })().finally(() => inflight.delete(key));

  inflight.set(key, task);
  return task;
}

function local(query) {
  const root = path.join(__dirname, 'music');
  if (!fs.existsSync(root)) return null;
  const file = fs.readdirSync(root).find(n => /\.(mp3|wav|ogg|flac|m4a|aac)$/i.test(n) && n.toLowerCase().includes(query.toLowerCase()));
  return file ? { title: path.parse(file).name, url: 'https://discord.com', artist: 'Local music library', duration: 'Audio', source: 'local', file } : null;
}

async function resolveMany(query) {
  query = String(query || '').trim();
  if (!query) throw Error('Song name ya YouTube / Spotify / SoundCloud / Apple Music / JioSaavn link do!');
  if (isBlockedMusicContent(query)) throw Error(BLOCKED_SONG_MSG);
  const res = await _resolveManyUnsafe(query);
  if (res?.playlistTitle && isBlockedMusicContent(res.playlistTitle)) {
    throw Error(BLOCKED_SONG_MSG);
  }
  const filtered = filterCleanTracks(res.tracks, Boolean(res.playlistTitle || (res.tracks?.length || 0) > 1));
  return { ...res, tracks: filtered.tracks, skippedBlockedCount: filtered.skippedBlockedCount };
}

async function _resolveManyUnsafe(query) {
  if (/^(?:radio|lofi|24\/7)$/i.test(query)) {
    return { platform: 'Radio', playlistTitle: null, tracks: [{ ...RADIO }] };
  }
  const saavnTok = query.match(/^saavn:([a-zA-Z0-9_-]+)$/i);
  if (saavnTok) {
    const tr = await resolveJioSaavnById(saavnTok[1]);
    if (tr) return { platform: 'JioSaavn', playlistTitle: null, tracks: [tr] };
  }
  const own = local(query);
  if (own) return { platform: 'Local Library', playlistTitle: null, tracks: [own] };

  // Resolve shortlinks first
  if (/^https?:/i.test(query)) {
    query = await resolveShortUrl(query);
  }

  // 1. Spotify Track / Album / Playlist
  const spInfo = parseSpotifyUriOrUrl(query);
  if (spInfo) {
    return await resolveSpotify(spInfo, query);
  }

  // 2. Direct audio stream / file URL
  if (isDirectAudioUrl(query)) {
    const cleanName = decodeURIComponent(path.basename(parseHostname(query).pathname || 'Audio Stream')).replace(/\.[a-z0-9]+$/i, '') || 'Direct Audio Stream';
    return {
      platform: 'Radio / Stream',
      playlistTitle: null,
      tracks: [{
        title: cleanName,
        url: query,
        artist: parseHostname(query).hostname,
        duration: 'LIVE',
        thumbnail: null,
        source: 'stream',
      }],
    };
  }

  // 3. YouTube / SoundCloud / Bandcamp / Mixcloud / Audiomack (via yt-dlp)
  if (/^https?:/i.test(query)) {
    if (!isSafePublicUrl(query)) throw Error('Blocked unsafe URL.');
    const u = parseHostname(query);
    const host = u?.hostname.toLowerCase() || '';

    if (host.includes('music.apple.com')) return await resolveAppleMusic(query);
    if (host.includes('deezer.com')) return await resolveDeezer(query);

    if (isYtDlpSupportedSite(query)) {
      const wantPlaylist = isYoutubePlaylistUrl(query) || (!ytUrl(query) && /\/(?:sets|album|playlist)/i.test(u.pathname));
      let data = null;
      try {
        data = await extractYtDlpJson(query, { allowPlaylist: wantPlaylist, playlistLimit: MAX_PLAYLIST_TRACKS });
      } catch (ytErr) {
        markYtBotBlocked(ytErr?.message);
        if (ytUrl(query) && !wantPlaylist) {
          const oeRes = await fetchTextSafe(`https://www.youtube.com/oembed?url=${encodeURIComponent(query)}&format=json`, 5000).catch(() => null);
          if (oeRes?.ok) {
            const oe = JSON.parse(oeRes.text);
            if (oe?.title) {
              return {
                platform: 'YouTube',
                playlistTitle: null,
                tracks: [{
                  title: oe.title,
                  url: query,
                  artist: oe.author_name || 'YouTube',
                  duration: 'Audio',
                  thumbnail: oe.thumbnail_url || null,
                  source: 'youtube',
                  streamQuery: `${oe.title} ${oe.author_name || ''}`.trim(),
                }],
              };
            }
          }
        }
        throw ytErr;
      }
      const entries = (Array.isArray(data?.entries) && data.entries.length) ? data.entries : [data];
      const tracks = entries
        .filter(x => x && (x.webpage_url || x.url || x.id))
        .slice(0, MAX_PLAYLIST_TRACKS)
        .map(x => {
          let trackUrl = x.webpage_url || x.url || '';
          if (!/^https?:/i.test(trackUrl) && x.id && ytUrl(query)) {
            trackUrl = `https://www.youtube.com/watch?v=${x.id}`;
          }
          const plat = detectPlatformLabel(trackUrl || query);
          return {
            title: x.title || 'Music Track',
            url: trackUrl || query,
            artist: x.uploader || x.channel || x.artist || plat,
            duration: stamp(x.duration),
            thumbnail: x.thumbnail || x.thumbnails?.at(-1)?.url || null,
            source: plat.toLowerCase().replace(/\s+/g, ''),
          };
        });
      if (!tracks.length) throw Error('Could not extract playable tracks from that link.');
      const isPl = tracks.length > 1 || (data?._type === 'playlist' && tracks.length > 0);
      return {
        platform: detectPlatformLabel(query),
        playlistTitle: isPl ? (data?.title || 'Playlist') : null,
        playlistUrl: query,
        tracks,
      };
    }

    // Fallback for JioSaavn, Gaana, Wynk, Amazon Music, Tidal, Shazam, etc.
    return await resolveGenericWebMusic(query);
  }

  // 4. Smart Plain Text Search (Fast JioSaavn DES -> SoundCloud Full / Audius / YouTube)
  const forceSc = /^(?:sc|soundcloud)\s*[:\-]\s*/i.test(query);
  const forceYt = /^(?:yt|youtube|ytm)\s*[:\-]\s*/i.test(query);
  const cleanSearch = query.replace(/^(?:sc|soundcloud|yt|youtube|ytm)\s*[:\-]\s*/i, '').trim();

  if (!forceSc && !forceYt && !isStudioRemixOrNiche(cleanSearch) && !isSaavnBlocked()) {
    const saavnTrack = await resolveJioSaavnPlayableForQuery(cleanSearch).catch(() => null);
    if (saavnTrack) {
      return { platform: 'JioSaavn', playlistTitle: null, tracks: [saavnTrack] };
    }
  }

  if (forceSc || isYtBotBlocked()) {
    const scList = await searchSoundCloudFullTracks(cleanSearch, 5);
    if (scList.length) {
      return { platform: 'SoundCloud', playlistTitle: null, tracks: [scList[0]] };
    }
    const audTrack = await resolveAudiusPlayable(cleanSearch).catch(() => null);
    if (audTrack) {
      return { platform: 'Audius', playlistTitle: null, tracks: [audTrack] };
    }
  }

  const [ytsRes, scRes, audRes] = await Promise.allSettled([
    searchYtsFast(cleanSearch, 3),
    searchSoundCloudFullTracks(cleanSearch, 4),
    resolveAudiusPlayable(cleanSearch),
  ]);
  const ytsList = ytsRes.status === 'fulfilled' ? ytsRes.value : [];
  const scList = scRes.status === 'fulfilled' ? scRes.value : [];
  const audTrack = audRes.status === 'fulfilled' ? audRes.value : null;

  if (!isYtBotBlocked() && ytsList.length) {
    const top = ytsList[0];
    return {
      platform: 'YouTube',
      playlistTitle: null,
      tracks: [{
        title: top.title,
        url: top.url,
        artist: top.artist,
        duration: top.duration,
        thumbnail: top.thumbnail,
        source: 'youtube',
        streamQuery: `${cleanSearch}`.trim(),
      }],
    };
  }
  if (scList.length) return { platform: 'SoundCloud', playlistTitle: null, tracks: [scList[0]] };
  if (audTrack) return { platform: 'Audius', playlistTitle: null, tracks: [audTrack] };
  if (ytsList.length) {
    const top = ytsList[0];
    return {
      platform: 'YouTube',
      playlistTitle: null,
      tracks: [{
        title: top.title,
        url: top.url,
        artist: top.artist,
        duration: top.duration,
        thumbnail: top.thumbnail,
        source: 'youtube',
        streamQuery: `${cleanSearch}`.trim(),
      }],
    };
  }
  throw Error('Koi matching song nahi mila — thoda aur specific name try karo!');
}

async function resolve(query) {
  const res = await resolveMany(query);
  return res.tracks[0];
}

function getTrackTargetInput(track) {
  if (!track) return null;
  if (track.streamQuery) return `ytsearch1:${track.streamQuery}`;
  if (track.url && isYtDlpSupportedSite(track.url)) return track.url;
  if (track.title) return `ytsearch1:${track.title} ${track.artist || ''}`.trim();
  return null;
}

async function warmTrackUrl(track) {
  if (!track || track.source === 'local' || track.source === 'radio' || track.source === 'stream') return null;
  if (track.source === 'jiosaavn') {
    if (track.streamUrl && track.encUrl && getCachedDirectUrl(`saavn_enc:${track.encUrl}`)) {
      return track.streamUrl;
    }
    const warmKey = `saavn:${track.encUrl || track.saavnId || track.title}`;
    if (inflightWarmTrack.has(warmKey)) return inflightWarmTrack.get(warmKey);
    const p = (async () => {
      let url = null;
      if (track.encUrl) url = await resolveSaavnStreamUrl(track.encUrl).catch(() => null);
      if (!url && track.saavnId) {
        const refreshed = await resolveJioSaavnById(track.saavnId).catch(() => null);
        url = refreshed?.streamUrl || null;
      }
      if (url) track.streamUrl = url;
      return url;
    })().finally(() => inflightWarmTrack.delete(warmKey));
    inflightWarmTrack.set(warmKey, p);
    return p;
  }

  if (track.source === 'audius') {
    if (track.streamUrl && getCachedDirectUrl(`aud:${track.streamUrl}`)) {
      return getCachedDirectUrl(`aud:${track.streamUrl}`);
    }
    const warmKey = `aud:${track.streamUrl || track.title}`;
    if (inflightWarmTrack.has(warmKey)) return inflightWarmTrack.get(warmKey);
    const p = (async () => {
      let url = track.streamUrl || null;
      if (!url && track.title) {
        const aud = await resolveAudiusPlayable(`${track.rawTitle || track.title} ${track.artist || ''}`).catch(() => null);
        url = aud?.streamUrl || null;
      }
      if (url && isSafePublicUrl(url)) {
        const headRes = await fetch(url, {
          method: 'HEAD',
          headers: { 'User-Agent': UA },
          signal: AbortSignal.timeout(2200),
          redirect: 'follow',
        }).catch(() => null);
        const finalUrl = headRes?.ok && isSafePublicUrl(headRes.url) ? headRes.url : url;
        setCachedDirectUrl(`aud:${url}`, finalUrl);
        track.streamUrl = finalUrl;
        return finalUrl;
      }
      return null;
    })().finally(() => inflightWarmTrack.delete(warmKey));
    inflightWarmTrack.set(warmKey, p);
    return p;
  }

  const targetInput = getTrackTargetInput(track);
  if (!targetInput) return null;
  if (isYtBotBlocked() && (ytUrl(targetInput) || /^ytsearch/i.test(targetInput))) {
    const q = String(track.streamQuery || `${track.rawTitle || track.title || ''} ${track.artist || ''}`).trim();
    if (!q) return null;
    const warmKey = `yt_alt:${q}`;
    if (inflightWarmTrack.has(warmKey)) return inflightWarmTrack.get(warmKey);
    const p = searchSoundCloudFullTracks(q, 2, 3200)
      .then(list => (list[0]?.url ? fetchDirectAudioUrl(list[0].url).catch(() => null) : null))
      .catch(() => null)
      .finally(() => inflightWarmTrack.delete(warmKey));
    inflightWarmTrack.set(warmKey, p);
    return p;
  }
  try {
    return await fetchDirectAudioUrl(targetInput);
  } catch {
    return null;
  }
}

function getCachedDirectUrl(key) {
  const hit = directStreamUrlCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > 25 * 60 * 1000) {
    directStreamUrlCache.delete(key);
    return null;
  }
  return hit.url;
}

function setCachedDirectUrl(key, url) {
  if (!key || !url || !isSafePublicUrl(url)) return;
  if (directStreamUrlCache.size >= 48) {
    const oldest = directStreamUrlCache.keys().next().value;
    if (oldest !== undefined) directStreamUrlCache.delete(oldest);
  }
  directStreamUrlCache.set(key, { url, at: Date.now() });
}

function fetchDirectAudioUrl(targetInput) {
  const cached = getCachedDirectUrl(targetInput);
  if (cached) return Promise.resolve(cached);
  if (inflightDirectUrl.has(targetInput)) return inflightDirectUrl.get(targetInput);
  const task = new Promise((resolve, reject) => {
    const p = spawn(
      resolveYtDlpPath(),
      [...ytDlpArgs(false), '-f', 'ba*/bestaudio/best', '-g', targetInput],
      { detached: process.platform !== 'win32', env: getYtDlpEnv(), stdio: ['ignore', 'pipe', 'pipe'] }
    );
    let out = '', err = '', settled = false;
    const done = (e, v) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      e ? reject(e) : resolve(v);
    };
    const timer = setTimeout(() => { stopChild(p); done(Error('URL resolve timeout')); }, 12000);
    p.stdout.on('data', d => { out += d; });
    p.stderr.on('data', d => { err += d; markYtBotBlocked(err); });
    p.on('error', e => done(e));
    p.on('close', code => {
      const urls = out.trim().split(/\r?\n/).map(s => s.trim()).filter(Boolean);
      if (code === 0 && urls.length === 1 && isSafePublicUrl(urls[0])) {
        setCachedDirectUrl(targetInput, urls[0]);
        done(null, urls[0]);
      } else {
        markYtBotBlocked(err);
        done(Error(clean(err) || `Could not resolve direct audio URL (code ${code})`));
      }
    });
  }).finally(() => inflightDirectUrl.delete(targetInput));
  inflightDirectUrl.set(targetInput, task);
  return task;
}

function open(track) {
  if (isBlockedMusicContent(track?.title, track?.artist, track?.streamQuery, track?.url)) {
    throw Error(BLOCKED_SONG_MSG);
  }
  const ffmpeg = resolveFfmpegPath();
  const seekSec = Math.max(0, Math.floor(Number(track?.seekSec) || 0));
  const isLiveStream = track.source === 'radio' || track.source === 'stream' || /^LIVE$/i.test(String(track?.duration || ''));
  let input = null;
  let download = null;
  let ff = null;
  let radioAbort = null;
  let radioReader = null;
  let fellBackToPipe = false;
  let fallbackAttempted = false;
  let totalPushedBytes = 0;
  const output = new PassThrough({ highWaterMark: 262144 });
  let stopped = false, error = '';

  const close = () => {
    if (stopped) return;
    stopped = true;
    try { radioAbort?.abort(); } catch {}
    try { radioReader?.destroy?.(); } catch {}
    stopChild(download);
    stopChild(ff);
    output.destroy();
  };
  const fail = e => {
    if (!stopped) output.destroy(Error(clean(e.message || e)));
  };

  const launchFfmpeg = (ffInput, { isHttpInput = false, hasPipeInput = false, cacheKey = null, onZeroByteFallback = null } = {}) => {
    if (stopped) return;
    const args = ['-hide_banner', '-loglevel', 'error'];
    if (isHttpInput) {
      args.push('-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_on_network_error', '1', '-reconnect_delay_max', '5', '-user_agent', UA);
      if (seekSec > 0) args.push('-ss', String(seekSec));
    }
    args.push('-i', ffInput);
    if (!isHttpInput && seekSec > 0 && !isLiveStream) {
      args.push('-ss', String(seekSec));
    }
    args.push('-vn', '-f', 's16le', '-ar', '48000', '-ac', '2', 'pipe:1');

    const child = spawn(ffmpeg, args, {
      detached: process.platform !== 'win32',
      stdio: [hasPipeInput ? 'pipe' : 'ignore', 'pipe', 'pipe'],
    });
    ff = child;
    let pushedBytes = 0;
    let fallbackTriggered = false;
    child.stdout.on('data', chunk => {
      if (stopped || ff !== child) return;
      pushedBytes += chunk.length;
      totalPushedBytes += chunk.length;
      if (!output.write(chunk)) {
        child.stdout.pause();
        output.once('drain', () => { try { child.stdout.resume(); } catch {} });
      }
    });
    child.stdout.on('end', () => {
      if (stopped || ff !== child || fallbackTriggered) return;
      if (pushedBytes === 0 && typeof onZeroByteFallback === 'function') return;
      output.end();
    });
    child.on('error', err => {
      if (stopped || ff !== child || fallbackTriggered) return;
      if (pushedBytes === 0 && typeof onZeroByteFallback === 'function') {
        fallbackTriggered = true;
        onZeroByteFallback();
        return;
      }
      fail('FFmpeg error (' + (err?.code || 'ERR') + '): ' + (err?.message || 'unavailable'));
    });
    child.stderr.on('data', b => { error = clean(error + b); });
    child.on('close', code => {
      if (stopped || ff !== child || fallbackTriggered) return;
      if (cacheKey) directStreamUrlCache.delete(cacheKey);
      if (pushedBytes === 0 && typeof onZeroByteFallback === 'function') {
        fallbackTriggered = true;
        onZeroByteFallback();
        return;
      }
      if (code) fail('Audio decode failed: ' + error);
    });
  };

  const pipeHttpViaNode = (httpUrl, { onZeroByteFallback = null, extraHeaders = {} } = {}) => {
    if (stopped) return;
    let nodePipeFailed = false;
    let headerTimeout = null;
    const triggerFallbackOnce = (errMsg = 'Stream unavailable') => {
      if (headerTimeout) { clearTimeout(headerTimeout); headerTimeout = null; }
      if (stopped || nodePipeFailed || totalPushedBytes >= 4096) return;
      nodePipeFailed = true;
      try { radioAbort?.abort(); } catch {}
      try { radioReader?.destroy?.(); } catch {}
      const oldFf = ff;
      ff = null;
      stopChild(oldFf);
      if (typeof onZeroByteFallback === 'function') onZeroByteFallback();
      else fail(errMsg);
    };
    if (!isSafePublicUrl(httpUrl)) {
      return triggerFallbackOnce('Unsafe stream URL.');
    }
    try { radioAbort?.abort(); } catch {}
    try { radioReader?.destroy?.(); } catch {}
    radioAbort = new AbortController();
    launchFfmpeg('pipe:0', { isHttpInput: false, hasPipeInput: true, onZeroByteFallback: () => triggerFallbackOnce() });
    ff.stdin.on('error', () => {});
    headerTimeout = setTimeout(() => {
      headerTimeout = null;
      triggerFallbackOnce('Stream connect timeout');
    }, 8000);
    fetch(httpUrl, {
      headers: { 'User-Agent': UA, ...extraHeaders },
      signal: radioAbort.signal,
      redirect: 'follow',
    })
      .then(res => {
        if (headerTimeout) { clearTimeout(headerTimeout); headerTimeout = null; }
        const ct = String(res.headers.get('content-type') || '').toLowerCase();
        if (!res.ok || !res.body || ct.includes('text/html')) {
          if (res.status === 403 && /saavncdn\.com/i.test(httpUrl)) markSaavnBlocked();
          throw Error(`Stream HTTP ${res.status}`);
        }
        if (stopped || nodePipeFailed || !ff) return;
        radioReader = Readable.fromWeb(res.body);
        radioReader.on('error', err => {
          if (totalPushedBytes < 4096) triggerFallbackOnce('Stream error: ' + err.message);
          else if (!stopped) fail('Stream error: ' + err.message);
        });
        radioReader.pipe(ff.stdin);
      })
      .catch(err => {
        if (headerTimeout) { clearTimeout(headerTimeout); headerTimeout = null; }
        if (stopped || err?.name === 'AbortError') return;
        if (totalPushedBytes < 4096) triggerFallbackOnce('Stream unreachable: ' + (err?.message || err));
        else fail('Stream unreachable: ' + (err?.message || err));
      });
  };

  const tryAlternativeSource = async (reasonErr) => {
    if (stopped || fallbackAttempted || totalPushedBytes >= 4096) {
      fail(reasonErr || error || 'Audio source failed.');
      return;
    }
    fallbackAttempted = true;
    markYtBotBlocked(reasonErr || error);
    stopChild(download);
    download = null;
    try { radioAbort?.abort(); } catch {}
    try { radioReader?.destroy?.(); } catch {}
    stopChild(ff);
    ff = null;

    const primaryArtist = String(track.artist || '').split(/[,&]/)[0].trim();
    const rawQuery = track.rawTitle
      ? `${track.rawTitle} ${primaryArtist}`.trim()
      : (track.streamQuery || `${track.title || ''} ${primaryArtist}`);
    const cleanQ = String(rawQuery || '')
      .replace(/\s*[—–|-]\s*/g, ' ')
      .replace(/\bofficial\s*(?:audio|video|music\s*video)\b/gi, '')
      .replace(/\s+/g, ' ')
      .trim();

    if (!cleanQ) {
      fail(reasonErr || error || 'No playable fallback query.');
      return;
    }

    let saavnCand = null;
    let scCands = [];
    let audCand = null;

    let gatherTimer;
    await Promise.race([
      Promise.allSettled([
        (track.source !== 'jiosaavn' && !isStudioRemixOrNiche(cleanQ) && !isSaavnBlocked())
          ? resolveJioSaavnPlayableForQuery(cleanQ).then(s => { if (s?.streamUrl) saavnCand = { kind: 'http', label: 'JIOSAAVN', title: s.title, url: s.streamUrl, headers: { Referer: 'https://www.jiosaavn.com/' } }; }).catch(() => {})
          : Promise.resolve(),
        searchSoundCloudFullTracks(cleanQ, 4, 3800).then(list => {
          scCands = list.filter(sc => !(track.url && sc.url === track.url)).slice(0, 3).map(sc => ({ kind: 'ytdlp', label: 'SOUNDCLOUD', title: sc.title, url: sc.url }));
        }).catch(() => {}),
        track.source === 'audius'
          ? Promise.resolve()
          : resolveAudiusPlayable(cleanQ).then(aud => { if (aud?.streamUrl) audCand = { kind: 'http', label: 'AUDIUS', title: aud.title, url: aud.streamUrl, headers: {} }; }).catch(() => {}),
      ]),
      new Promise(resolve => { gatherTimer = setTimeout(resolve, 4200); }),
    ]);
    clearTimeout(gatherTimer);

    const ytCand = (!isYtBotBlocked() && track.source !== 'youtube')
      ? { kind: 'ytdlp', label: 'YOUTUBE', title: cleanQ, url: `ytsearch1:${cleanQ}` }
      : null;
    const candidates = [saavnCand, ...scCands, audCand, ytCand].filter(Boolean);

    const runCandidateAt = (idx) => {
      if (stopped || totalPushedBytes >= 4096) return;
      const cand = candidates[idx];
      if (!cand) {
        fail(reasonErr || error || 'All fallback audio sources failed.');
        return;
      }
      console.log(`[MUSIC FAILOVER -> ${cand.label}]`, cand.title);
      if (cand.kind === 'http') {
        pipeHttpViaNode(cand.url, {
          extraHeaders: cand.headers || {},
          onZeroByteFallback: () => runCandidateAt(idx + 1),
        });
        return;
      }

      let failedThisSc = false;
      const advance = () => {
        if (stopped || failedThisSc || totalPushedBytes >= 4096) return;
        failedThisSc = true;
        stopChild(download);
        download = null;
        stopChild(ff);
        ff = null;
        runCandidateAt(idx + 1);
      };

      const rateCap = seekSec > 0 ? '1500K' : '512K';
      download = spawn(resolveYtDlpPath(), [...ytDlpArgs(false), '--limit-rate', rateCap, '--buffer-size', '16K', '-f', 'ba*/bestaudio/best', '-o', '-', cand.url], {
        detached: process.platform !== 'win32',
        env: getYtDlpEnv(),
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      launchFfmpeg('pipe:0', { isHttpInput: false, hasPipeInput: true, onZeroByteFallback: advance });
      download.stderr.on('data', b => { error = clean(error + b); });
      download.on('error', () => advance());
      download.on('close', code => { if (code && !stopped && totalPushedBytes < 4096) advance(); });
      download.stdout.pipe(ff.stdin);
      ff.stdin.on('error', () => {});
    };

    runCandidateAt(0);
  };

  if (track.source === 'local') {
    const root = fs.realpathSync(path.join(__dirname, 'music'));
    const file = fs.realpathSync(path.join(root, path.basename(track.file)));
    if (!file.startsWith(root + path.sep)) throw Error('Invalid local audio path.');
    input = file;
    launchFfmpeg(input, { isHttpInput: false, hasPipeInput: false });
  } else if (track.source === 'radio' || track.source === 'stream') {
    pipeHttpViaNode(track.url);
  } else if (track.source === 'audius') {
    if (!track.streamUrl) throw Error('Missing Audius stream URL');
    const audUrl = getCachedDirectUrl(`aud:${track.streamUrl}`) || track.streamUrl;
    pipeHttpViaNode(audUrl, { onZeroByteFallback: () => tryAlternativeSource('Audius stream returned zero bytes') });
  } else if (track.source === 'jiosaavn') {
    const openSaavn = async () => {
      const cachedUrl = track.encUrl ? getCachedDirectUrl(`saavn_enc:${track.encUrl}`) : null;
      const startCandidates = [];
      if (cachedUrl) startCandidates.push(cachedUrl);
      if (track.streamUrl && !startCandidates.includes(track.streamUrl)) startCandidates.push(track.streamUrl);
      if (track.encUrl && !isSaavnBlocked()) {
        const baseDec = decryptSaavnMediaUrl(track.encUrl);
        if (baseDec) {
          for (const suffix of ['_320.mp4', '_96.mp4']) {
            const c = baseDec.replace(/_(?:320|160|96)\.mp4$/i, suffix);
            if (isSafePublicUrl(c) && !startCandidates.includes(c)) startCandidates.push(c);
          }
        }
      }
      const trySaavnUrl = (idx) => {
        if (stopped || totalPushedBytes >= 4096) return;
        const candUrl = startCandidates[idx];
        if (!candUrl) {
          if (track.saavnId) {
            resolveJioSaavnById(track.saavnId)
              .then(refreshed => {
                if (stopped || totalPushedBytes >= 4096) return;
                if (refreshed?.streamUrl && !startCandidates.includes(refreshed.streamUrl)) {
                  pipeHttpViaNode(refreshed.streamUrl, {
                    extraHeaders: { Referer: 'https://www.jiosaavn.com/' },
                    onZeroByteFallback: () => tryAlternativeSource('JioSaavn stream returned zero bytes'),
                  });
                } else {
                  tryAlternativeSource('JioSaavn stream unavailable');
                }
              })
              .catch(() => tryAlternativeSource('JioSaavn stream unavailable'));
          } else {
            tryAlternativeSource('JioSaavn stream unavailable');
          }
          return;
        }
        pipeHttpViaNode(candUrl, {
          extraHeaders: { Referer: 'https://www.jiosaavn.com/' },
          onZeroByteFallback: () => {
            if (track.encUrl) directStreamUrlCache.delete(`saavn_enc:${track.encUrl}`);
            trySaavnUrl(idx + 1);
          },
        });
      };
      if (!startCandidates.length && !track.saavnId) throw Error('JioSaavn stream unavailable');
      trySaavnUrl(0);
    };
    openSaavn().catch(e => tryAlternativeSource(e.message));
  } else {
    const targetInput = getTrackTargetInput(track);
    if (!targetInput) throw Error('Unsupported music source.');

    const startPipeYtdlp = () => {
      if (stopped || fellBackToPipe) return;
      fellBackToPipe = true;

      if (isYtBotBlocked() && (ytUrl(targetInput) || /^ytsearch/i.test(targetInput))) {
        tryAlternativeSource('YouTube temporarily rate-limited; switching immediately');
        return;
      }

      const rateCap = seekSec > 0 ? '1500K' : '512K';
      download = spawn(resolveYtDlpPath(), [...ytDlpArgs(false), '--limit-rate', rateCap, '--buffer-size', '16K', '-f', 'ba*/bestaudio/best', '-o', '-', targetInput], {
        detached: process.platform !== 'win32',
        env: getYtDlpEnv(),
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let failedInZeroBytes = false;
      launchFfmpeg('pipe:0', {
        isHttpInput: false,
        hasPipeInput: true,
        onZeroByteFallback: () => {
          if (!failedInZeroBytes) {
            failedInZeroBytes = true;
            tryAlternativeSource(error || 'Zero audio bytes from primary extractor');
          }
        },
      });
      download.stderr.on('data', b => {
        error = clean(error + b);
        markYtBotBlocked(error);
        if (!failedInZeroBytes && totalPushedBytes < 4096 && isYtBotBlocked()) {
          failedInZeroBytes = true;
          tryAlternativeSource(error || 'YouTube bot check triggered instant failover');
        }
      });
      download.on('error', err => {
        if (!failedInZeroBytes && totalPushedBytes < 4096) {
          failedInZeroBytes = true;
          tryAlternativeSource('Extractor spawn error: ' + err.message);
        } else {
          fail('Music extractor error (' + (err?.code || 'ERR') + '): ' + (err?.message || 'unavailable'));
        }
      });
      download.on('close', code => {
        if (code && !stopped) {
          if (!failedInZeroBytes && totalPushedBytes < 4096) {
            failedInZeroBytes = true;
            tryAlternativeSource(error || `Extractor exited with code ${code}`);
          } else {
            fail('Music source failed: ' + error);
          }
        }
      });
      download.stdout.pipe(ff.stdin);
      ff.stdin.on('error', () => {});
    };

    const cachedUrl = getCachedDirectUrl(targetInput);
    const skipYtSeekDirect = isYtBotBlocked() && (ytUrl(targetInput) || /^ytsearch/i.test(targetInput));
    if (cachedUrl) {
      launchFfmpeg(cachedUrl, { isHttpInput: true, hasPipeInput: false, cacheKey: targetInput, onZeroByteFallback: startPipeYtdlp });
    } else if (seekSec > 0 && !skipYtSeekDirect) {
      fetchDirectAudioUrl(targetInput)
        .then(directUrl => {
          if (!stopped) {
            launchFfmpeg(directUrl, { isHttpInput: true, hasPipeInput: false, cacheKey: targetInput, onZeroByteFallback: startPipeYtdlp });
          }
        })
        .catch(() => {
          if (!stopped) startPipeYtdlp();
        });
    } else {
      startPipeYtdlp();
    }
  }

  output.on('close', close);
  return { stream: output, close };
}

module.exports = { search, fastSuggest, resolve, resolveMany, open, warmTrackUrl, RADIO, ytUrl, detectPlatformLabel, isBlockedMusicContent, BLOCKED_SONG_MSG };
