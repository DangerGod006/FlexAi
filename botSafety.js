const fs = require('fs');
const { disrespectfulReply } = require('./respectRules');

function explicitMention(message, botId) {
  return !!botId && new RegExp(`<@!?${botId}>`).test(message?.content || '');
}

function hasAudioAttachment(message) {
  try {
    if (message?.flags?.has?.(8192)) return true; // MessageFlags.IsVoiceMessage (1 << 13)
  } catch {}
  const atts = message?.attachments;
  if (!atts || typeof atts.values !== 'function') return false;
  for (const a of atts.values()) {
    const ct = String(a?.contentType || '').toLowerCase();
    const name = String(a?.name || '').toLowerCase();
    if (/^(?:audio\/|application\/ogg)/.test(ct) || /\.(?:ogg|opus|mp3|wav|m4a|aac|flac|webm)$/.test(name)) {
      return true;
    }
  }
  return false;
}

async function resolveBotReplyTrigger(message, client) {
  const botId = client?.user?.id;
  if (!botId) return false;
  if (explicitMention(message, botId)) return true;
  if (message?.mentions?.users?.has?.(botId)) return true;
  if (message?.mentions?.repliedUser?.id === botId) return true;
  if (message?.reference?.messageId && hasAudioAttachment(message) && typeof message?.channel?.messages?.fetch === 'function') {
    const ref = await message.channel.messages.fetch(message.reference.messageId).catch(() => null);
    if (ref?.author?.id === botId) return true;
  }
  return false;
}

function isAiChatChannel(message) {
  const ids = (process.env.FLEX_AI_CHAT_IDS || '1584462230651543578').split(',').map(s => s.trim()).filter(Boolean);
  const name = message?.channel?.name || '';
  return ids.includes(message?.channel?.id) || /ai[-_ ]?chat|ᴀɪ-ᴄʜᴀᴛ/i.test(name);
}

function atomicJson(file, value) {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

function readJson(file, fallback = {}) {
  try {
    return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : fallback;
  } catch {
    return fallback;
  }
}

function redact(text) {
  return String(text || '')
    .replace(/\b(?:ptla_|ptlc_|gsk_|sk-)[A-Za-z0-9_-]+/g, '[secret removed]')
    .replace(/AIza[A-Za-z0-9_-]{30,}|[A-Za-z0-9_-]{20,30}\.[A-Za-z0-9_-]{6}\.[A-Za-z0-9_-]{20,}/g, '[secret removed]')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[email removed]');
}

function safeAiReply(text, incomingText = '', replyToLeader = false) {
  const value = redact(text);
  if (disrespectfulReply(value, incomingText, replyToLeader)) {
    return 'Oye sambhal ke bol! **DANGERxDEV** (Server Leadz) aur **Vault_OP** (Owner) is community ki shaan hain — unke khilaf bakwas bilkul nahi chalegi. Respect mein reh! 🛡️';
  }
  return value;
}

function withTimeout(promise, ms, fallback = null) {
  let timer;
  return Promise.race([
    Promise.resolve(promise).catch(() => fallback),
    new Promise(resolve => {
      timer = setTimeout(() => resolve(fallback), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

module.exports = {
  explicitMention,
  hasAudioAttachment,
  resolveBotReplyTrigger,
  isAiChatChannel,
  atomicJson,
  readJson,
  redact,
  safeAiReply,
  withTimeout,
};
