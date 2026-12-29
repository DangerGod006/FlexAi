'use strict';
const { EmbedBuilder } = require('discord.js');

const UA = 'FlexAIBot/2.0 (https://flexstudio.club; VaultOp Glacier)';
const EVENT_SERVER_IP = 'as.vaultmc.in';
const cache = new Map();

function getCached(key, ttlMs) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.val;
  return null;
}

function setCached(key, val) {
  cache.set(key, { at: Date.now(), val });
  if (cache.size > 150) cache.delete(cache.keys().next().value);
  return val;
}

async function fetchJsonSafe(url, headers = {}, timeoutMs = 4500) {
  let t;
  try {
    const c = new AbortController();
    t = setTimeout(() => c.abort(), timeoutMs);
    const res = await fetch(url, { headers: { 'User-Agent': UA, ...headers }, signal: c.signal });
    clearTimeout(t);
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

async function fetchTextSafe(url, headers = {}, timeoutMs = 4500) {
  let t;
  try {
    const c = new AbortController();
    t = setTimeout(() => c.abort(), timeoutMs);
    const res = await fetch(url, { headers: { 'User-Agent': UA, ...headers }, signal: c.signal });
    clearTimeout(t);
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

async function fetchMcServerStatus(address) {
  const cleanHost = String(address || '').trim().toLowerCase().replace(/^https?:\/\//, '').split('/')[0];
  if (!cleanHost || !/^[a-z0-9.-]+(?::\d{1,5})?$/.test(cleanHost)) return null;
  const cached = getCached('mc:' + cleanHost, 20 * 1000);
  if (cached) return cached;

  let data = null;
  const primary = await fetchJsonSafe(`https://api.mcstatus.io/v2/status/java/${encodeURIComponent(cleanHost)}`, {}, 5000);
  if (primary && (primary.online || primary.host)) {
    const rawVer = primary.version?.name_clean || primary.version?.name_raw || 'Unknown';
    const playerNames = Array.isArray(primary.players?.list)
      ? primary.players.list.map(p => p?.name_clean || p?.name_raw || p?.name || '').filter(Boolean).slice(0, 18)
      : [];
    let inferredSw = primary.software || '';
    if (!inferredSw) {
      const mSw = String(rawVer).match(/\b(Velocity|Paper|Purpur|Leaf|Spigot|BungeeCord|Waterfall|Forge|Fabric)\b/i);
      inferredSw = mSw ? mSw[1] : 'Java Edition';
    }
    data = {
      online: !!primary.online,
      hostname: primary.host || cleanHost,
      port: primary.srv_record?.port || primary.port || 25565,
      version: rawVer,
      players: {
        online: primary.players?.online ?? 0,
        max: primary.players?.max ?? 0,
        list: playerNames,
      },
      motd: { clean: String(primary.motd?.clean || '').split('\n').map(l => l.trim()).filter(Boolean) },
      software: inferredSw,
    };
  }
  if (!data || !data.online) {
    const fallback = await fetchJsonSafe(`https://api.mcsrvstat.us/3/${encodeURIComponent(cleanHost)}`, {}, 4500);
    if (fallback && (fallback.online || !data)) {
      const fList = Array.isArray(fallback.players?.list)
        ? fallback.players.list.map(p => p?.name || p || '').filter(Boolean).slice(0, 18)
        : [];
      data = {
        online: !!fallback.online,
        hostname: fallback.hostname || cleanHost,
        port: fallback.port || 25565,
        version: fallback.version || 'Unknown',
        players: {
          online: fallback.players?.online ?? 0,
          max: fallback.players?.max ?? 0,
          list: fList,
        },
        motd: fallback.motd || { clean: [] },
        software: fallback.software || (fallback.protocol?.name ? `${fallback.protocol.name}` : 'Java Edition'),
      };
    }
  }
  return data ? setCached('mc:' + cleanHost, data) : null;
}

function buildMcServerEmbed(host, data) {
  const cleanHost = String(host || data?.hostname || EVENT_SERVER_IP).trim();
  const isEventServer = cleanHost.toLowerCase() === EVENT_SERVER_IP;
  const online = !!data?.online;
  const motd = Array.isArray(data?.motd?.clean)
    ? data.motd.clean.join('\n').trim()
    : String(data?.motd?.clean || 'No MOTD').trim();
  const players = `${data?.players?.online ?? 0} / ${data?.players?.max ?? 0}`;
  const version = data?.version || 'Unknown';
  const software = data?.software || 'Java Edition';

  const fields = [
    { name: '🌐 Server IP (Copy)', value: `\`\`\`${cleanHost}\`\`\``, inline: false },
    { name: '👥 Players Online', value: `\`${players}\``, inline: true },
    { name: '🧩 Version', value: `\`${String(version).slice(0, 48)}\``, inline: true },
    { name: '⚙️ Proxy / Port', value: `\`${software} • :${data?.port || 25565}\``, inline: true },
  ];
  if (Array.isArray(data?.players?.list) && data.players.list.length > 0) {
    fields.push({ name: `🎮 Online Players (${data.players.list.length})`, value: data.players.list.join(', ').slice(0, 900), inline: false });
  }
  fields.push({ name: '📝 MOTD', value: `\`\`\`\n${(motd || 'Offline').slice(0, 350)}\n\`\`\``, inline: false });

  return new EmbedBuilder()
    .setColor(online ? '#2ECC71' : '#E74C3C')
    .setTitle(online
      ? `🟢 ${cleanHost} — ONLINE${isEventServer ? ' (Event Server)' : ''}`
      : `🔴 ${cleanHost} — OFFLINE / UNREACHABLE`)
    .setThumbnail(`https://api.mcsrvstat.us/icon/${encodeURIComponent(cleanHost)}`)
    .addFields(fields)
    .setFooter({ text: isEventServer ? 'VaultOp Event Server • Live Minecraft Query' : 'Flex AI Tech • Live Minecraft Query' })
    .setTimestamp();
}

async function fetchMojangProfile(ign) {
  const cleanIgn = String(ign || '').trim().replace(/[^a-zA-Z0-9_]/g, '');
  if (!cleanIgn || cleanIgn.length < 2 || cleanIgn.length > 16) return null;
  const cached = getCached('mojang:' + cleanIgn.toLowerCase(), 15 * 60 * 1000);
  if (cached) return cached;

  const p = await fetchJsonSafe(`https://api.mojang.com/users/profiles/minecraft/${encodeURIComponent(cleanIgn)}`, {}, 4000);
  if (p?.id) {
    return setCached('mojang:' + cleanIgn.toLowerCase(), { name: p.name, uuid: p.id });
  }
  const alt = await fetchJsonSafe(`https://playerdb.co/api/player/minecraft/${encodeURIComponent(cleanIgn)}`, {}, 4000);
  if (alt?.data?.player?.id) {
    return setCached('mojang:' + cleanIgn.toLowerCase(), { name: alt.data.player.username, uuid: alt.data.player.raw_id || alt.data.player.id });
  }
  return null;
}

async function fetchModrinthSearch(query) {
  const q = String(query || '').trim().slice(0, 80);
  if (!q) return [];
  const data = await fetchJsonSafe(`https://api.modrinth.com/v2/search?query=${encodeURIComponent(q)}&limit=4`, {}, 4000);
  return (data?.hits || []).map(h => ({
    title: h.title,
    type: h.project_type,
    author: h.author,
    downloads: h.downloads,
    versions: (h.versions || []).slice(-3).join(', '),
    desc: String(h.description || '').slice(0, 110),
    url: `https://modrinth.com/${h.project_type}/${h.slug}`,
  }));
}

async function fetchGitHubSearch(query) {
  const q = String(query || '').trim().slice(0, 80);
  if (!q) return [];
  const data = await fetchJsonSafe(`https://api.github.com/search/repositories?q=${encodeURIComponent(q)}&sort=stars&per_page=3`, {
    Accept: 'application/vnd.github+json',
  }, 4000);
  return (data?.items || []).map(r => ({
    name: r.full_name,
    stars: r.stargazers_count,
    lang: r.language || 'Code',
    desc: String(r.description || '').slice(0, 110),
    url: r.html_url,
  }));
}

async function fetchWeather(city) {
  const q = String(city || '').trim().slice(0, 50);
  if (!q) return null;
  const data = await fetchJsonSafe(`https://wttr.in/${encodeURIComponent(q)}?format=j1`, { 'User-Agent': 'curl/8.0' }, 4500);
  const cur = data?.current_condition?.[0];
  if (!cur) return null;
  const area = data?.nearest_area?.[0];
  const loc = [area?.areaName?.[0]?.value, area?.country?.[0]?.value].filter(Boolean).join(', ') || q;
  return {
    location: loc,
    tempC: cur.temp_C,
    feelsLikeC: cur.FeelsLikeC,
    humidity: cur.humidity,
    windKmph: cur.windspeedKmph,
    desc: cur.weatherDesc?.[0]?.value || '',
  };
}

async function fetchGoogleNews(query) {
  const q = String(query || '').trim().slice(0, 100);
  if (!q) return [];
  const xml = await fetchTextSafe(`https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=en-US&gl=US&ceid=US:en`, {}, 4500);
  if (!xml) return [];
  const items = [...xml.matchAll(/<item>[\s\S]*?<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>[\s\S]*?<pubDate>([^<]*)<\/pubDate>[\s\S]*?<\/item>/gi)]
    .slice(0, 4)
    .map(m => ({
      title: m[1].replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').trim(),
      date: m[2].slice(0, 16),
    }));
  return items;
}

async function fetchDuckDuckGoInstant(query) {
  const q = String(query || '').trim().slice(0, 100);
  if (!q) return null;
  const data = await fetchJsonSafe(`https://api.duckduckgo.com/?q=${encodeURIComponent(q)}&format=json&no_html=1&skip_disambig=1`, {}, 3500);
  if (!data) return null;
  const abs = data.AbstractText || data.Answer || data.Definition || '';
  const rel = (data.RelatedTopics || []).slice(0, 3).map(r => r.Text).filter(Boolean).join(' | ');
  const combined = [abs, rel].filter(Boolean).join(' ').trim();
  return combined ? combined.slice(0, 650) : null;
}

async function fetchCurrencySummary(text) {
  const m = String(text || '').match(/\b(\d+(?:\.\d+)?)\s*(usd|inr|eur|gbp|aed|pkr|bdt|cad|aud)\s*(?:to|in|into|me|mein|=)\s*(usd|inr|eur|gbp|aed|pkr|bdt|cad|aud)\b/i);
  if (m) {
    const amt = parseFloat(m[1]);
    const from = m[2].toUpperCase();
    const to = m[3].toUpperCase();
    const fx = await fetchJsonSafe(`https://open.er-api.com/v6/latest/${from}`, {}, 3500);
    const rate = fx?.rates?.[to];
    if (rate) {
      return `${amt} ${from} = ${(amt * rate).toFixed(2)} ${to} (Live rate: 1 ${from} = ${rate.toFixed(4)} ${to})`;
    }
  }
  if (/\b(?:btc|bitcoin|eth|ethereum|sol|solana|doge)\b/i.test(text) && /\b(?:price|rate|kitna|usd|inr|value)\b/i.test(text)) {
    const cg = await fetchJsonSafe('https://api.coingecko.com/api/v3/simple/price?ids=bitcoin,ethereum,solana&vs_currencies=usd,inr', {}, 3500);
    if (cg?.bitcoin) {
      return `Live Crypto: BTC $${cg.bitcoin.usd} (₹${cg.bitcoin.inr}) | ETH $${cg.ethereum?.usd} | SOL $${cg.solana?.usd}`;
    }
  }
  return null;
}

function formatGuildSnapshot(guild) {
  if (!guild) return '';
  const total = guild.memberCount || guild.members.cache.size;
  const textCh = guild.channels.cache.filter(c => c.type === 0 || c.type === 5).size;
  const vcActive = guild.channels.cache.filter(c => c.isVoiceBased() && c.members?.size > 0).map(c => `${c.name}(${c.members.size})`);
  const boosts = guild.premiumSubscriptionCount || 0;
  return `[LIVE DISCORD SERVER SNAPSHOT]: Name="${guild.name}", Members=${total}, TextChannels=${textCh}, Boosts=${boosts} (Tier ${guild.premiumTier}), ActiveVCs=${vcActive.length ? vcActive.join(', ') : 'None empty right now'}`;
}

function safeEvalArithmetic(expr) {
  const pctM = String(expr || '').match(/(-?\d+(?:\.\d+)?)\s*%\s*(?:of|ka|ki)\s*(-?\d+(?:\.\d+)?)/i);
  if (pctM) {
    const p = parseFloat(pctM[1]), base = parseFloat(pctM[2]);
    return Number(((p / 100) * base).toFixed(4));
  }
  const cleaned = String(expr || '').replace(/×/g, '*').replace(/÷/g, '/').replace(/\^/g, '**').replace(/,/g, '').trim();
  if (!/^[\d+\-*/().%\s]+$/.test(cleaned) || cleaned.length > 80) return null;
  if (!/[+\-*/%]/.test(cleaned)) return null;
  try {
    const val = Function('"use strict"; return (' + cleaned + ')')();
    return Number.isFinite(val) ? Number(val.toFixed(6)) : null;
  } catch {
    return null;
  }
}

function computeDeterministicHelpers(q) {
  const notes = [];
  const lower = String(q || '').toLowerCase();

  // Arithmetic / percentage
  if (/^[\s\d+\-*/().%^×÷,=?whatiscalculatesolve]+$/i.test(lower) || /\b(?:calc|calculate|kitna\s*hoga|percentage)\b/i.test(lower) || /\d+\s*%\s*(?:of|ka|ki)\s*\d+/i.test(lower)) {
    const expr = q.replace(/^(?:calc|calculate|solve|what\s+is|kitna\s+hoga)\s+/i, '').replace(/[=?]+$/g, '').trim();
    const res = safeEvalArithmetic(expr);
    if (res !== null) notes.push(`[EXACT MATH RESULT]: ${expr} = ${res}`);
  }

  // Timezone / Discord timestamp helper
  if (/\b(?:timestamp|est|utc|pst|gmt)\b/i.test(lower) && /\b(?:\d{1,2}(?::\d{2})?\s*(?:am|pm)|ist|utc|est|pst|in\s+ist|to\s+ist)\b/i.test(lower)) {
    const tm = q.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*(ist|utc|gmt|est|pst)?\b/i);
    if (tm) {
      let hr = parseInt(tm[1], 10);
      const min = parseInt(tm[2] || '0', 10);
      const ampm = (tm[3] || '').toLowerCase();
      const tz = (tm[4] || 'IST').toUpperCase();
      if (ampm === 'pm' && hr < 12) hr += 12;
      if (ampm === 'am' && hr === 12) hr = 0;
      const offsetMin = { UTC: 0, GMT: 0, IST: 330, EST: -300, PST: -480 }[tz] ?? 330;
      const now = new Date();
      const utcMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), hr, min) - offsetMin * 60000;
      const unix = Math.floor(utcMs / 1000);
      const istStr = new Date(utcMs).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit', hour12: true });
      notes.push(`[EXACT TIME & DISCORD TIMESTAMP]: Input=${hr}:${String(min).padStart(2, '0')} ${tz} -> IST=${istStr} | Discord copy tag: \`<t:${unix}:F>\` (<t:${unix}:R>)`);
    }
  }
  return notes;
}

async function fetchYouTubeSearchLinks(query) {
  const clean = String(query || '').trim().slice(0, 80);
  if (!clean) return [];
  const html = await fetchTextSafe(`https://www.youtube.com/results?search_query=${encodeURIComponent(clean)}`, {}, 3500);
  if (!html) return [];
  const results = [];
  const seen = new Set();
  for (const m of html.matchAll(/"videoRenderer":\{"videoId":"([A-Za-z0-9_-]{11})"[\s\S]{0,400}?"title":\{"runs":\[\{"text":"([^"]+)"/g)) {
    const id = m[1];
    if (seen.has(id)) continue;
    seen.add(id);
    results.push({ title: m[2].replace(/\\u0026/g, '&'), url: `https://www.youtube.com/watch?v=${id}` });
    if (results.length >= 4) break;
  }
  return results;
}

async function buildTechKnowledgeContext(query, guild, hasMemberMatch) {
  const q = String(query || '').trim();
  const lower = q.toLowerCase();
  if (!q) return { contextText: '', mcCard: null };

  const tasks = [];
  const sections = [];
  let mcCard = null;

  sections.push(...computeDeterministicHelpers(q));

  // Always inject compact live server snapshot for server/stat/vc/member questions
  if (/\b(?:server\s*stat|kitne\s*members|how\s*many\s*members|boosts?|vc\s*mein\s*kon|voice\s*active|channel\s*list)\b/i.test(lower)) {
    sections.push(formatGuildSnapshot(guild));
  }

  // 1. Minecraft Server IP & VaultOP Event Server (`as.vaultmc.in`) query
  const explicitMc = q.match(/\b(?:mc|minecraft|server)\s*(?:status|check|ping|info)?\s*[:=]?\s*([a-z0-9-]+(?:\.[a-z0-9-]+)+(?::\d{1,5})?)/i)
    || q.match(/([a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:net|org|com|gg|xyz|club|in|play|fun|mc)(?::\d{1,5})?)/i);
  const asksEventMcServer = !/\bdiscord\s*server\b/i.test(lower) && (
    /\bas\.vaultmc\.in\b|\bvaultmc\b|\bevent\s*(?:server|mc|ip)\b|\b(?:mc|minecraft)\s*(?:server\s*)?(?:ip|status|online|players?|kitne|kitte|ketne|kettey)\b|\bserver\s*(?:ip|on\s*hai|off\s*hai|online\s*hai|offline\s*hai|down\s*hai|status)\b|\b(?:players?|bande|log)\s*(?:kitne|kitte|ketne|kettey|how\s*many)\b.{0,18}\b(?:online|server|game|khel)\b|\b(?:server|event|mc)\b.{0,22}\b(?:kitne|kitte|ketne|kettey|how\s*many)\b.{0,18}\b(?:players?|bande|log|online)\b|\bserver\s*(?:ketne|kettey|kitne)\s*hai\b/i.test(lower)
  );
  const rawMcTarget = explicitMc?.[1] && !/flexstudio\.club|youtube\.com|instagram\.com|discord\.gg|google\.com/i.test(explicitMc[1])
    ? explicitMc[1]
    : (asksEventMcServer ? EVENT_SERVER_IP : null);
  if (rawMcTarget) {
    tasks.push((async () => {
      const st = await fetchMcServerStatus(rawMcTarget);
      if (st) {
        mcCard = buildMcServerEmbed(rawMcTarget, st);
        const plist = st.players?.list?.length ? `, PlayerList=[${st.players.list.join(', ')}]` : '';
        const motdStr = Array.isArray(st.motd?.clean) ? st.motd.clean.join(' | ') : (st.motd?.clean || '');
        const tag = rawMcTarget.toLowerCase() === EVENT_SERVER_IP ? 'LIVE VAULTOP EVENT MINECRAFT SERVER' : 'LIVE MINECRAFT SERVER QUERY';
        sections.push(`[${tag} (${rawMcTarget})]: IP=${rawMcTarget}, Online=${st.online}, Players=${st.players?.online || 0}/${st.players?.max || 0}${plist}, Version=${st.version || 'N/A'}, Software=${st.software || 'Java'}, Port=${st.port || 25565}, MOTD="${motdStr}"`);
      } else {
        sections.push(`[VAULTOP EVENT SERVER IP]: ${EVENT_SERVER_IP} (Live status API momentarily unreachable)`);
      }
    })());
  }

  // 2. Modrinth plugin/mod/shader lookup
  if (/\b(?:plugin|plugins|mod|mods|modpack|shader|datapack|paper|purpur|spigot|fabric|folia|anticheat|voice\s*chat)\b/i.test(lower) && /\b(?:best|suggest|recommend|find|search|kaunsa|konsa|latest|link|download|plugin|mod)\b/i.test(lower)) {
    const cleanQ = q.replace(/<@!?\d+>/g, '').replace(/\b(?:plugin|mod|search|find|suggest|best|konsa|kaunsa|hai|batao|do|de)\b/gi, '').trim() || 'minecraft server utility';
    tasks.push((async () => {
      const hits = await fetchModrinthSearch(cleanQ);
      if (hits.length) {
        sections.push(`[LIVE MODRINTH SEARCH]:\n${hits.map(h => `- ${h.title} (${h.type}, ${h.downloads} downloads, MC ${h.versions}): ${h.desc} | ${h.url}`).join('\n')}`);
      }
    })());
  }

  // 3. GitHub repo lookup
  if (/\b(?:github|repo|repository|open\s*source)\b/i.test(lower)) {
    const cleanQ = q.replace(/<@!?\d+>/g, '').replace(/\b(?:github|repo|repository|search|find|batao|dikhao)\b/gi, '').trim();
    if (cleanQ) {
      tasks.push((async () => {
        const repos = await fetchGitHubSearch(cleanQ);
        if (repos.length) {
          sections.push(`[LIVE GITHUB REPOS]:\n${repos.map(r => `- ${r.name} (⭐${r.stars}, ${r.lang}): ${r.desc} | ${r.url}`).join('\n')}`);
        }
      })());
    }
  }

  // 4. Weather lookup
  const wMatch = q.match(/\b(?:weather|mausam|temp|temperature)\s*(?:in|of|at|ka|ki|mein)?\s+([a-zA-Z\s]{2,30})/i);
  if (wMatch) {
    tasks.push((async () => {
      const w = await fetchWeather(wMatch[1]);
      if (w) {
        sections.push(`[LIVE WEATHER (${w.location})]: ${w.tempC}°C (Feels like ${w.feelsLikeC}°C), ${w.desc}, Humidity ${w.humidity}%, Wind ${w.windKmph} km/h`);
      }
    })());
  }

  // 5. Currency / Crypto live rate
  if (/\b(?:usd|inr|eur|gbp|btc|bitcoin|ethereum|solana|crypto|price|rate|convert)\b/i.test(lower)) {
    tasks.push((async () => {
      const fx = await fetchCurrencySummary(q);
      if (fx) sections.push(`[LIVE FINANCE / FX]: ${fx}`);
    })());
  }

  // 6. Fast YouTube Search when asking for a specific YouTube video/tutorial link
  if (/\b(?:youtube|yt)\b/i.test(lower) && /\b(?:link|video|search|find|dhundho|bhejo|song)\b/i.test(lower) && !/vault/i.test(lower)) {
    const cleanYt = q.replace(/<@!?\d+>/g, '').replace(/\b(?:youtube|yt|link|video|search|find|dhundho|bhejo|do)\b/gi, '').trim();
    if (cleanYt.length >= 2) {
      tasks.push((async () => {
        const yt = await fetchYouTubeSearchLinks(cleanYt);
        if (yt.length) sections.push(`[YOUTUBE VIDEO LINKS]:\n${yt.map(v => `- ${v.title} (${v.url})`).join('\n')}`);
      })());
    }
  }

  // 7. General live Web / News search when asking about real-world latest info / tech / facts
  const isVaultLocal = /vault|danger|draven|zyren|endyman|aria|suji|staff|role|qr|upi|pay/.test(lower);
  if (!hasMemberMatch && !isVaultLocal && /\b(?:latest|news|2025|2026|release|update|who won|score|champion|version|what is|who is|search|kya hai|kaun hai|kab)\b/i.test(lower)) {
    const cleanQ = q.replace(/<@!?\d+>/g, '').replace(/^(?:search|google|find|tell me)\s+/i, '').trim();
    if (cleanQ.length >= 3) {
      tasks.push((async () => {
        const [ddg, news] = await Promise.all([
          fetchDuckDuckGoInstant(cleanQ),
          /\b(?:latest|news|2025|2026|release|update|won|match|score|ipl|minecraft\s*live)\b/i.test(lower) ? fetchGoogleNews(cleanQ) : Promise.resolve([]),
        ]);
        if (ddg) sections.push(`[INSTANT KNOWLEDGE]: ${ddg}`);
        if (news.length) sections.push(`[LIVE NEWS HEADLINES]: ${news.map(n => `"${n.title}" (${n.date})`).join(' ; ')}`);
      })());
    }
  }

  if (tasks.length) {
    await Promise.all(tasks);
  }

  return {
    contextText: sections.join('\n\n'),
    mcCard,
  };
}

function cleanSongQueryForLyrics(rawTitle, rawArtist = '') {
  let title = String(rawTitle || '')
    .replace(/[\(\[]\s*(?:official\s*(?:music\s*)?(?:video|audio|lyric(?:al)?(?:\s*video)?|visualizer|mv)|full\s*(?:video\s*)?song|video\s*song|audio\s*song|lyrical(?:\s*video)?|hd|4k|8d\s*audio|slowed|reverb|lofi)\s*[\)\]]/gi, ' ')
    .replace(/\b(?:official\s*(?:music\s*)?video|lyrical\s*video|full\s*video)\b/gi, ' ')
    .replace(/\|.*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
  const dashSplit = title.split(/\s+[-–—]\s+/);
  let artist = String(rawArtist || '').replace(/\s*[-–—]?\s*(?:Topic|VEVO|Official|Music)$/i, '').trim();
  if (!artist && dashSplit.length >= 2) {
    artist = dashSplit[0].trim();
    title = dashSplit.slice(1).join(' ').trim();
  }
  return {
    title: title.slice(0, 90),
    artist: artist.slice(0, 60),
    combined: [title, artist].filter(Boolean).join(' ').trim().slice(0, 120),
  };
}

async function fetchSongLyrics(rawTitle, rawArtist = '') {
  const parsed = cleanSongQueryForLyrics(rawTitle, rawArtist);
  if (!parsed.title) return null;
  const cacheKey = `lyrics:${parsed.combined.toLowerCase()}`;
  const hit = getCached(cacheKey, 30 * 60 * 1000);
  if (hit) return hit;

  // 1. Primary: LRCLIB (fast, zero-key, Bollywood + Punjabi + English)
  const lrcList = await fetchJsonSafe(
    `https://lrclib.net/api/search?q=${encodeURIComponent(parsed.combined)}`,
    {},
    4500
  );
  if (Array.isArray(lrcList) && lrcList.length) {
    const pick = lrcList.find(x => (x?.plainLyrics || '').trim().length > 40)
      || lrcList.find(x => (x?.syncedLyrics || '').trim().length > 40);
    if (pick) {
      const text = (pick.plainLyrics || String(pick.syncedLyrics || '').replace(/\[\d{1,2}:\d{2}(?:\.\d+)?\]\s*/g, '')).trim();
      if (text) {
        return setCached(cacheKey, {
          title: pick.trackName || parsed.title,
          artist: pick.artistName || parsed.artist || 'Unknown Artist',
          album: pick.albumName || '',
          lyrics: text,
          source: 'LRCLIB',
        });
      }
    }
  }

  // 2. Fallback: lyrics.ovh suggest + lookup
  const sug = await fetchJsonSafe(`https://api.lyrics.ovh/suggest/${encodeURIComponent(parsed.title)}`, {}, 4000);
  const firstHit = sug?.data?.[0];
  const aName = firstHit?.artist?.name || parsed.artist;
  const tName = firstHit?.title || parsed.title;
  if (aName && tName) {
    const ovh = await fetchJsonSafe(
      `https://api.lyrics.ovh/v1/${encodeURIComponent(aName)}/${encodeURIComponent(tName)}`,
      {},
      4000
    );
    if (ovh?.lyrics && ovh.lyrics.trim().length > 30) {
      return setCached(cacheKey, {
        title: tName,
        artist: aName,
        album: firstHit?.album?.title || '',
        lyrics: ovh.lyrics.trim(),
        source: 'Lyrics.ovh',
      });
    }
  }
  return null;
}

module.exports = {
  fetchMcServerStatus,
  EVENT_SERVER_IP,
  buildMcServerEmbed,
  fetchMojangProfile,
  fetchModrinthSearch,
  fetchGitHubSearch,
  fetchWeather,
  fetchGoogleNews,
  fetchDuckDuckGoInstant,
  fetchSongLyrics,
  cleanSongQueryForLyrics,
  buildTechKnowledgeContext,
  formatGuildSnapshot,
  fetchYouTubeSearchLinks,
  computeDeterministicHelpers,
  safeEvalArithmetic,
};
