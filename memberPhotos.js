'use strict';
const fs = require('fs');
const path = require('path');
const dns = require('dns');
const { AttachmentBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } = require('discord.js');
const { fetchInstagramProfile } = require('./vaultopYouTube');
const { findMatchingMemberIds } = require('./vaultopRoster');
const { fetchMojangProfile } = require('./techTools');

try { dns.setDefaultResultOrder('ipv4first'); } catch {}

const FOUNDER_ID = '1332221327959920691';
const VAULT_OWNER_ID = '750991421464379402';
const PHOTO_CACHE_DIR = path.join(__dirname, 'photo_cache');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const CURATED_PHOTOS = [
  {
    id: '1222513341746905138',
    who: 'draven',
    fileName: 'draven_photo.jpg',
    title: '🦍 headz-draven • Exclusive Photo',
    color: '#00E5FF',
    pattern: /\b(?:draven|dravn|abid|gorilla)\b/i,
  },
  {
    id: FOUNDER_ID,
    who: 'danger',
    fileName: 'danger_photo.jpg',
    title: '🦁 DANGERxDEV • Server Leadz',
    color: '#FFFFFF',
    pattern: /\b(?:danger|dangr|dangerxdev|white\s*lion|sher)\b/i,
  },
  {
    id: '1142404152098562080',
    who: 'zyren',
    fileName: 'zyren_photo.jpg',
    title: '💎 .../𝒁𝒚𝒓𝒆𝒏? • ゞ「 Community Manager」',
    color: '#F5B041',
    pattern: /\b(?:zyren|zyrn|zryn|zeren|izyr3n|_izyr3n)\b/i,
  },
  {
    id: '913770851072102431',
    who: 'endyman',
    fileName: 'endyman_photo.png',
    title: '👾 Endyman1570 • Best Minecraft Builder',
    color: '#9B59B6',
    pattern: /\b(?:endyman|endeyman|enderman|endyman1570|endey|endy)\b/i,
  },
  {
    id: '1399024653317574656',
    who: 'aria',
    fileName: 'aria_photo.jpg',
    title: '🌸 Aria • Best Minecraft Builder',
    color: '#FF9FF3',
    pattern: /\b(?:aria|ariaa|arya)\b/i,
  },
];

const KNOWN_YOUTUBE_HANDLES = {
  '914802269009113128': '@spacygaming',   // Spacy_Boyy (Developer Headz)
  '1151058609514487820': '@RishavTheOG',  // RishavTheOG (Developer Headz)
};

const ROLE_SEARCH_QUERIES = {
  '1454453087791091842': 'cyberpunk neon wolf dark portrait pfp',         // Scar
  '1153857869582696448': 'cool fox sunglasses neon gaming pfp',           // Seaperplayz
  '1385524325779640431': 'funny cat wearing sunglasses meme portrait',     // SUJIBHAIOP
};

const BLOCKED_IMAGE_DOMAINS = /(?:dreamstime|shutterstock|gettyimages|istockphoto|alamy|123rf|depositphotos|vecteezy|cleanpng|ftcdn\.net|pngtree|vectorstock|stockcake|lookaside\.fbsbx)/i;

// Gallery state cache for interactive Next Pic / Regenerate buttons (LRU capped at 160)
const gallerySessions = new Map();

const lastSearchByChannel = new Map();
const lastPhotoChannelAt = new Map();
const STAFF_ROLE_REGEX = /\b(?:leadz|ownz|vaultop|headz|community\s*manager|authority|management|forensic|developer|mod|moderator|admin|staff|helper|support|creative)\b/i;

function markRecentPhotoChannel(channelId) {
  if (!channelId) return;
  lastPhotoChannelAt.set(channelId, Date.now());
  if (lastPhotoChannelAt.size > 150) lastPhotoChannelAt.delete(lastPhotoChannelAt.keys().next().value);
}

function hasRecentPhotoChannel(channelId) {
  if (!channelId) return false;
  const ts = lastPhotoChannelAt.get(channelId);
  return Boolean(ts && Date.now() - ts < 3 * 60 * 1000);
}

function isStaffMember(id, memberInfo = null) {
  if (id === FOUNDER_ID || id === VAULT_OWNER_ID) return true;
  if (CURATED_PHOTOS.some(c => c.id === id)) return true;
  if (KNOWN_YOUTUBE_HANDLES[id] || ROLE_SEARCH_QUERIES[id]) return true;
  if (!memberInfo) return false;
  if (STAFF_ROLE_REGEX.test(String(memberInfo.topRole || ''))) return true;
  return Array.isArray(memberInfo.allRoles) && memberInfo.allRoles.some(r => STAFF_ROLE_REGEX.test(String(r || '')));
}

function collectIdsFromQuery(text, baseIds = [], memberMap = {}) {
  const ids = findMatchingMemberIds(text, memberMap, baseIds, false);
  const lower = String(text || '').toLowerCase();
  for (const entry of CURATED_PHOTOS) {
    if (entry.pattern.test(lower)) ids.add(entry.id);
  }
  if (/\b(?:vault|vaultop|vault_op|vaultopp|yashu|yeash)\b/i.test(lower)) {
    ids.add(VAULT_OWNER_ID);
  }
  return ids;
}

function isFollowUpPhotoQuery(text, ids, channelId) {
  const s = String(text || '').trim();
  if (!s || !hasRecentPhotoChannel(channelId)) return false;
  if (/\b(?:kaise|kaisa|kaisi|kaun|kon|who|role|roles|age|saal|umar|birth|bday|birthday|month|naam|real\s*name|purge|timeout|ban|kick|mute|qr|upi|pay|haa|haan|hai|ho|kya|kyu|kyun|teri|tera|mera|meri|shakal|sakal|mood|kharab|bsdk|bkl|lol|lmao|chii|wth|wtf|ok|okay|stream|server|music|play|song|good|bad|love|hate)\b/i.test(s)) {
    return false;
  }
  if (/^(?:or|aur|and|now|ab|next|phir|fer|what\s+about|how\s+about)\s+(?:<@!?\d+>|[\p{L}\p{N}_.\s?-]{2,28})(?:\s+(?:ka|ki|ke|'s|bhi|too|also))?\s*\??$/iu.test(s)) {
    return true;
  }
  const bare = s.replace(/<@!?\d+>/g, '').trim();
  if (ids.size > 0 && bare.length <= 24 && /^(?:[\p{L}\p{N}_.-]{0,18}\s*)?(?:ka|ki|ke|'s|bhi|too|also)?\s*\??$/iu.test(bare)) {
    return true;
  }
  return false;
}

function saveGallerySession(session) {
  const id = Math.random().toString(36).slice(2, 10);
  gallerySessions.set(id, { ...session, id, createdAt: Date.now() });
  if (gallerySessions.size > 160) {
    gallerySessions.delete(gallerySessions.keys().next().value);
  }
  return id;
}

function rememberLastQuery(channelId, info) {
  if (!channelId || !info?.query) return;
  lastSearchByChannel.set(channelId, { ...info, at: Date.now() });
  if (lastSearchByChannel.size > 150) lastSearchByChannel.delete(lastSearchByChannel.keys().next().value);
}

function getGallerySession(id) {
  return gallerySessions.get(id) || null;
}

function detectImageExt(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 16) return null;
  if (buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF) return 'jpg';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47) return 'png';
  if (buf.slice(0, 4).toString('ascii') === 'GIF8') return 'gif';
  if (buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP') return 'webp';
  return null;
}

function isPhotoRequest(text) {
  const s = String(text || '');
  if (/\b(?:mat\s+(?:bhej|bhejo|dikha|dikhao|daal|dalo|dal|send)|(?:bhej|bhejo|dikha|dikhao|daal|dalo|dal|send|show)\s+mat|(?:pic|pics|photo|photos|image|images|img|gif|gifs|meme|memes)\s+(?:nahi|mat|na\s+bhej|mat\s+bhej)|be\s*waja|bewaja|bina\s+(?:pic|photo|image)|don'?t\s+(?:send|post|show)|no\s+(?:pic|photo|image|gif|meme)s?|nahi\s+chahiye)\b/i.test(s)) {
    return false;
  }
  if (/\b(?:photo|pic|pics|picture|pictures|photu|fotu|tasveer|tsveer|img|image|images|pfp|dp|avatar|banner|wallpaper|wallpapers|selfie|portrait|meme|memes|gif|gifs|sticker|stickers)\b/i.test(s)) {
    return true;
  }
  if (/\b(?:face|shakal|sakal)\s+(?:dikha|dikhao|bhej|bhejo|send|show|kaisi|kaisa)\b|\b(?:dikha|dikhao|bhej|bhejo|send|show|reveal)\b.{0,22}\b(?:face|shakal|sakal)\b|\bface\s*reveal\b/i.test(s)) {
    return true;
  }
  if (/\b(?:mc|minecraft)\s*skin\b/i.test(s) || /\bskin\s+(?:of|dikhao|bhejo|ka|ki)\b/i.test(s)) return true;
  if (/\b(?:draw|generate|create|make|render|imagine|banao)\b.{0,35}\b(?:image|pic|photo|wallpaper|logo|art|drawing|sketch|meme|portrait|avatar|pfp|banner)\b/i.test(s)) return true;
  if (/^\s*(?:draw|imagine)\s+[a-z0-9]/i.test(s.replace(/<@!?\d+>/g, ''))) return true;
  return false;
}

function isGifRequest(text) {
  return /\b(?:gif|gifs|animated\s*(?:sticker|meme)|reaction\s*gif)\b/i.test(String(text || ''));
}

function isAiGenerateRequest(text) {
  const s = String(text || '').replace(/<@!?\d+>/g, '').trim();
  if (/\b(?:ai\s*(?:image|pic|photo|art|logo|banner|avatar)|imagine)\b/i.test(s)) return true;
  if (/\b(?:draw|generate|create|make|render|design)\b.{0,40}\b(?:image|pic|photo|wallpaper|logo|art|drawing|sketch|portrait|poster|banner|avatar|character)\b/i.test(s)) return true;
  if (/\b(?:image|photo|pic|logo|wallpaper|poster|drawing)\b.{0,24}\b(?:banao|bana\s*do|generate|draw|create)\b/i.test(s)) return true;
  return false;
}

function isMinecraftSkinRequest(text) {
  return /\b(?:(?:mc|minecraft)\s*skin|skin\s*(?:render|of|dikhao|bhejo|check)|player\s*skin)\b/i.test(String(text || ''));
}

function isDiscordAvatarOrBannerRequest(text) {
  const s = String(text || '');
  return /\b(?:discord\s*(?:pfp|dp|avatar|banner)|profile\s*banner|server\s*(?:icon|logo|pfp|banner)|(?:meri|mera|my)\s*(?:pfp|dp|avatar|photo|pic|banner)|(?:pfp|dp|avatar|banner)\s+(?:of|ka|ki|dikhao|bhejo|send)|ka\s+(?:pfp|dp|avatar|banner))\b/i.test(s);
}

function extractCleanSearchQuery(text) {
  let s = String(text || '')
    .replace(/<@!?\d+>/g, ' ')
    .replace(/\b(?:flex\s*ai|bhai|yaar|bro|boss|sir|zara|ek|koi|mast|si|sa|tagda|tagdi|badhiya|achcha|accha|achi|plz|pls|please|can\s*you|could\s*you|mujhe|mujhko|mere\s*ko|humko|hame|ka|ki|ke|ko|me|mein|pe|par|se|wal[aei]|wala|wali|kaun|kaisa|kaisi|dikha[ot]?|bhej[do]?|send|show|give|find|search|get|lagao|dedo|de\s*do|krdo|kardo|banao|bana\s*do|generate|create|draw|imagine|ai\s*image|photo|pic|pics|picture|pictures|photu|fotu|tasveer|tsveer|image|images|img|gif|gifs|ek\s*aur|another|more|new|naya|nayi)\b/gi, ' ')
    .replace(/[^\p{L}\p{N}\s._-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return s.slice(0, 90);
}

async function fetchImageBuffer(url, maxBytes = 7 * 1024 * 1024, minBytes = 2500) {
  if (!url) return null;
  let timer;
  try {
    const controller = new AbortController();
    timer = setTimeout(() => controller.abort(), 7500);
    const res = await fetch(url, {
      headers: { 'User-Agent': UA, Accept: 'image/*,*/*;q=0.8' },
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < minBytes || buf.length > maxBytes) return null;
    const ext = detectImageExt(buf);
    if (!ext) return null;
    return { buffer: buf, ext };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchYouTubeHandleAvatarUrl(handle) {
  let timer;
  try {
    const controller = new AbortController();
    timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(`https://www.youtube.com/${handle}`, {
      headers: { 'User-Agent': 'Mozilla/5.0' },
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return null;
    const html = await res.text();
    const m = html.match(/<meta property="og:image" content="([^"]+)"/i);
    return m?.[1] || null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function searchBingImageUrls(query, { animated = false, limit = 14 } = {}) {
  let timer;
  try {
    const controller = new AbortController();
    timer = setTimeout(() => controller.abort(), 6500);
    const filter = animated ? '&qft=+filterui:photo-animatedgif' : '&qft=+filterui:imagesize-large';
    const url = `https://www.bing.com/images/search?q=${encodeURIComponent(query)}&adlt=strict${filter}&first=1`;
    const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return [];
    const html = await res.text();
    const raw = [...html.matchAll(/murl&quot;:&quot;(https?:\/\/[^&"]+)/gi)]
      .map(m => m[1])
      .filter(u => !BLOCKED_IMAGE_DOMAINS.test(u));
    return [...new Set(raw)].slice(0, limit);
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

async function searchTenorGifUrls(query, limit = 16) {
  let timer;
  try {
    const controller = new AbortController();
    timer = setTimeout(() => controller.abort(), 6000);
    const slug = String(query || 'funny').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'funny';
    const res = await fetch(`https://tenor.com/search/${slug}-gifs`, { headers: { 'User-Agent': UA }, signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return [];
    const html = await res.text();
    const urls = [...html.matchAll(/https:\/\/media\d*\.tenor\.com\/[^"'\\<> ]+\.gif/gi)].map(m => m[0]);
    return [...new Set(urls)].slice(0, limit);
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

async function generateAiImageBuffer(prompt) {
  const cleanPrompt = String(prompt || 'epic neon cyberpunk dragon emblem').trim().slice(0, 320);
  const seed = Math.floor(Math.random() * 9999999);
  const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(cleanPrompt)}?width=1024&height=1024&seed=${seed}&nologo=true&enhance=true`;
  let timer;
  try {
    const controller = new AbortController();
    timer = setTimeout(() => controller.abort(), 18000);
    const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    const ext = detectImageExt(buf);
    if (!ext || buf.length < 4000) return null;
    return { buffer: buf, ext, url, seed };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function searchBingImageBuffer(query, seedIndex = 0) {
  const urls = await searchBingImageUrls(query, { limit: 12 });
  if (!urls.length) return null;
  const start = Math.abs(Number(seedIndex) || 0) % urls.length;
  const ordered = [...urls.slice(start), ...urls.slice(0, start)].slice(0, 6);
  for (const candidate of ordered) {
    const img = await fetchImageBuffer(candidate);
    if (img) return img.buffer;
  }
  return null;
}

function queryForMemberRole(memberInfo) {
  if (ROLE_SEARCH_QUERIES[memberInfo?.id]) return ROLE_SEARCH_QUERIES[memberInfo.id];
  const role = String(memberInfo?.topRole || '').toLowerCase();
  if (/developer headz|developer/.test(role)) return 'cyberpunk neon hoodie gamer developer anime portrait pfp';
  if (/community manager/.test(role)) return 'cool dark anime boy boss portrait pfp';
  if (/marketing/.test(role)) return 'cool neon wolf gaming portrait pfp';
  if (/authority|management|forensic|moderator/.test(role)) return 'cool sigma dark anime character sunglasses portrait pfp';
  return `${memberInfo?.displayName || memberInfo?.username || 'gaming'} anime cool pfp portrait`;
}

function buildGalleryComponents(sessionId, index, total, requesterId, mode = 'search') {
  if (mode === 'curated' || mode === 'staff_exact') return [];
  const row = new ActionRowBuilder();
  if (mode === 'ai_gen') {
    row.addComponents(
      new ButtonBuilder().setCustomId(`img_regen:${sessionId}`).setLabel('Regenerate').setEmoji('🔄').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId(`img_del:${requesterId}`).setLabel('Close').setEmoji('🗑️').setStyle(ButtonStyle.Secondary)
    );
  } else if (mode === 'staff') {
    if (total > 1) {
      row.addComponents(
        new ButtonBuilder().setCustomId(`img_next:${sessionId}`).setLabel(`Next Pic (${index + 1}/${total})`).setEmoji('🎲').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId(`img_del:${requesterId}`).setLabel('Close').setEmoji('🗑️').setStyle(ButtonStyle.Secondary)
      );
    } else {
      row.addComponents(
        new ButtonBuilder().setCustomId(`img_del:${requesterId}`).setLabel('Close').setEmoji('🗑️').setStyle(ButtonStyle.Secondary)
      );
    }
  } else if (total > 1) {
    row.addComponents(
      new ButtonBuilder().setCustomId(`img_next:${sessionId}`).setLabel(`Next Pic (${index + 1}/${total})`).setEmoji('🎲').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId(`img_to_ai:${sessionId}`).setLabel('AI Reimagine').setEmoji('🎨').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(`img_del:${requesterId}`).setLabel('Close').setEmoji('🗑️').setStyle(ButtonStyle.Secondary)
    );
  } else {
    row.addComponents(
      new ButtonBuilder().setCustomId(`img_del:${requesterId}`).setLabel('Close').setEmoji('🗑️').setStyle(ButtonStyle.Secondary)
    );
  }
  return [row];
}

async function resolveFromUrlsPool(urls, title, color, requesterId, query, mode = 'search') {
  for (let i = 0; i < Math.min(urls.length, 6); i++) {
    const img = await fetchImageBuffer(urls[i]);
    if (img) {
      const sessionId = saveGallerySession({ urls, index: i, title, color, requesterId, query, mode });
      const fileName = `flex_pic.${img.ext}`;
      return {
        who: title,
        file: new AttachmentBuilder(img.buffer, { name: fileName }),
        title,
        color,
        footer: mode === 'staff'
          ? `VaultOp Staff Photo • ${i + 1}/${urls.length}`
          : `Flex AI Media • Result ${i + 1}/${urls.length} • Click Next Pic for more`,
        components: buildGalleryComponents(sessionId, i, urls.length, requesterId, mode),
      };
    }
  }
  // If downloads fail/too large (e.g., giant GIF), fallback to direct URL in embed for valid GIF/Web URL
  if (mode === 'gif' && urls[0]) {
    const sessionId = saveGallerySession({ urls, index: 0, title, color, requesterId, query, mode });
    return {
      who: title,
      embedImageUrl: urls[0],
      title,
      color,
      footer: `Flex AI GIFs • Result 1/${urls.length}`,
      components: buildGalleryComponents(sessionId, 0, urls.length, requesterId, mode),
    };
  }
  return null;
}

async function resolveDiscordAvatarAsset(text, matchedIds, guild, authorUser) {
  const lower = String(text || '').toLowerCase();
  if (/\bserver\s*(?:icon|logo|pfp|avatar|banner)\b/i.test(lower) && guild) {
    const wantBanner = /\bbanner\b/i.test(lower);
    const url = wantBanner
      ? guild.bannerURL({ extension: 'png', size: 1024 })
      : guild.iconURL({ extension: 'png', size: 1024 });
    if (url) {
      const img = await fetchImageBuffer(url, 8 * 1024 * 1024, 500);
      if (img) {
        return {
          who: guild.name,
          file: new AttachmentBuilder(img.buffer, { name: `server.${img.ext}` }),
          title: `❄️ ${guild.name} • ${wantBanner ? 'Server Banner' : 'Server Icon'}`,
          color: '#00E5FF',
          footer: 'Official Server Asset (HD 1024px)',
        };
      }
    }
  }

  const targetId = matchedIds?.[0] || authorUser?.id;
  if (!targetId || !guild?.client) return null;
  const userObj = await guild.client.users.fetch(targetId, { force: true }).catch(() => authorUser);
  const memberObj = guild.members.cache.get(targetId) || await guild.members.fetch(targetId).catch(() => null);
  if (!userObj) return null;

  const wantBanner = /\bbanner\b/i.test(lower);
  const displayName = memberObj?.displayName || userObj.globalName || userObj.username;
  const bannerUrl = userObj.bannerURL?.({ size: 1024 });
  const avatarUrl = memberObj?.displayAvatarURL?.({ size: 1024 }) || userObj.displayAvatarURL({ size: 1024 });
  const chosenUrl = (wantBanner && bannerUrl) ? bannerUrl : avatarUrl;
  const img = await fetchImageBuffer(chosenUrl, 8 * 1024 * 1024, 500);
  if (!img) return null;

  return {
    who: displayName,
    file: new AttachmentBuilder(img.buffer, { name: `discord_pfp.${img.ext}` }),
    title: wantBanner && bannerUrl ? `🎨 ${displayName} • Discord Profile Banner` : `🖼️ ${displayName} • Discord Avatar (HD)`,
    color: userObj.hexAccentColor || '#00E5FF',
    footer: `@${userObj.username} • High-Resolution Discord Asset`,
  };
}

async function resolveCuratedAsset(combinedLower, ids) {
  for (const entry of CURATED_PHOTOS) {
    if (ids.has(entry.id) || entry.pattern.test(combinedLower)) {
      const fullPath = path.join(__dirname, entry.fileName);
      if (fs.existsSync(fullPath)) {
        return {
          who: entry.who,
          file: new AttachmentBuilder(fullPath, { name: entry.fileName }),
          title: entry.title,
          color: entry.color,
          footer: "VaultOp's Glacier • Curated Exclusive Photo",
          components: [],
        };
      }
    }
  }
  if (ids.has(VAULT_OWNER_ID) || /\b(?:vault|vaultop|vault_op|vaultopp|yashu|yeash)\b/i.test(combinedLower)) {
    const ig = await fetchInstagramProfile(true).catch(() => null);
    if (ig?.imageBuffer) {
      return {
        who: 'vault',
        file: new AttachmentBuilder(ig.imageBuffer, { name: 'vaultop_photo.jpg' }),
        title: '❄️ Vault_OP • @vaultoplive',
        color: '#00E5FF',
        extraUrl: ig.url,
        footer: 'Official @vaultoplive Profile Photo',
        components: [],
      };
    }
    const fallbackVault = path.join(__dirname, 'vault_ig_pfp.jpg');
    if (fs.existsSync(fallbackVault)) {
      return {
        who: 'vault',
        file: new AttachmentBuilder(fallbackVault, { name: 'vault_ig_pfp.jpg' }),
        title: '❄️ Vault_OP • @vaultoplive',
        color: '#00E5FF',
        footer: 'Official @vaultoplive Profile Photo',
        components: [],
      };
    }
  }
  return null;
}

async function resolveDynamicMemberAsset(ids, memberMap, guild, requesterId) {
  const skipDynamic = new Set([VAULT_OWNER_ID, ...CURATED_PHOTOS.map(c => c.id)]);
  for (const id of ids) {
    if (skipDynamic.has(id)) continue;
    let mInfo = memberMap?.[id];
    if (!mInfo && guild) {
      const gm = guild.members.cache.get(id) || await guild.members.fetch(id).catch(() => null);
      if (gm) {
        mInfo = {
          id,
          username: gm.user.username,
          displayName: gm.displayName || gm.user.globalName || gm.user.username,
          topRole: 'Member',
          avatarUrl: gm.displayAvatarURL({ extension: 'png', size: 512 }),
        };
      }
    }
    if (!mInfo) continue;

    const isStaff = isStaffMember(id, mInfo);
    const urls = [];
    const ytHandle = KNOWN_YOUTUBE_HANDLES[id];
    if (ytHandle) {
      const ytUrl = await fetchYouTubeHandleAvatarUrl(ytHandle);
      if (ytUrl) urls.push(ytUrl);
    }
    const roleQ = queryForMemberRole(mInfo);
    const bingUrls = await searchBingImageUrls(roleQ, { limit: 10 });
    urls.push(...bingUrls);
    if (mInfo.avatarUrl) urls.push(mInfo.avatarUrl);

    const unique = [...new Set(urls)];
    if (unique.length) {
      const asset = await resolveFromUrlsPool(
        unique,
        `📸 ${mInfo.displayName} • ${mInfo.topRole || 'VaultOp Member'}`,
        '#00E5FF',
        requesterId,
        roleQ,
        isStaff ? 'staff' : 'search'
      );
      if (asset) return asset;
    }
  }
  return null;
}

async function resolveMemberPhotoAsset(text, matchedIds, guild, memberMap = {}, requesterUser = null, overrideMedia = null, channelId = null) {
  const combinedText = `${text || ''} ${overrideMedia?.query || ''}`.trim();
  const ids = collectIdsFromQuery(combinedText, matchedIds, memberMap);
  const lower = String(text || '').toLowerCase();
  const combinedLower = combinedText.toLowerCase();
  const requesterId = requesterUser?.id || '0';

  const photoFollowUp = isFollowUpPhotoQuery(text, ids, channelId);
  const nextFollowUp = /^(?:ek\s*aur|aur\s*ek|another\s*(?:one|pic|photo)|next\s*(?:pic|photo|gif)|more\s*(?:pics|photos))$/i.test(String(text || '').trim());
  const hasPhotoIntent = Boolean(overrideMedia?.query) || isPhotoRequest(text) || nextFollowUp || photoFollowUp;
  if (!hasPhotoIntent) return null;

  const hasStaffTarget = Array.from(ids).some(id => isStaffMember(id, memberMap?.[id]));

  // Always prefer real/saved curated & staff photos FIRST (never AI-generate/reimagine staff!)
  if (!isGifRequest(text) && !isDiscordAvatarOrBannerRequest(lower)) {
    const curated = await resolveCuratedAsset(combinedLower, ids);
    if (curated) {
      markRecentPhotoChannel(channelId);
      return curated;
    }
    if (hasStaffTarget) {
      const staffAsset = await resolveDynamicMemberAsset(ids, memberMap, guild, requesterId);
      if (staffAsset) {
        markRecentPhotoChannel(channelId);
        return staffAsset;
      }
    }
  }

  // Support Gemini-triggered media descriptor for non-staff requests (`{ type: 'search'|'generate'|'gif'|'mc_skin', query }`)
  if (overrideMedia?.query) {
    const q = overrideMedia.query;
    if (overrideMedia.type === 'generate' && !hasStaffTarget) {
      const gen = await generateAiImageBuffer(q);
      if (gen) {
        markRecentPhotoChannel(channelId);
        const sid = saveGallerySession({ urls: [], prompt: q, requesterId, mode: 'ai_gen', title: `🎨 AI Art: ${q.slice(0, 60)}` });
        return {
          who: q,
          file: new AttachmentBuilder(gen.buffer, { name: `flex_ai_art.${gen.ext}` }),
          title: `🎨 AI Generated • ${q.slice(0, 65)}`,
          color: '#00E5FF',
          footer: `Seed #${gen.seed} • Click Regenerate for another variation`,
          components: buildGalleryComponents(sid, 0, 1, requesterId, 'ai_gen'),
        };
      }
    } else if (overrideMedia.type === 'gif') {
      const urls = await searchTenorGifUrls(q);
      if (urls.length) {
        markRecentPhotoChannel(channelId);
        rememberLastQuery(channelId, { query: q, mode: 'gif', index: 0 });
        return await resolveFromUrlsPool(urls, `🎬 GIF: ${q.slice(0, 55)}`, '#00E5FF', requesterId, q, 'gif');
      }
    } else if (overrideMedia.type === 'mc_skin') {
      const ign = q.replace(/[^a-zA-Z0-9_]/g, '').slice(0, 16);
      if (ign) {
        markRecentPhotoChannel(channelId);
        return await resolveMinecraftSkinAsset(ign);
      }
    } else {
      const urls = await searchBingImageUrls(q, { limit: 14 });
      if (urls.length) {
        markRecentPhotoChannel(channelId);
        rememberLastQuery(channelId, { query: q, mode: 'search', index: 0 });
        return await resolveFromUrlsPool(urls, `📸 ${q.slice(0, 65)}`, '#00E5FF', requesterId, q, hasStaffTarget ? 'staff' : 'search');
      }
    }
  }

  // Handle conversational follow-ups ("ek aur photo" / "another pic") from recent channel gallery query
  if (/^(?:ek\s*aur(?:\s*(?:pic|photo|gif))?|aur\s*ek(?:\s*(?:pic|photo|gif))?|another\s*(?:one|pic|photo|gif)|next\s*(?:pic|photo|gif))$/i.test(String(text || '').trim()) && channelId) {
    const prev = lastSearchByChannel.get(channelId);
    if (prev && Date.now() - prev.at < 10 * 60 * 1000) {
      prev.index = (prev.index || 0) + 1;
      const urls = prev.mode === 'gif' ? await searchTenorGifUrls(prev.query, 16) : await searchBingImageUrls(prev.query, { limit: 14 });
      if (urls.length) {
        const rotated = [...urls.slice(prev.index % urls.length), ...urls.slice(0, prev.index % urls.length)];
        return await resolveFromUrlsPool(rotated, `📸 ${prev.query.slice(0, 60)}`, '#00E5FF', requesterUser?.id || '0', prev.query, prev.mode);
      }
    }
  }

  // 1. Explicit Discord PFP / Banner / Server Icon request
  if (isDiscordAvatarOrBannerRequest(lower) && !/\b(?:ai\s*image|generate|draw|banao)\b/i.test(lower)) {
    const pfpAsset = await resolveDiscordAvatarAsset(text, Array.from(ids), guild, requesterUser);
    if (pfpAsset) return pfpAsset;
  }

  // 2. Role-based member resolution ("developer headz ka photo", "community manager ki pic")
  if (ids.size === 0 && Object.keys(memberMap).length > 0) {
    for (const [id, info] of Object.entries(memberMap)) {
      const rn = String(info?.topRole || '').toLowerCase();
      if (
        (/\bdeveloper\s*headz\b/i.test(lower) && rn.includes('developer headz')) ||
        (/\bmarketing\s*headz\b/i.test(lower) && rn.includes('marketing headz')) ||
        (/\bcommunity\s*manager\b/i.test(lower) && rn.includes('community manager')) ||
        (/\bdeveloper\b/i.test(lower) && !/\bheadz\b/i.test(lower) && rn.includes('developer') && !rn.includes('headz')) ||
        (/\bauthority\b/i.test(lower) && rn.includes('authority')) ||
        (/\bforensic\b/i.test(lower) && rn.includes('forensic'))
      ) {
        ids.add(id);
        break;
      }
    }
  }

  // 3. Curated VaultOp VIP photos (NEVER use AI generation/regenerate for staff)
  const explicitAiGen = isAiGenerateRequest(text);
  const staffMatch = Array.from(ids).some(id => isStaffMember(id, memberMap?.[id]));
  if (!isGifRequest(text)) {
    const curated = await resolveCuratedAsset(combinedLower, ids);
    if (curated) {
      markRecentPhotoChannel(channelId);
      return curated;
    }
  }

  // 4. Minecraft 3D Skin & Player Render
  if (isMinecraftSkinRequest(text)) {
    const cleanSkinQuery = extractCleanSearchQuery(text).replace(/\b(?:mc|minecraft|skin|render|player|steve)\b/gi, '').trim() || 'Dream';
    const ign = cleanSkinQuery.split(/\s+/)[0].replace(/[^a-zA-Z0-9_]/g, '').slice(0, 16) || 'Dream';
    const skinAsset = await resolveMinecraftSkinAsset(ign);
    if (skinAsset) return skinAsset;
  }

  // 5. AI Image Generation ("generate image of...", "draw...", "...ki image banao") — NEVER for staff
  if (explicitAiGen && !staffMatch) {
    const cleanPrompt = extractCleanSearchQuery(text) || text.replace(/<@!?\d+>/g, '').trim();
    const gen = await generateAiImageBuffer(cleanPrompt);
    if (gen) {
      const sid = saveGallerySession({ urls: [], prompt: cleanPrompt, requesterId, mode: 'ai_gen', title: `🎨 AI Art • ${cleanPrompt.slice(0, 58)}` });
      return {
        who: cleanPrompt,
        file: new AttachmentBuilder(gen.buffer, { name: `flex_ai_art.${gen.ext}` }),
        title: `🎨 AI Generated • ${cleanPrompt.slice(0, 62)}`,
        color: '#00E5FF',
        footer: `Seed #${gen.seed} • Powered by Flex AI Max`,
        components: buildGalleryComponents(sid, 0, 1, requesterId, 'ai_gen'),
      };
    }
  }

  // 6. Animated GIF Search ("... gif", "meme gif")
  if (isGifRequest(text)) {
    const cleanQ = extractCleanSearchQuery(text) || 'anime hype';
    const tenorUrls = await searchTenorGifUrls(cleanQ, 16);
    if (tenorUrls.length) {
      const asset = await resolveFromUrlsPool(tenorUrls, `🎬 GIF • ${cleanQ.slice(0, 58)}`, '#00E5FF', requesterId, cleanQ, 'gif');
      if (asset) return asset;
    }
    const bingGifs = await searchBingImageUrls(cleanQ + ' gif', { animated: true, limit: 12 });
    if (bingGifs.length) {
      const asset = await resolveFromUrlsPool(bingGifs, `🎬 GIF • ${cleanQ.slice(0, 58)}`, '#00E5FF', requesterId, cleanQ, 'gif');
      if (asset) return asset;
    }
  }

  // 7. Dynamic Staff / Member Photos (staff never gets AI Reimagine / Regenerate buttons)
  const dynamicAsset = await resolveDynamicMemberAsset(ids, memberMap, guild, requesterId);
  if (dynamicAsset) {
    markRecentPhotoChannel(channelId);
    return dynamicAsset;
  }

  // 8. General Topic / Character / Wallpaper / Meme Photo Search (works for ANYTHING!)
  const cleanQ = extractCleanSearchQuery(text);
  if (cleanQ && cleanQ.length >= 2) {
    const urls = await searchBingImageUrls(cleanQ, { limit: 14 });
    if (urls.length) {
      rememberLastQuery(channelId, { query: cleanQ, mode: 'search', index: 0 });
      const asset = await resolveFromUrlsPool(urls, `📸 ${cleanQ.slice(0, 65)}`, '#00E5FF', requesterId, cleanQ, 'search');
      if (asset) return asset;
    }
  }

  return null;
}

async function resolveMinecraftSkinAsset(ign) {
  const cleanIgn = String(ign || 'Steve').replace(/[^a-zA-Z0-9_]/g, '').slice(0, 16) || 'Steve';
  const profile = await fetchMojangProfile(cleanIgn);
  const resolvedName = profile?.name || cleanIgn;
  const img = await fetchImageBuffer(`https://mc-heads.net/body/${encodeURIComponent(resolvedName)}/512`, 4 * 1024 * 1024, 800)
    || await fetchImageBuffer(`https://mc-heads.net/avatar/${encodeURIComponent(resolvedName)}/512`, 4 * 1024 * 1024, 800);
  if (!img) return null;

  return {
    who: resolvedName,
    file: new AttachmentBuilder(img.buffer, { name: `skin_${resolvedName}.${img.ext}` }),
    thumbnailUrl: `https://mc-heads.net/head/${encodeURIComponent(resolvedName)}/128`,
    title: `⛏️ Minecraft Skin • ${resolvedName}`,
    color: '#2ECC71',
    footer: profile?.uuid ? `UUID: ${profile.uuid}` : `MC Skin Render • mc-heads.net`,
  };
}

async function handleMediaButtonInteraction(interaction) {
  const { customId, user, message } = interaction;
  if (!customId.startsWith('img_')) return false;

  if (customId.startsWith('img_del:')) {
    const ownerId = customId.split(':')[1];
    const isAdmin = interaction.member?.permissions?.has('ManageMessages') || user.id === FOUNDER_ID || user.id === VAULT_OWNER_ID;
    if (ownerId && ownerId !== '0' && ownerId !== user.id && !isAdmin) {
      await interaction.reply({ content: '❌ Only the requester or staff can close this image!', flags: MessageFlags.Ephemeral }).catch(() => {});
      return true;
    }
    await message.delete().catch(() => {});
    return true;
  }

  const [action, sessionId] = customId.split(':');
  const sess = getGallerySession(sessionId);
  if (!sess) {
    await interaction.reply({ content: '⌛ This gallery session expired — ask again for fresh pics!', flags: MessageFlags.Ephemeral }).catch(() => {});
    return true;
  }

  await interaction.deferUpdate().catch(() => {});

  if ((action === 'img_regen' || action === 'img_to_ai') && sess.mode === 'staff') {
    await interaction.followUp({ content: '❌ Staff photos stay original — AI Reimagine / Regenerate is disabled for staff.', flags: MessageFlags.Ephemeral }).catch(() => {});
    return true;
  }

  if (action === 'img_regen') {
    const gen = await generateAiImageBuffer(sess.prompt);
    if (!gen) return true;
    const fileName = `flex_ai_art.${gen.ext}`;
    const emb = new EmbedBuilder()
      .setColor('#00E5FF')
      .setTitle(sess.title || `🎨 AI Art`)
      .setImage(`attachment://${fileName}`)
      .setFooter({ text: `Seed #${gen.seed} • Regenerated by ${user.username}` })
      .setTimestamp();
    await message.edit({
      embeds: [emb],
      files: [new AttachmentBuilder(gen.buffer, { name: fileName })],
      components: buildGalleryComponents(sessionId, 0, 1, sess.requesterId, 'ai_gen'),
    }).catch(() => {});
    return true;
  }

  if (action === 'img_to_ai') {
    const prompt = `${sess.query || sess.title} ultra detailed vibrant cinematic digital art`;
    const gen = await generateAiImageBuffer(prompt);
    if (!gen) return true;
    const newSid = saveGallerySession({ urls: [], prompt, requesterId: sess.requesterId, mode: 'ai_gen', title: `🎨 AI Reimagined • ${String(sess.query || '').slice(0, 50)}` });
    const fileName = `flex_ai_reimagined.${gen.ext}`;
    const emb = new EmbedBuilder()
      .setColor('#00E5FF')
      .setTitle(`🎨 AI Reimagined • ${String(sess.query || '').slice(0, 55)}`)
      .setImage(`attachment://${fileName}`)
      .setFooter({ text: `Seed #${gen.seed} • Click Regenerate for more` })
      .setTimestamp();
    await message.edit({
      embeds: [emb],
      files: [new AttachmentBuilder(gen.buffer, { name: fileName })],
      components: buildGalleryComponents(newSid, 0, 1, sess.requesterId, 'ai_gen'),
    }).catch(() => {});
    return true;
  }

  if (action === 'img_next' && Array.isArray(sess.urls) && sess.urls.length > 0) {
    let tries = 0;
    let nextIdx = sess.index || 0;
    let loaded = null;
    while (tries < Math.min(sess.urls.length, 6)) {
      nextIdx = (nextIdx + 1) % sess.urls.length;
      tries++;
      const img = await fetchImageBuffer(sess.urls[nextIdx]);
      if (img) {
        loaded = img;
        break;
      }
    }
    sess.index = nextIdx;
    const emb = new EmbedBuilder()
      .setColor(sess.color || '#00E5FF')
      .setTitle(sess.title || '📸 Flex AI Media')
      .setFooter({ text: `Flex AI Media • Result ${nextIdx + 1}/${sess.urls.length}` })
      .setTimestamp();

    if (loaded) {
      const fileName = `flex_pic.${loaded.ext}`;
      emb.setImage(`attachment://${fileName}`);
      await message.edit({
        embeds: [emb],
        files: [new AttachmentBuilder(loaded.buffer, { name: fileName })],
        components: buildGalleryComponents(sessionId, nextIdx, sess.urls.length, sess.requesterId, sess.mode),
      }).catch(() => {});
    } else if (sess.mode === 'gif' && sess.urls[nextIdx]) {
      emb.setImage(sess.urls[nextIdx]);
      await message.edit({
        embeds: [emb],
        files: [],
        components: buildGalleryComponents(sessionId, nextIdx, sess.urls.length, sess.requesterId, sess.mode),
      }).catch(() => {});
    }
    return true;
  }

  return false;
}

module.exports = {
  isPhotoRequest,
  isGifRequest,
  isAiGenerateRequest,
  isMinecraftSkinRequest,
  resolveMemberPhotoAsset,
  resolveMinecraftSkinAsset,
  generateAiImageBuffer,
  searchBingImageBuffer,
  searchBingImageUrls,
  searchTenorGifUrls,
  handleMediaButtonInteraction,
  fetchImageBuffer,
  buildGalleryComponents,
  saveGallerySession,
  markRecentPhotoChannel,
};
