'use strict';

const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  PermissionsBitField,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
} = require('discord.js');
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

const ANNOUNCEMENT_STYLES = {
  auto_hype: {
    key: 'auto_hype',
    label: '🔥 Event / Tournament Hype',
    shortDesc: 'High-energy event card with spotlight pills, details & CTA',
    instruction: 'Style = EVENT / TOURNAMENT HYPE: `# :fx_crown: **TITLE**`, sharp `> **hook**`, dual highlight `` `pill` `` badges, `━━━━━━━━━━━━━━━━━━━━━━`, structured `### :fx_fire: **DETAILS**` / `### :fx_trophy: **PRIZES / RULES**` quote cards, bold CTA footer. Compact under ~1350 chars.',
  },
  minimal_pro: {
    key: 'minimal_pro',
    label: '⚡ Clean Minimal Pro',
    shortDesc: 'Ultra-crisp, zero-clutter sleek studio card',
    instruction: 'Style = CLEAN MINIMAL PRO: Ultra-concise, modern executive Discord card (max ~750 chars). Only `## :fx_bolt: **TITLE**`, one sharp `> summary` line, 3–5 scannable `• **Key:** Value` bullets, clear link/CTA. Zero filler fluff!',
  },
  giveaway_drop: {
    key: 'giveaway_drop',
    label: '🎁 Giveaway / Prize Drop',
    shortDesc: 'Exciting prize spotlight with entry rules & timer hype',
    instruction: 'Style = GIVEAWAY / PRIZE DROP: `# :giveway: **GIVEAWAY TITLE**`, spotlight `> **WIN ...**`, prominent `### :fx_money: **REWARDS**` & `### :fx_check: **HOW TO ENTER**` steps, punchy countdown/closing hook.',
  },
  patch_update: {
    key: 'patch_update',
    label: '🚀 Server Update / Changelog',
    shortDesc: 'Organized Added / Improved / Fixed dev release notes',
    instruction: 'Style = SERVER UPDATE / CHANGELOG: `# :fx_rocket: **UPDATE TITLE**`, quick intro line, crisp sections (`### :fx_sparkles: **WHAT IS NEW**`, `### :fx_gear: **FIXES & BALANCE**`), clean pill tags (`` `v1.x` `` / IPs in ``` blocks) so players read in 5 seconds.',
  },
  urgent_notice: {
    key: 'urgent_notice',
    label: '🚨 Urgent / Maintenance Alert',
    shortDesc: 'High-visibility serious notice with status & ETA',
    instruction: 'Style = URGENT / MAINTENANCE NOTICE: `# :fx_siren: **IMPORTANT NOTICE**`, spotlight `> **Clear summary of issue / action**`, concise `• **Status:**` / `• **Impact:**` / `• **Expected Time:**` bullets, calm reassurance CTA.',
  },
  ad_promo: {
    key: 'ad_promo',
    label: '📢 Ad / Promo Hook',
    shortDesc: 'Punchy marketing pitch built for clicks & joins',
    instruction: 'Style = AD / PROMO HOOK: Scroll-stopping first line, bold USP highlights (`` `Lag-Free` `` :fx_bolt: `` `Custom Mechanics` ``), ultra-tempting feature bullets, crisp clickable invite/join callout.',
  },
  recreate_ref: {
    key: 'recreate_ref',
    label: '✨ Recreate Fresh From Reference',
    shortDesc: 'Rebuilds text/image reference into a 10x better original card',
    instruction: 'Style = RECREATE FRESH FROM REFERENCE: Treat the provided draft AND/OR attached reference screenshot as inspiration only — keep ALL factual numbers, dates, prizes, links, and rules intact, while completely upgrading the hook, layout rhythm, custom emojis, and punchiness so it hits 10x harder!',
  },
  format_only: {
    key: 'format_only',
    label: '🪄 Keep Exact Text + Custom Emojis',
    shortDesc: 'Preserves original wording while upgrading emojis & pings',
    instruction: 'Keep exact user wording intact and upgrade emojis/formatting cleanly.',
  },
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

async function polishAnnouncementWithGemini(draftText, {
  guild,
  client,
  titleHint = '',
  pingMode = 'spoiler_everyone',
  styleKey = 'auto_hype',
  tweakNote = '',
  referenceParts = [],
  previousOutput = '',
} = {}) {
  const chosenStyle = ANNOUNCEMENT_STYLES[styleKey] || ANNOUNCEMENT_STYLES.auto_hype;
  if (chosenStyle.key === 'format_only' && draftText && !tweakNote) {
    return prepareAnnouncementText(draftText, guild, client, { pingMode });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || !apiKey.trim()) {
    return prepareAnnouncementText(draftText || previousOutput, guild, client, { pingMode });
  }

  const hasRefImg = Array.isArray(referenceParts) && referenceParts.length > 0;
  const prompt = [
    'Rewrite, recreate, or upgrade this Discord server announcement/advertisement into an ultra-clean, high-impact, scannable VaultOp\'s Glacier announcement.',
    `ACTIVE VARIETY / STYLE PRESET (${chosenStyle.label}):`,
    chosenStyle.instruction,
    'STRICT STYLE & ACCURACY RULES:',
    '1. **ZERO STANDARD EMOJIS:** NEVER output normal Unicode emojis like 🔥 🏆 ⚔️ 🎉 👉 💰 📅. ONLY use these verified bare custom tokens: :fx_crown: :fx_fire: :fx_trophy: :fx_medal: :fx_money: :fx_arcade: :fx_clock: :fx_rocket: :fx_bell: :fx_warn: :fx_siren: :fx_check: :fx_cross: :fx_bolt: :fx_sparkles: :fx_gem: :fx_100: :fx_target: :fx_snow: :fx_bot: :fx_music: :giveway: :bluetick: :yellow_arrow: :mc: :discord: :support:.',
    '2. **NO SLANTED ITALICS:** Do NOT use `*italics*` or `_italics_` anywhere (use `**bold**`, `` `pills` ``, `> ` quotes, `# ` / `### ` headings, and ``` copy blocks for IPs/codes).',
    '3. **PRESERVE FACTS:** Keep EVERY factual prize number, date, timing, rule, MC IP, and Discord invite URL verbatim — NEVER invent or change factual links or prize amounts unless explicitly asked inside MODIFICATION INSTRUCTIONS!',
    hasRefImg ? '4. **IMAGE REFERENCE ATTACHED:** Carefully inspect the attached reference image/screenshot! Extract its key text, theme, layout ideas, prizes, and details, then recreate/adapt them cleanly into this VaultOp announcement style.' : '',
    pingMode === 'none'
      ? '5. Do NOT include @everyone.'
      : `5. End cleanly with ${pingMode === 'everyone' ? '@everyone' : '||@everyone||'}.`,
    titleHint ? `Requested Title Hint: ${titleHint}` : '',
    tweakNote ? `CRITICAL MODIFICATION / IMPROVEMENT INSTRUCTIONS FROM USER (APPLY THESE!): ${tweakNote}` : '',
    previousOutput ? `PREVIOUS DRAFT BEING REFINED:\n${redact(previousOutput).slice(0, 2000)}` : '',
    draftText ? `RAW REFERENCE / SOURCE NOTES:\n${redact(draftText).slice(0, 3200)}` : (hasRefImg ? 'No text typed — read and recreate directly from the attached reference image!' : ''),
  ].filter(Boolean).join('\n\n');

  const models = [...new Set(['gemini-3-flash-preview', 'gemini-2.5-flash', 'gemini-3.5-flash-lite', process.env.GEMINI_MODEL].filter(Boolean))];
  for (const model of models) {
    let timer;
    try {
      const controller = new AbortController();
      timer = setTimeout(() => controller.abort(), 24000);
      const genCfg = { temperature: tweakNote || chosenStyle.key === 'recreate_ref' ? 0.65 : 0.5, maxOutputTokens: 1400 };
      if (/^gemini-3(?:\.\d+)?-flash(?:-preview)?$/i.test(model)) {
        genCfg.thinkingConfig = { thinkingLevel: 'minimal' };
      }
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }, ...(hasRefImg ? referenceParts : [])] }],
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
  return prepareAnnouncementText(draftText || previousOutput || 'Announcement ready.', guild, client, { pingMode });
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

function buildPreviewComponents(pendingId, canPost = true, currentStyle = 'auto_hype') {
  const row1 = new ActionRowBuilder();
  if (canPost) {
    row1.addComponents(
      new ButtonBuilder().setCustomId(`ann_post:${pendingId}`).setLabel('Post Announcement').setEmoji('🚀').setStyle(ButtonStyle.Success),
    );
  }
  row1.addComponents(
    new ButtonBuilder().setCustomId(`ann_modify:${pendingId}`).setLabel('Modify / Make Better').setEmoji('✏️').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(`ann_repolish:${pendingId}`).setLabel('Recreate').setEmoji('🔄').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`ann_cancel:${pendingId}`).setLabel('Cancel').setEmoji('❌').setStyle(ButtonStyle.Danger)
  );

  const select = new StringSelectMenuBuilder()
    .setCustomId(`ann_style:${pendingId}`)
    .setPlaceholder(`🎛️ Switch Style Variety (${ANNOUNCEMENT_STYLES[currentStyle]?.label || 'Auto'})`);

  for (const s of Object.values(ANNOUNCEMENT_STYLES)) {
    select.addOptions(
      new StringSelectMenuOptionBuilder()
        .setLabel(s.label.slice(0, 95))
        .setValue(s.key)
        .setDescription(s.shortDesc.slice(0, 95))
        .setDefault(s.key === currentStyle)
    );
  }

  return [row1, new ActionRowBuilder().addComponents(select)];
}

function buildDmProxyPreviewComponents(dmPendingId) {
  return [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`dm_proxy_send:${dmPendingId}`).setLabel('Send Reply Now').setEmoji('📤').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`dm_proxy_edit:${dmPendingId}`).setLabel('Modify / Improve').setEmoji('✏️').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId(`dm_proxy_cancel:${dmPendingId}`).setLabel('Cancel').setEmoji('❌').setStyle(ButtonStyle.Danger)
    ),
  ];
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
  ANNOUNCEMENT_STYLES,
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
  buildDmProxyPreviewComponents,
  buildUndoComponent,
};
