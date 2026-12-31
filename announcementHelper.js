'use strict';

const { ActionRowBuilder, ButtonBuilder, ButtonStyle, PermissionsBitField } = require('discord.js');
const { FOUNDER_ID, VAULT_OWNER_ID } = require('./respectRules');
const { redact } = require('./botSafety');
const {
  ALIAS_SPECS,
  UNAVAILABLE_EMOJI_FALLBACKS,
  ensureEmojisLoaded,
  findEmojiStr,
  renderCustomEmojis,
} = require('./emojiHelper');

const ZYREN_ID = '1142404152098562080'; // .../Zyren? (@_izyr3n) — Community Manager
const AUTHORIZED_DM_USERS = new Set([FOUNDER_ID, VAULT_OWNER_ID, ZYREN_ID]);
const ANNOUNCER_USER_IDS = new Set([FOUNDER_ID, VAULT_OWNER_ID, ZYREN_ID]);

const GUILD_CHANNEL_PRESETS = {
  announcements: '1554760912487981086',
  advertisement: '1525533017270124706',
  update_board: '1553681058929578074',
  bulletin_board: '1553636643112624128',
  staff_notice: '1451581651472875681',
  maintenance: '1553633669703274556',
};

// Standard Unicode emoji -> preferred verified Flex AI / VaultOp custom emoji keys
const UNICODE_TO_CUSTOM_NAMES = [
  [/⚔️?|🗡️?/g, ['fx_bolt', 'op', 'fx_fire']],
  [/🏆/g, ['fx_trophy', 'flex_crown']],
  [/🥇|🥈|🥉|🏅/g, ['fx_medal', 'fx_trophy']],
  [/👑/g, ['flex_crown', 'crown', 'CROWN']],
  [/🔥/g, ['fx_fire', 'op']],
  [/🎮|🕹️?/g, ['fx_arcade']],
  [/👥|🫂/g, ['MinecraftGrass', 'fx_starstruck']],
  [/👤/g, ['fx_cool']],
  [/💰|💵|💸|🤑|🪙/g, ['fx_money', 'buy', 'fx_rich']],
  [/💎/g, ['fx_gem', 'fx_crystal']],
  [/📅|📆/g, ['fx_clock']],
  [/⏰|⏱️?|⏲️?|🕒/g, ['fx_clock']],
  [/📝|📋|📜|📌|📍/g, ['fx_target', 'fx_check']],
  [/🚀/g, ['fx_rocket']],
  [/🔗/g, ['Discord', 'fx_sparkles']],
  [/👉|▶️?|⏩|➡️?/g, ['yellow_arrow', 'arrow', 'arrow4']],
  [/📢|📣|🔔/g, ['fx_bell']],
  [/✅|☑️?|✔️?/g, ['fx_check', 'bluetick']],
  [/❌|❎/g, ['fx_cross']],
  [/⚠️?|🚨/g, ['fx_warn', 'fx_siren']],
  [/🎉|🎊|🎆/g, ['giveway', 'fx_party', 'fx_tada', 'fx_fireworks']],
  [/🎁/g, ['giveway', 'fx_tada']],
  [/✨|🌟|⭐/g, ['fx_sparkles', 'flex_star']],
  [/⚡/g, ['fx_bolt']],
  [/💥|💣/g, ['fx_boom']],
  [/💯/g, ['fx_100']],
  [/❄️?|☃️?/g, ['fx_snow', 'VaultOP']],
  [/🛡️?/g, ['SUPPORT', 'GeneralSupport', 'fx_bolt']],
  [/🤖/g, ['fx_bot']],
  [/💬|🗨️?/g, ['Discord', 'Chat']],
  [/⛏️?/g, ['MinecraftGrass', 'mcfa']],
  [/🎵|🎶|🎧/g, ['fx_music']],
  [/❤️‍🔥|❤️|💖|💙/g, ['fx_heartfire', 'fx_sparkheart', 'fx_blueheart']],
  [/🔴|🟣|🔵|🟢/g, ['fx_fire', 'fx_sparkles']],
  [/👀/g, ['fx_eyes']],
  [/🎯/g, ['fx_target']],
  [/⚙️?/g, ['fx_gear']],
  [/🔒/g, ['fx_lock']],
  [/💡/g, ['fx_bulb']],
];

const pendingStore = new Map();

function pruneStore() {
  const now = Date.now();
  for (const [k, v] of pendingStore.entries()) {
    if (!v || now > v.expiresAt) pendingStore.delete(k);
  }
}

function createPendingRecord(payload, ttlMs = 30 * 60 * 1000) {
  pruneStore();
  const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  pendingStore.set(id, { ...payload, expiresAt: Date.now() + ttlMs });
  return id;
}

function getPendingRecord(id) {
  pruneStore();
  return pendingStore.get(id) || null;
}

function deletePendingRecord(id) {
  pendingStore.delete(id);
}

function canAnnounce(userId, member = null, guild = null) {
  if (ANNOUNCER_USER_IDS.has(userId)) return true;
  if (!member || !guild) return false;
  try {
    return Boolean(
      member.id === guild.ownerId ||
      member.permissions?.has?.(PermissionsBitField.Flags.Administrator) ||
      member.permissions?.has?.(PermissionsBitField.Flags.ManageMessages)
    );
  } catch {
    return false;
  }
}

function normalizeChName(name) {
  return String(name || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function resolveSingleChannel(guild, rawToken, fallbackChannel = null) {
  if (!guild) return null;
  const tok = String(rawToken || '').trim();
  if (!tok) return null;
  const low = tok.toLowerCase();

  if (low === 'current' || low === 'here' || low === 'this') {
    return fallbackChannel && fallbackChannel.guildId === guild.id ? fallbackChannel : null;
  }

  const mentionMatch = tok.match(/^<#(\d{17,20})>$/) || tok.match(/^(\d{17,20})$/);
  if (mentionMatch) {
    const byId = guild.channels.cache.get(mentionMatch[1]);
    if (byId && typeof byId.send === 'function') return byId;
  }

  if (/advert|promo|ad\b/i.test(low)) return guild.channels.cache.get(GUILD_CHANNEL_PRESETS.advertisement) || null;
  if (/announc|announce/i.test(low)) return guild.channels.cache.get(GUILD_CHANNEL_PRESETS.announcements) || null;
  if (/update[\s_-]*board/i.test(low)) return guild.channels.cache.get(GUILD_CHANNEL_PRESETS.update_board) || null;
  if (/bulletin/i.test(low)) return guild.channels.cache.get(GUILD_CHANNEL_PRESETS.bulletin_board) || null;
  if (/staff[\s_-]*notice/i.test(low)) return guild.channels.cache.get(GUILD_CHANNEL_PRESETS.staff_notice) || null;
  if (/maint/i.test(low)) return guild.channels.cache.get(GUILD_CHANNEL_PRESETS.maintenance) || null;

  const needle = normalizeChName(tok);
  if (!needle) return null;
  for (const ch of guild.channels.cache.values()) {
    if (typeof ch?.send !== 'function' || ch.isThread?.()) continue;
    const cn = normalizeChName(ch.name);
    if (cn === needle || cn.includes(needle)) return ch;
  }
  return null;
}

function resolveTargetChannels(guild, targetSpec, fallbackChannel = null) {
  if (!guild) return [];
  const rawList = Array.isArray(targetSpec)
    ? targetSpec
    : String(targetSpec || 'announcements').split(/[,+&/]|\band\b|\baur\b|\bor\b/i);

  const out = [];
  const seen = new Set();
  const addCh = (ch) => {
    if (ch && !seen.has(ch.id) && typeof ch.send === 'function') {
      seen.add(ch.id);
      out.push(ch);
    }
  };

  for (const item of rawList) {
    const clean = String(item || '').trim();
    if (!clean) continue;
    if (/^(?:both|dono|all|both_main)$/i.test(clean) || (/\b(?:advert|promo)/i.test(clean) && /\bannounc/i.test(clean))) {
      addCh(guild.channels.cache.get(GUILD_CHANNEL_PRESETS.advertisement));
      addCh(guild.channels.cache.get(GUILD_CHANNEL_PRESETS.announcements));
      continue;
    }
    addCh(resolveSingleChannel(guild, clean, fallbackChannel));
  }

  if (!out.length && fallbackChannel && fallbackChannel.guildId === guild.id) {
    addCh(fallbackChannel);
  }
  return out;
}

function resolveBareShortcodes(text, guild, client) {
  // Replace bare :name: outside of already-valid <a?:name:id> tags
  return String(text || '').replace(/(<a?:[A-Za-z0-9_]+:\d{15,22}>)|:([A-Za-z0-9_]{2,32}):/g, (full, existingTag, shortName) => {
    if (existingTag) return existingTag;
    const lower = shortName.toLowerCase();
    const baseKey = lower.replace(/^fx_/i, '');
    const aliasNames = ALIAS_SPECS[baseKey]?.names || [];
    const fbNames = UNAVAILABLE_EMOJI_FALLBACKS[baseKey] || [];
    const candidates = [shortName, `fx_${baseKey}`, baseKey, ...aliasNames, ...fbNames];
    const resolved = findEmojiStr(guild, client, candidates, '');
    if (resolved) return resolved;
    for (const [, customNames] of UNICODE_TO_CUSTOM_NAMES) {
      if (customNames.some(c => c.toLowerCase().includes(baseKey))) {
        const mapped = findEmojiStr(guild, client, customNames, '');
        if (mapped) return mapped;
      }
    }
    return '';
  });
}

function upgradeUnicodeEmojis(text, guild, client) {
  // Preserve content inside code blocks/pills? Replace outside custom tags safely
  const parts = String(text || '').split(/(<a?:[A-Za-z0-9_]+:\d{15,22}>)/g);
  return parts.map(part => {
    if (/^<a?:[A-Za-z0-9_]+:\d{15,22}>$/.test(part)) return part;
    let seg = part;
    for (const [re, candidateNames] of UNICODE_TO_CUSTOM_NAMES) {
      if (!re.test(seg)) continue;
      re.lastIndex = 0;
      const custom = findEmojiStr(guild, client, candidateNames, '');
      if (custom) {
        seg = seg.replace(re, custom);
      }
    }
    // Clean any remaining unmapped Unicode pictographs (keep ₹ currency & punctuation untouched)
    seg = seg.replace(/\p{Extended_Pictographic}[\uFE0E\uFE0F\u200D\p{Extended_Pictographic}]*/gu, '');
    return seg;
  }).join('');
}

async function prepareAnnouncementText(rawText, guild, client, { pingMode = 'auto' } = {}) {
  await ensureEmojisLoaded(client);
  if (guild?.emojis?.cache?.size === 0 && typeof guild.emojis.fetch === 'function') {
    await guild.emojis.fetch().catch(() => {});
  }

  let out = String(rawText || '').trim();
  // Remove accidental ```markdown fences around the whole draft if AI wrapped it
  out = out.replace(/^```(?:markdown|md|txt)?\s*\n?/i, '').replace(/\n?```\s*$/i, '').trim();
  // Upgrade Unicode emojis + dead/locked emoji tags + bare :shortcodes:
  out = upgradeUnicodeEmojis(out, guild, client);
  out = resolveBareShortcodes(out, guild, client);
  out = renderCustomEmojis(out, guild, client, 40);
  // Strip remaining backtick spacing artifacts cleanly while preserving line breaks
  out = out.replace(/[^\S\n]{2,}/g, ' ').replace(/ +\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();

  out = applyPingMode(out, pingMode);
  return out;
}

function applyPingMode(text, pingMode = 'auto') {
  let out = String(text || '').trim();
  const mode = String(pingMode || 'auto').toLowerCase();
  if (mode === 'none' || mode === 'no_ping' || mode === 'off') {
    return out.replace(/\|\|\s*@(?:everyone|here)\s*\|\|/gi, '').replace(/@(?:everyone|here)\b/gi, '').replace(/\n{3,}/g, '\n\n').trim();
  }
  if (mode === 'spoiler_everyone' || mode === 'spoiler') {
    out = out.replace(/\|\|\s*@everyone\s*\|\|/gi, '').replace(/@everyone\b/gi, '').replace(/\n{3,}/g, '\n\n').trim();
    return `${out}\n\n||@everyone||`;
  }
  if (mode === 'everyone' || mode === 'ping') {
    out = out.replace(/\|\|\s*@everyone\s*\|\|/gi, '').replace(/@everyone\b/gi, '').replace(/\n{3,}/g, '\n\n').trim();
    return `${out}\n\n@everyone`;
  }
  // 'auto': normalize spacing around || @everyone || if present
  return out.replace(/\|\|\s*@everyone\s*\|\|/gi, '||@everyone||');
}

function splitAnnouncementMessages(text, maxLen = 1950) {
  const full = String(text || '').trim();
  if (full.length <= maxLen) return [full];

  const hasSpoilerEveryone = /\|\|@everyone\|\|/i.test(full);
  const hasPlainEveryone = !hasSpoilerEveryone && /@everyone\b/i.test(full);
  const pingFooter = hasSpoilerEveryone ? '\n\n||@everyone||' : (hasPlainEveryone ? '\n\n@everyone' : '');
  const bodyOnly = full.replace(/\|\|@everyone\|\|/gi, '').replace(/@everyone\b/gi, '').trim();

  const lines = bodyOnly.split('\n');
  const chunks = [];
  let cur = '';
  const limit = maxLen - pingFooter.length;
  for (const line of lines) {
    const candidate = cur ? `${cur}\n${line}` : line;
    if (candidate.length > limit) {
      if (cur) chunks.push(cur);
      cur = line.slice(0, limit);
    } else {
      cur = candidate;
    }
  }
  if (cur) chunks.push(cur);
  // Per user instruction: every message of the announcement carries the ping if @everyone is active
  return chunks.map(c => `${c.trim()}${pingFooter}`);
}

async function polishAnnouncementWithGemini(draftText, { guild, client, titleHint = '', pingMode = 'spoiler_everyone' } = {}) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || !apiKey.trim()) {
    return prepareAnnouncementText(draftText, guild, client, { pingMode });
  }

  const prompt = [
    'Rewrite and upgrade this Discord server announcement/advertisement into an ultra-clean, high-impact, scannable VaultOp\'s Glacier announcement.',
    'STRICT STYLE RULES:',
    '1. Match this clean layout structure:',
    '   # :fx_crown: **TITLE IN CAPS**',
    '   > **One sharp hook line.**',
    '   > **One concise description line.**',
    '   `Key Highlight` :giveway: `Bonus Highlight`',
    '   ━━━━━━━━━━━━━━━━━━━━━━',
    '   ### :fx_fire: **EVENT DETAILS**',
    '   > :fx_arcade: **Label:** Value',
    '   ...',
    '   (Sections like EVENT DETAILS, EVENT RULES, PRIZES, HOW TO JOIN as needed)',
    '2. **KEEP IT CONCISE & EASY TO UNDERSTAND:** Compact, scannable, under ~1400 characters total so it stays in 1 single message. Keep EVERY important fact, prize number (e.g. ₹1,000), schedule, rule, IP, and Discord invite URL verbatim — NEVER alter numbers, links, or rules!',
    '3. **ZERO STANDARD EMOJIS:** NEVER use normal Unicode emojis like 🔥 🏆 ⚔️ 🎉 👉 💰 📅. ONLY use these verified custom bare tokens: :fx_crown: :fx_fire: :fx_trophy: :fx_medal: :fx_money: :fx_arcade: :fx_clock: :fx_rocket: :fx_bell: :fx_warn: :fx_check: :fx_cross: :fx_bolt: :fx_sparkles: :fx_gem: :fx_100: :fx_target: :fx_snow: :fx_bot: :fx_music: :giveway: :bluetick: :yellow_arrow: :mc: :discord: :support:.',
    '4. **NO SLANTED ITALICS:** Do NOT wrap words in `*italics*` or `_italics_` (only bold `**...**`, `` `pills` ``, `> ` quotes, `# ` / `### ` headings).',
    pingMode === 'none'
      ? '5. Do NOT include @everyone.'
      : `5. End with ${pingMode === 'everyone' ? '@everyone' : '||@everyone||'}.`,
    titleHint ? `Requested Title Hint: ${titleHint}` : '',
    '',
    'RAW ANNOUNCEMENT / DRAFT TO UPGRADE:',
    redact(draftText).slice(0, 3200),
  ].filter(Boolean).join('\n');

  const models = [...new Set(['gemini-3-flash-preview', 'gemini-2.5-flash', 'gemini-3.5-flash-lite', process.env.GEMINI_MODEL].filter(Boolean))];
  for (const model of models) {
    let timer;
    try {
      const controller = new AbortController();
      timer = setTimeout(() => controller.abort(), 20000);
      const genCfg = { temperature: 0.45, maxOutputTokens: 1200 };
      if (/^gemini-3(?:\.\d+)?-flash(?:-preview)?$/i.test(model)) {
        genCfg.thinkingConfig = { thinkingLevel: 'minimal' };
      }
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: genCfg,
        }),
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!res.ok) continue;
      const data = await res.json();
      const rawOut = (data?.candidates?.[0]?.content?.parts || []).filter(p => !p.thought && p.text).map(p => p.text).join('').trim();
      if (rawOut) {
        return prepareAnnouncementText(rawOut, guild, client, { pingMode });
      }
    } catch {
    } finally {
      clearTimeout(timer);
    }
  }
  return prepareAnnouncementText(draftText, guild, client, { pingMode });
}

async function publishAnnouncement({ guild, actorMember, actorUser, channels, content, files = [] }) {
  const me = guild.members.me;
  const chunks = splitAnnouncementMessages(content);
  const allowEveryone = /@(?:everyone|here)\b/i.test(content);
  const allowedMentions = allowEveryone ? { parse: ['everyone', 'roles', 'users'] } : { parse: ['roles', 'users'] };

  const posted = [];
  const errors = [];

  for (const ch of channels) {
    const botPerms = ch.permissionsFor(me);
    if (!botPerms?.has(PermissionsBitField.Flags.ViewChannel) || !botPerms?.has(PermissionsBitField.Flags.SendMessages)) {
      errors.push(`<#${ch.id}>: Bot ko Send Messages permission nahi hai`);
      continue;
    }
    if (actorMember && !canAnnounce(actorUser.id, actorMember, guild)) {
      errors.push(`<#${ch.id}>: Missing permission`);
      continue;
    }

    try {
      for (let i = 0; i < chunks.length; i++) {
        const sendFiles = i === 0 && files.length ? files : [];
        const sent = await ch.send({
          content: chunks[i],
          files: sendFiles,
          allowedMentions,
        });
        posted.push({
          channelId: ch.id,
          channelName: ch.name,
          messageId: sent.id,
          url: `https://discord.com/channels/${guild.id}/${ch.id}/${sent.id}`,
        });
      }
    } catch (e) {
      errors.push(`<#${ch.id}>: ${e.message}`);
    }
  }

  return { posted, errors };
}

function buildPreviewComponents(pendingId, canPost = true) {
  const row = new ActionRowBuilder();
  if (canPost) {
    row.addComponents(
      new ButtonBuilder().setCustomId(`ann_post:${pendingId}`).setLabel('Post Announcement').setEmoji('🚀').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`ann_repolish:${pendingId}`).setLabel('Re-Polish AI').setEmoji('✨').setStyle(ButtonStyle.Primary),
    );
  }
  row.addComponents(
    new ButtonBuilder().setCustomId(`ann_cancel:${pendingId}`).setLabel('Cancel').setEmoji('❌').setStyle(ButtonStyle.Secondary)
  );
  return [row];
}

function buildUndoComponent(undoId) {
  return [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`ann_undo:${undoId}`).setLabel('Delete Posted Announcement').setEmoji('🗑️').setStyle(ButtonStyle.Danger)
    ),
  ];
}

module.exports = {
  ZYREN_ID,
  AUTHORIZED_DM_USERS,
  ANNOUNCER_USER_IDS,
  GUILD_CHANNEL_PRESETS,
  canAnnounce,
  resolveTargetChannels,
  prepareAnnouncementText,
  applyPingMode,
  polishAnnouncementWithGemini,
  publishAnnouncement,
  createPendingRecord,
  getPendingRecord,
  deletePendingRecord,
  buildPreviewComponents,
  buildUndoComponent,
};
