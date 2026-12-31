'use strict';

// Massive Flex AI Animated + Custom Guild Emoji Registry.
// Resolves :fx_<name>: tokens dynamically against Flex AI's 100+ uploaded Application Emojis
// and VaultOp's Glacier server emojis, enforcing an "only when needed" anti-spam cap.

const ALIAS_SPECS = {
  star: { names: ['flex_star', 'fx_sparkles'], fallback: '✨' },
  crown: { names: ['flex_crown', 'CROWN', 'crown', 'crown_usable'], fallback: '👑' },
  op: { names: ['op', 'fx_fire'], fallback: '🔥' },
  tick: { names: ['bluetick', 'fx_check', 'blueverify', 'flex_play'], fallback: '✅' },
  joker: { names: ['joker', 'fx_clown', 'Ogsface'], fallback: '🤡' },
  arrow: { names: ['yellow_arrow', 'arrow', 'arrow4', 'arrow2'], fallback: '▸' },
  crystal: { names: ['fx_crystal', 'Crystalball'], fallback: '🔮' },
  vault: { names: ['VaultOP', 'fx_snow'], fallback: '❄️' },
  mc: { names: ['MinecraftGrass', 'minecarftimg', 'mcfa'], fallback: '⛏️' },
  yt: { names: ['YouTube'], fallback: '📺' },
  heart: { names: ['fx_heartfire', 'fx_sparkheart', 'uredheart_TDB'], fallback: '❤️' },
  ban: { names: ['ban', 'fx_siren'], fallback: '🔨' },
  welcome: { names: ['CNwelcome', 'fx_wave'], fallback: '👋' },
  chat: { names: ['Chat'], fallback: '💬' },
  support: { names: ['SUPPORT', 'GeneralSupport'], fallback: '🛡️' },
  buy: { names: ['buy', 'fx_money'], fallback: '💳' },
  dot: { names: ['dot'], fallback: '•' },
};

const UNICODE_FALLBACKS = {
  fire: '🔥', 100: '💯', rofl: '🤣', joy: '😂', laugh: '😆', skull: '💀', clown: '🤡',
  mindblown: '🤯', cool: '😎', starstruck: '🤩', smirk: '😏', think: '🤔', nerd: '🤓',
  salute: '🫡', party: '🥳', cold: '🥶', hot: '🥵', plead: '🥺', shush: '🤫',
  zipper: '🤐', angry: '😠', devil: '😈', imp: '👿', sweat: '😅', anxious: '😰',
  sob: '😭', cry: '😢', eyeroll: '🙄', sus: '🤨', peek: '🫣', gasp: '🤭',
  shook: '😲', wink: '😉', tongue: '😜', zany: '🤪', sleep: '😴', melt: '🫠',
  monocle: '🧐', rage: '🤬', tears: '🥹', flushed: '😳', lie: '🤥', woozy: '🥴',
  hug: '🤗', clap: '👏', ok: '👌', chef: '🤌', fingers: '🤞', eyes: '👀',
  rocket: '🚀', trophy: '🏆', medal: '🥇', gem: '💎', sparkles: '✨', wand: '🪄',
  crystal: '🔮', bot: '🤖', alien: '👽', arcade: '👾', ghost: '👻', dragon: '🐉',
  phoenix: '🐦‍🔥', goat: '🐐', lion: '🦁', gorilla: '🦍', bomb: '💣', boom: '💥',
  fireworks: '🎆', tada: '🎉', confetti: '🎊', bug: '🐛', gear: '⚙️', lock: '🔒',
  warn: '⚠️', check: '✅', cross: '❌', clock: '⏰', bell: '🔔', bulb: '💡',
  bolt: '⚡', snow: '❄️', money: '💸', rich: '🤑', heartfire: '❤️‍🔥', sparkheart: '💖',
  blueheart: '💙', brokenheart: '💔', hearteyes: '😍', hearthands: '🫶', dice: '🎲',
  target: '🎯', cook: '🍳', coffee: '☕', popcorn: '🍿', music: '🎶', wave: '👋',
  muscle: '💪', peace: '✌️', namaste: '🙏', fist: '✊', catwry: '😼', car: '🏎️',
  siren: '🚨', infinity: '♾️',
};

const STRUCTURAL_TOKENS = new Set(['arrow', 'dot']);

let appEmojiFetchPromise = null;

async function ensureEmojisLoaded(client) {
  try {
    const app = client?.application;
    if (!app?.emojis) return;
    if ((app.emojis.cache?.size || 0) > 0) return;
    if (!appEmojiFetchPromise) {
      appEmojiFetchPromise = app.emojis.fetch().catch(() => {}).finally(() => {
        appEmojiFetchPromise = null;
      });
    }
    await appEmojiFetchPromise;
  } catch {}
}

function isUsableEmoji(em) {
  if (!em || em.available === false) return false;
  try {
    if (em.roles && typeof em.roles.size === 'number' && em.roles.size > 0) return false;
    if (Array.isArray(em.roles) && em.roles.length > 0) return false;
  } catch {}
  return true;
}

function findInCache(cache, name) {
  if (!cache) return null;
  const lower = String(name || '').toLowerCase();
  if (typeof cache.find === 'function') {
    return cache.find(e => isUsableEmoji(e) && e.name === name)
      || cache.find(e => isUsableEmoji(e) && String(e.name || '').toLowerCase() === lower);
  }
  if (typeof cache.values === 'function') {
    for (const e of cache.values()) {
      if (isUsableEmoji(e) && e.name === name) return e;
    }
    for (const e of cache.values()) {
      if (isUsableEmoji(e) && String(e.name || '').toLowerCase() === lower) return e;
    }
  }
  return null;
}

function findByIdInCache(cache, id) {
  if (!cache || !id) return null;
  if (typeof cache.get === 'function') {
    const direct = cache.get(id);
    if (isUsableEmoji(direct)) return direct;
  }
  if (typeof cache.find === 'function') return cache.find(e => isUsableEmoji(e) && e.id === id);
  if (typeof cache.values === 'function') {
    for (const e of cache.values()) {
      if (isUsableEmoji(e) && e.id === id) return e;
    }
  }
  return null;
}

function findEmojiById(guild, client, id) {
  return findByIdInCache(client?.application?.emojis?.cache, id)
    || findByIdInCache(guild?.emojis?.cache, id)
    || null;
}

function findAnyEmojiByIdRaw(guild, client, id) {
  return client?.application?.emojis?.cache?.get?.(id)
    || guild?.emojis?.cache?.get?.(id)
    || null;
}

function formatEmojiObj(em) {
  return em.animated ? `<a:${em.name}:${em.id}>` : `<:${em.name}:${em.id}>`;
}

function findEmojiStr(guild, client, candidateNames, fallback) {
  for (const name of candidateNames) {
    const appEm = findInCache(client?.application?.emojis?.cache, name);
    if (appEm) return formatEmojiObj(appEm);
    const gEm = findInCache(guild?.emojis?.cache, name);
    if (gEm) return formatEmojiObj(gEm);
  }
  return fallback;
}

function fxEmoji(shortName, guild, client) {
  const key = String(shortName || '').replace(/^:?fx_?/i, '').replace(/:$/g, '').toLowerCase();
  if (!key) return '';
  if (ALIAS_SPECS[key]) {
    return findEmojiStr(guild, client, ALIAS_SPECS[key].names, ALIAS_SPECS[key].fallback);
  }
  const fb = UNICODE_FALLBACKS[key] || '';
  return findEmojiStr(guild, client, [`fx_${key}`, key], fb);
}

function repairBrokenEmojiMarkup(text, guild, client) {
  let out = String(text || '');
  // Unwrap accidental backticks around :fx_...: or <a?:name:id>
  out = out.replace(/`(<a?:[a-z0-9_]+:\d{15,22}>|:fx_[a-z0-9_]+:)`/gi, '$1');
  // Unwrap doubly-nested tags like <a<a:fx_eyes:1586...>1586...>
  out = out.replace(/<a?<a?:([a-z0-9_]+):(\d{15,22})>\d{15,22}>/gi, (_, name, id) => {
    const byId = findEmojiById(guild, client, id);
    return byId ? formatEmojiObj(byId) : `<a:${name}:${id}>`;
  });
  // Repair mangled Unicode/empty tags like <a😎1586440382843985970> or <a1586440382843985970>
  // Never touches user/channel/role mentions (<@id>, <@!id>, <#id>, <@&id>)
  out = out.replace(/<(?:a?(?:[^\x00-\x7F<>:@#&]+)|a)(\d{15,22})>/gu, (_, id) => {
    const byId = findEmojiById(guild, client, id);
    return byId ? formatEmojiObj(byId) : '';
  });
  return out;
}

function emojisToTokens(text) {
  let out = String(text || '');
  out = out.replace(/<a?<a?:([a-z0-9_]+):\d{15,22}>\d{15,22}>/gi, ':$1:');
  out = out.replace(/<(?:a?(?:[^\x00-\x7F<>:@#&]+)|a)\d{15,22}>/gu, '');
  out = out.replace(/<a?:([a-z0-9_]+):\d{15,22}>/gi, (_, name) => {
    return /^fx_/i.test(name) ? `:${name.toLowerCase()}:` : '';
  });
  return out.replace(/[ \t]{2,}/g, ' ').trim();
}

const UNAVAILABLE_EMOJI_FALLBACKS = {
  cmoney: ['fx_money', 'buy', 'fx_rich'],
  payout: ['fx_trophy', 'fx_money', 'buy'],
  rulesblue: ['fx_warn', 'Server_Guidlines', 'SUPPORT'],
  rules: ['fx_warn', 'Server_Guidlines', 'SUPPORT'],
  crystalball: ['fx_crystal'],
  spider_dlg_giveaway: ['giveway', 'fx_party'],
  trophy: ['fx_trophy'],
  swords: ['fx_bolt', 'op', 'fx_fire'],
};

function renderCustomEmojis(text, guild, client, maxDecorative = 2) {
  let out = repairBrokenEmojiMarkup(text, guild, client);
  const isStructuredCard = /\n\s*(?:#{1,3}\s|[-*>]\s|\d+\.\s)/.test(out);
  const effectiveMax = isStructuredCard ? Math.max(maxDecorative, 4) : maxDecorative;
  let decorativeUsed = 0;

  // Single atomic pass: match full <a?:name:id> BEFORE bare :fx_name: so inner :name: is never double-replaced!
  out = out.replace(/<(a?):([a-z0-9_]+):(\d{15,22})>|:fx_([a-z0-9_]+):/gi, (full, _anim, rawName, rawId, bareFxKey) => {
    if (rawId) {
      const byId = findEmojiById(guild, client, rawId);
      const effectiveName = byId ? byId.name : rawName;
      const baseKey = effectiveName.replace(/^fx_/i, '').toLowerCase();
      let resolved = byId ? formatEmojiObj(byId) : '';
      if (!resolved && /^fx_/i.test(rawName)) {
        resolved = fxEmoji(baseKey, guild, client);
      }
      if (!resolved) {
        const fbNames = UNAVAILABLE_EMOJI_FALLBACKS[baseKey] || [];
        resolved = findEmojiStr(guild, client, [rawName, `fx_${baseKey}`, baseKey, ...fbNames], '');
      }
      if (!resolved) return '';
      if (STRUCTURAL_TOKENS.has(baseKey)) return resolved;
      if (decorativeUsed >= effectiveMax) return '';
      decorativeUsed++;
      return resolved;
    }

    const key = bareFxKey.toLowerCase();
    if (STRUCTURAL_TOKENS.has(key)) {
      return fxEmoji(key, guild, client);
    }
    if (!ALIAS_SPECS[key] && !UNICODE_FALLBACKS[key]) {
      const fbNames = UNAVAILABLE_EMOJI_FALLBACKS[key] || [];
      const direct = findEmojiStr(guild, client, [`fx_${key}`, key, ...fbNames], '');
      if (!direct) return '';
      if (decorativeUsed >= effectiveMax) return '';
      decorativeUsed++;
      return direct;
    }
    if (decorativeUsed >= effectiveMax) return '';
    decorativeUsed++;
    return fxEmoji(key, guild, client);
  });

  return out.replace(/(\S)[ \t]{2,}(?=\S)/g, '$1 ').replace(/ +\n/g, '\n').trim();
}

function buildEmojiPromptGuide() {
  return [
    'CUSTOM ANIMATED EMOJI LIBRARY (CRITICAL RULE — ONLY USE WHEN GENUINELY NEEDED!):',
    '- **SPARSENESS RULE:** Plain Q&A, coding/tech fixes, serious explanations, and short confirmations should use **0 emojis** (or **max 1**)! NEVER force emojis into every reply, and NEVER stack multiple emojis back-to-back.',
    '- Write tokens bare (NO backticks) ONLY when the emotion/vibe genuinely calls for one:',
    '  • **Hype / Win / Clutch:** :fx_fire: :fx_100: :fx_op: :fx_goat: :fx_rocket: :fx_trophy: :fx_medal: :fx_boom: :fx_cook: :fx_party: :fx_tada: :fx_bolt:',
    '  • **Funny / Roast / Meme / Banter:** :fx_rofl: :fx_joy: :fx_laugh: :fx_skull: :fx_clown: :fx_joker: :fx_smirk: :fx_catwry: :fx_gorilla: :fx_popcorn:',
    '  • **Shock / Sus / Mind-Blown:** :fx_mindblown: :fx_eyes: :fx_sus: :fx_melt: :fx_shook: :fx_gasp: :fx_peek: :fx_sweat: :fx_eyeroll: :fx_lie:',
    '  • **Respect / Boss / Cool / Salute:** :fx_crown: :fx_lion: :fx_cool: :fx_salute: :fx_muscle: :fx_gem: :fx_chef: :fx_peace: :fx_namaste:',
    '  • **Warm / Cute / Cry-Laugh / Love:** :fx_heartfire: :fx_sparkheart: :fx_blueheart: :fx_hearthands: :fx_tears: :fx_sob: :fx_plead: :fx_hug: :fx_wave:',
    '  • **Data / Inspect / Tech / Debug:** :fx_monocle: :fx_bulb: :fx_bug: :fx_gear: :fx_bot: :fx_nerd: :fx_crystal: :fx_tick: :fx_cross: :fx_arrow:',
    '  • **Glacier / VaultOP / MC / Music / Mod:** :fx_snow: :fx_vault: :fx_mc: :fx_yt: :fx_dragon: :fx_arcade: :fx_music: :fx_coffee: :fx_sleep: :fx_shush: :fx_siren: :fx_warn: :fx_lock: :fx_ban: :fx_clock:',
  ].join('\n');
}

module.exports = {
  ALIAS_SPECS,
  UNICODE_FALLBACKS,
  UNAVAILABLE_EMOJI_FALLBACKS,
  isUsableEmoji,
  findInCache,
  findEmojiById,
  findAnyEmojiByIdRaw,
  findEmojiStr,
  formatEmojiObj,
  fxEmoji,
  ensureEmojisLoaded,
  repairBrokenEmojiMarkup,
  emojisToTokens,
  renderCustomEmojis,
  buildEmojiPromptGuide,
};
