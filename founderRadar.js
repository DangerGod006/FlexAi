'use strict';
const path = require('path');
const { EmbedBuilder } = require('discord.js');
const { FOUNDER_ID, hasLeadershipTaunt, normalize } = require('./respectRules');
const { atomicJson, readJson, redact } = require('./botSafety');
const { emojisToTokens } = require('./emojiHelper');

const RADAR_FILE = path.join(__dirname, 'founder-radar.json');
const MAX_STORED_ALERTS = 15;
const INSTANT_CHANNEL_COOLDOWN_MS = 25000;
const CASUAL_CHANNEL_COOLDOWN_MS = 75000;
const BATCH_FLUSH_DELAY_MS = 12000;

const lastInstantSentAt = new Map();
const pendingBatches = new Map();
let cachedState = null;

function loadState() {
  if (cachedState) return cachedState;
  const loaded = readJson(RADAR_FILE, {});
  cachedState = {
    enabled: loaded.enabled !== false,
    recentAlerts: Array.isArray(loaded.recentAlerts) ? loaded.recentAlerts.slice(-MAX_STORED_ALERTS) : [],
  };
  return cachedState;
}

function saveState() {
  try {
    atomicJson(RADAR_FILE, loadState());
  } catch (err) {
    console.warn('[FOUNDER RADAR SAVE]:', err.message);
  }
}

function isFounderRadarEnabled() {
  return loadState().enabled !== false;
}

function setFounderRadarEnabled(enabled) {
  const st = loadState();
  st.enabled = Boolean(enabled);
  saveState();
  return st.enabled;
}

function getRecentFounderAlerts(limit = 6) {
  const st = loadState();
  return st.recentAlerts.slice(-limit);
}

function buildFounderRadarPromptContext() {
  const alerts = getRecentFounderAlerts(5);
  if (!alerts.length) return '';
  const lines = alerts.map(a => {
    const agoMin = Math.max(0, Math.round((Date.now() - (a.ts || Date.now())) / 60000));
    return `- [${agoMin}m ago | #${a.channelName} | ${a.category}] ${a.authorLabel} (@${a.username}): "${a.snippet}"`;
  });
  return `[RECENT FOUNDER RADAR ALERTS SENT TO DANGERxDEV]:\n${lines.join('\n')}`;
}

function classifyFounderMention(message, { refMsg = null, moderated = false } = {}) {
  if (!message?.guild || message.author?.bot || message.webhookId) return null;
  if (message.author.id === FOUNDER_ID) return null;

  const raw = String(message.content || '').trim();
  const embedSummary = Array.isArray(message.embeds) && message.embeds.length
    ? [message.embeds[0].title, message.embeds[0].description].filter(Boolean).join(' ')
    : '';
  const combinedRaw = [raw, embedSummary].filter(Boolean).join(' ').trim();
  if (!combinedRaw && !(message.attachments?.size > 0)) return null;

  const val = normalize(combinedRaw);
  const directMentionRe = new RegExp(`<@!?${FOUNDER_ID}>`);
  const isDirectPing = Boolean(message.mentions?.users?.has?.(FOUNDER_ID) || directMentionRe.test(combinedRaw));
  const isReplyToFounder = Boolean(message.mentions?.repliedUser?.id === FOUNDER_ID || refMsg?.author?.id === FOUNDER_ID);

  // Explicit references to DANGERxDEV / Server Leadz (excluding unrelated English idioms like "stranger danger")
  const cleanedIdioms = val
    .replace(/\b(?:stranger|public|mortal|extreme|grave|real|immediate)\s+danger\b/g, '')
    .replace(/\b(?:in|out\s+of|no|any|from)\s+danger\b/g, '')
    .replace(/\bdanger\s+(?:zone|level|sign|ahead)\b/g, '');

  const talksAboutFounder =
    /\b(?:danger\s*x\s*dev|danger_?xd|dnager|server\s*leadz)\b/i.test(val) ||
    /\bdanger\s*(?:bhai|bro|bhaiya|sir|op|ji|boss|dev|leadz|leader|admin|mod)\b/i.test(val) ||
    /(?:^|[^a-z0-9_])danger(?=$|[^a-z0-9_])/i.test(cleanedIdioms);

  if (!isDirectPing && !isReplyToFounder && !talksAboutFounder) {
    return null;
  }

  const isImportantWork = /\b(?:important|imp|urgent|kaam|work|help|madad|issue|problem|bug|error|down|offline|crash|hack|scam|fraud|report|complaint|ban|unban|mute|ticket|pay|payment|upi|money|prize|bulao|online\s*aao|jaldi|plz|please\s+(?:fix|check|help|come|aao)|fix|check\s*kar|dekh(?:o|na))\b/i.test(val);
  const isAbuseOrTaunt = Boolean(moderated || hasLeadershipTaunt(combinedRaw, isReplyToFounder));

  let category = 'Talking About You';
  let emoji = '💬';
  let color = '#00E5FF';
  let priority = 'casual';

  if (isAbuseOrTaunt) {
    category = moderated ? 'Abuse Blocked (Respect Shield)' : 'Talk / Taunt About You';
    emoji = '🛡️';
    color = '#FF3B30';
    priority = 'urgent';
  } else if (isDirectPing && isImportantWork) {
    category = 'Urgent Ping / Important Work';
    emoji = '🚨';
    color = '#FF3B30';
    priority = 'urgent';
  } else if (isDirectPing) {
    category = 'Direct Ping';
    emoji = '🔔';
    color = '#FFB020';
    priority = 'urgent';
  } else if (isReplyToFounder) {
    category = isImportantWork ? 'Important Reply To You' : 'Replied To You';
    emoji = isImportantWork ? '🚨' : '↩️';
    color = isImportantWork ? '#FF3B30' : '#FFB020';
    priority = 'urgent';
  } else if (isImportantWork) {
    category = 'Important Kaam / Asking For You';
    emoji = '🚨';
    color = '#FFB020';
    priority = 'urgent';
  }

  const displayContent = emojisToTokens(redact(combinedRaw || '[attachment/media]'))
    .replace(directMentionRe, '@DANGERxDEV')
    .replace(/\s+/g, ' ')
    .trim();

  return {
    priority,
    category,
    emoji,
    color,
    isDirectPing,
    isReplyToFounder,
    isImportantWork,
    isAbuseOrTaunt,
    moderated: Boolean(moderated),
    displayContent,
  };
}

function recordAlertHistory(entry) {
  const st = loadState();
  st.recentAlerts.push(entry);
  if (st.recentAlerts.length > MAX_STORED_ALERTS) {
    st.recentAlerts = st.recentAlerts.slice(-MAX_STORED_ALERTS);
  }
  saveState();
}

async function sendAlertDm(client, embed) {
  try {
    const user = await client.users.fetch(FOUNDER_ID).catch(() => null);
    if (!user) return false;
    await user.send({ embeds: [embed] });
    return true;
  } catch (err) {
    console.warn('[FOUNDER RADAR DM ERROR]:', err?.message || err);
    return false;
  }
}

async function flushBatchedChannel(channelId, client) {
  const batch = pendingBatches.get(channelId);
  if (!batch) return;
  pendingBatches.delete(channelId);
  if (batch.timer) clearTimeout(batch.timer);
  if (!batch.items.length || !isFounderRadarEnabled()) return;

  lastInstantSentAt.set(channelId, Date.now());
  const first = batch.items[0];
  const lines = batch.items.slice(0, 6).map(it =>
    `• ${it.emoji} **${it.authorLabel}** (<t:${Math.floor(it.ts / 1000)}:R>): ${it.snippet.slice(0, 220)}${it.moderated ? ' *(Auto-Deleted)*' : ''}`
  );
  if (batch.items.length > 6) {
    lines.push(`• *...aur ${batch.items.length - 6} more message(s)*`);
  }

  const emb = new EmbedBuilder()
    .setColor(first.color || '#00E5FF')
    .setTitle(`📬 ${batch.items.length} Updates About You in #${first.channelName}`)
    .setDescription(`${lines.join('\n')}\n\n🔗 [Jump to Latest Message](${batch.items[batch.items.length - 1].jumpUrl})`)
    .setFooter({ text: 'Flex AI Founder Radar • Use "radar off" in DM to pause' })
    .setTimestamp();

  await sendAlertDm(client, emb);
}

async function observeGuildMessage(message, client, { moderated = false, recentContextLines = [] } = {}) {
  if (!isFounderRadarEnabled()) return false;
  if (!message?.guild || message.author?.bot || message.author?.id === FOUNDER_ID) return false;

  let refMsg = null;
  if (message.reference?.messageId && !message.mentions?.repliedUser && typeof message.channel?.messages?.fetch === 'function') {
    refMsg = await message.channel.messages.fetch(message.reference.messageId).catch(() => null);
  }

  const match = classifyFounderMention(message, { refMsg, moderated });
  if (!match) return false;

  const chId = message.channel.id;
  const chName = message.channel.name || 'server-chat';
  const authorLabel = message.member?.displayName || message.author.globalName || message.author.username || 'User';
  const jumpUrl = `https://discord.com/channels/${message.guild.id}/${chId}/${message.id}`;
  const snippet = match.displayContent.slice(0, 950) || '[Attachment]';
  const now = Date.now();

  recordAlertHistory({
    ts: now,
    channelId: chId,
    channelName: chName,
    authorId: message.author.id,
    authorLabel,
    username: message.author.username,
    category: match.category,
    snippet: snippet.slice(0, 260),
    jumpUrl,
  });

  const cooldownMs = match.priority === 'urgent' ? INSTANT_CHANNEL_COOLDOWN_MS : CASUAL_CHANNEL_COOLDOWN_MS;
  const lastAt = lastInstantSentAt.get(chId) || 0;

  if (now - lastAt < cooldownMs) {
    let batch = pendingBatches.get(chId);
    if (!batch) {
      batch = {
        items: [],
        timer: setTimeout(() => flushBatchedChannel(chId, client).catch(() => {}), BATCH_FLUSH_DELAY_MS),
      };
      pendingBatches.set(chId, batch);
    }
    batch.items.push({
      ts: now,
      channelName: chName,
      authorLabel,
      emoji: match.emoji,
      color: match.color,
      snippet,
      jumpUrl,
      moderated: match.moderated,
    });
    return true;
  }

  lastInstantSentAt.set(chId, now);
  const ctxLines = (recentContextLines || [])
    .filter(Boolean)
    .slice(-3)
    .map(l => `> ${String(l).slice(0, 160)}`);

  const descParts = [
    `**From:** ${authorLabel} (<@${message.author.id}> \`@${message.author.username}\`)`,
    `**Channel:** <#${chId}> (\`#${chName}\`) • <t:${Math.floor(now / 1000)}:R>`,
    '',
    `**Message:**\n\`\`\`${snippet.replace(/```/g, "'''").slice(0, 850)}\`\`\``,
  ];
  if (match.moderated) {
    descParts.push('🛡️ **Respect Shield:** Auto-deleted message & timed out member for `2m`.');
  }
  if (ctxLines.length) {
    descParts.push(`\n**Recent Chat Context:**\n${ctxLines.join('\n')}`);
  }
  descParts.push(`\n🔗 [Jump to Message in Server](${jumpUrl})`);

  const emb = new EmbedBuilder()
    .setColor(match.color)
    .setTitle(`${match.emoji} ${match.category} — #${chName}`)
    .setDescription(descParts.join('\n'))
    .setFooter({ text: 'Flex AI Founder Radar • Reply anytime or say "radar off" in DM' })
    .setTimestamp();

  return await sendAlertDm(client, emb);
}

async function handleFounderDmControl(message) {
  if (!message || message.guild || message.author?.id !== FOUNDER_ID) return false;
  const raw = String(message.content || '').trim();
  const m = raw.match(/^(?:founder\s+)?(?:dm\s+)?(?:alerts?|radar|notify)\s+(on|off|enable|disable|status|check)$/i);
  if (!m) return false;

  const cmd = m[1].toLowerCase();
  if (cmd === 'off' || cmd === 'disable') {
    setFounderRadarEnabled(false);
    await message.reply('🔕 **Founder Radar OFF** — pings, urgent kaam & mentions ke DM alerts pause kar diye. Resume karne ke liye `radar on` likho.').catch(() => {});
    return true;
  }
  if (cmd === 'on' || cmd === 'enable') {
    setFounderRadarEnabled(true);
    await message.reply('🔔 **Founder Radar ON** — ab jab bhi koi server me aapko ping karega, urgent kaam bolega, ya aapke baare me baat karega, turant DM me inform karunga!').catch(() => {});
    return true;
  }
  const st = loadState();
  await message.reply(`📡 **Founder Radar Status:** ${st.enabled ? '🟢 **ON**' : '🔴 **OFF**'} • Stored recent alerts: \`${st.recentAlerts.length}\``).catch(() => {});
  return true;
}

module.exports = {
  isFounderRadarEnabled,
  setFounderRadarEnabled,
  getRecentFounderAlerts,
  buildFounderRadarPromptContext,
  classifyFounderMention,
  observeGuildMessage,
  handleFounderDmControl,
};
