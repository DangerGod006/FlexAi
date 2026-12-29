'use strict';
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { PassThrough, Readable } = require('stream');
const { resolveYtDlpPath, resolveFfmpegPath, getYtDlpEnv } = require('./mediaBootstrap');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const cache = new Map();
const inflight = new Map();
const directStreamUrlCache = new Map();
const MAX_PLAYLIST_TRACKS = 75;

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
  return [
    '--ignore-config',
    '--no-warnings',
    '--no-progress',
    '--socket-timeout', '12',
    '--retries', '3',
    '--fragment-retries', '3',
    '--js-runtimes', 'node:' + process.execPath,
    allowPlaylist ? '--yes-playlist' : '--no-playlist',
    ...(allowPlaylist ? ['--playlist-end', String(playlistLimit)] : []),
  ];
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

function extractYtDlpJson(input, { allowPlaylist = false, playlistLimit = MAX_PLAYLIST_TRACKS } = {}) {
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
    }, 28000);
    p.stdout.on('data', b => {
      out += b;
      if (out.length > 12000000) {
        stopChild(p);
        finish(Error('Playlist response too large.'));
      }
    });
    p.stderr.on('data', b => { err = clean(err + b); });
    p.on('error', () => finish(Error('Music extractor is unavailable.')));
    p.on('close', code => {
      if (code !== 0) return finish(Error('Music source could not be reached. ' + err));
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

async function search(query) {
  query = String(query || '').trim().slice(0, 300);
  if (!query) return { videos: [] };
  if (isBlockedMusicContent(query)) throw Error(BLOCKED_SONG_MSG);
  if (/^https?:/i.test(query)) {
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
    let data = await extractYtDlpJson(searchPrefix + searchTerm).catch(() => null);
    if ((!data || !data.entries?.length) && searchPrefix === 'ytsearch5:') {
      data = await extractYtDlpJson('scsearch5:' + searchTerm).catch(() => null);
    }
    const entries = (data?.entries || [data]).filter(x => x && (x.id || x.url || x.webpage_url));
    const rawVideos = entries.map(x => ({
      title: x.title || 'Music track',
      url: x.webpage_url || x.url || (x.id ? `https://www.youtube.com/watch?v=${x.id}` : ''),
      author: { name: x.uploader || x.channel || 'Music' },
      timestamp: stamp(x.duration),
      duration: x.duration || 0,
      thumbnail: x.thumbnail || x.thumbnails?.at(-1)?.url || null,
    })).filter(v => v.url);
    const cleanVideos = rawVideos.filter(v => !isBlockedMusicContent(v.title, v.author?.name, v.url));
    if (rawVideos.length && !cleanVideos.length) throw Error(BLOCKED_SONG_MSG);
    const videos = cleanVideos;

    const value = { videos };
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
      const data = await extractYtDlpJson(query, { allowPlaylist: wantPlaylist, playlistLimit: MAX_PLAYLIST_TRACKS });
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

  // 4. Plain text search (YouTube default with SoundCloud fallback)
  const result = await search(query);
  const top = result.videos[0];
  if (!top) throw Error('Koi matching song nahi mila — thoda aur specific name try karo!');
  const plat = detectPlatformLabel(top.url).toLowerCase().replace(/\s+/g, '');
  return {
    platform: detectPlatformLabel(top.url),
    playlistTitle: null,
    tracks: [{
      title: top.title,
      url: top.url,
      artist: top.author.name,
      duration: top.timestamp,
      thumbnail: top.thumbnail,
      source: plat,
    }],
  };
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
  const targetInput = getTrackTargetInput(track);
  if (!targetInput) return null;
  try {
    return await fetchDirectAudioUrl(targetInput);
  } catch {
    return null;
  }
}

function getCachedDirectUrl(key) {
  const hit = directStreamUrlCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > 20 * 60 * 1000) {
    directStreamUrlCache.delete(key);
    return null;
  }
  return hit.url;
}

function setCachedDirectUrl(key, url) {
  if (!key || !url || !isSafePublicUrl(url)) return;
  if (directStreamUrlCache.size >= 24) {
    const oldest = directStreamUrlCache.keys().next().value;
    if (oldest !== undefined) directStreamUrlCache.delete(oldest);
  }
  directStreamUrlCache.set(key, { url, at: Date.now() });
}

function fetchDirectAudioUrl(targetInput) {
  const cached = getCachedDirectUrl(targetInput);
  if (cached) return Promise.resolve(cached);
  return new Promise((resolve, reject) => {
    const p = spawn(
      resolveYtDlpPath(),
      [...ytDlpArgs(false), '-f', 'bestaudio', '-g', targetInput],
      { detached: process.platform !== 'win32', env: getYtDlpEnv(), stdio: ['ignore', 'pipe', 'pipe'] }
    );
    let out = '', err = '', settled = false;
    const done = (e, v) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      e ? reject(e) : resolve(v);
    };
    const timer = setTimeout(() => { stopChild(p); done(Error('URL resolve timeout')); }, 15000);
    p.stdout.on('data', d => { out += d; });
    p.stderr.on('data', d => { err += d; });
    p.on('error', e => done(e));
    p.on('close', code => {
      const urls = out.trim().split(/\r?\n/).map(s => s.trim()).filter(Boolean);
      if (code === 0 && urls.length === 1 && isSafePublicUrl(urls[0])) {
        setCachedDirectUrl(targetInput, urls[0]);
        done(null, urls[0]);
      } else {
        done(Error(clean(err) || `Could not resolve direct audio URL (code ${code})`));
      }
    });
  });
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

  if (track.source === 'local') {
    const root = fs.realpathSync(path.join(__dirname, 'music'));
    const file = fs.realpathSync(path.join(root, path.basename(track.file)));
    if (!file.startsWith(root + path.sep)) throw Error('Invalid local audio path.');
    input = file;
    launchFfmpeg(input, { isHttpInput: false, hasPipeInput: false });
  } else if (track.source === 'radio' || track.source === 'stream') {
    if (!isSafePublicUrl(track.url)) throw Error('Unsafe stream URL.');
    input = 'pipe:0';
    radioAbort = new AbortController();
    launchFfmpeg(input, { isHttpInput: false, hasPipeInput: true });
    ff.stdin.on('error', () => {});
    fetch(track.url, { headers: { 'User-Agent': UA }, signal: radioAbort.signal, redirect: 'follow' })
      .then(res => {
        if (!res.ok || !res.body) throw Error(`Stream HTTP ${res.status}`);
        radioReader = Readable.fromWeb(res.body);
        radioReader.on('error', err => { if (!stopped) fail('Radio stream error: ' + err.message); });
        radioReader.pipe(ff.stdin);
      })
      .catch(err => {
        if (!stopped && err?.name !== 'AbortError') fail('Radio unreachable: ' + (err?.message || err));
      });
  } else {
    const targetInput = getTrackTargetInput(track);
    if (!targetInput) throw Error('Unsupported music source.');

    const startPipeYtdlp = () => {
      if (stopped || fellBackToPipe) return;
      fellBackToPipe = true;
      const rateCap = seekSec > 0 ? '1500K' : '512K';
      download = spawn(resolveYtDlpPath(), [...ytDlpArgs(false), '--limit-rate', rateCap, '--buffer-size', '16K', '-f', 'bestaudio', '-o', '-', targetInput], {
        detached: process.platform !== 'win32',
        env: getYtDlpEnv(),
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      launchFfmpeg('pipe:0', { isHttpInput: false, hasPipeInput: true });
      download.stderr.on('data', b => { error = clean(error + b); });
      download.on('error', err => fail('Music extractor error (' + (err?.code || 'ERR') + '): ' + (err?.message || 'unavailable')));
      download.on('close', code => { if (code && !stopped) fail('Music source failed: ' + error); });
      download.stdout.pipe(ff.stdin);
      ff.stdin.on('error', () => {});
    };

    const cachedUrl = getCachedDirectUrl(targetInput);
    if (cachedUrl) {
      launchFfmpeg(cachedUrl, { isHttpInput: true, hasPipeInput: false, cacheKey: targetInput, onZeroByteFallback: startPipeYtdlp });
    } else if (seekSec > 0) {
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

module.exports = { search, resolve, resolveMany, open, warmTrackUrl, RADIO, ytUrl, detectPlatformLabel, isBlockedMusicContent, BLOCKED_SONG_MSG };
