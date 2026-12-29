'use strict';
const fs = require('fs');
const path = require('path');
const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const { atomicJson, readJson, redact } = require('./botSafety');
const { normalizeChannelLabel, detectDiscordBotCommand } = require('./publicIntelSync');

const MEMORY_FILE = path.join(__dirname, 'flex_ai_memory.json');
const CONVO_FILE = path.join(__dirname, 'flex_ai_conversations.json');
const REMINDERS_FILE = path.join(__dirname, 'flex_ai_reminders.json');
const CHANNELS_FILE = path.join(__dirname, 'flex_ai_channels.json');

let memoryDb = readJson(MEMORY_FILE, { users: {} });
let convoDb = readJson(CONVO_FILE, { threads: {} });
let reminderDb = readJson(REMINDERS_FILE, { items: [] });
let channelDb = readJson(CHANNELS_FILE, { logs: {}, mutedUntil: {}, publicPulse: [] });

let saveMemTimer = null;
let saveConvoTimer = null;
let saveChannelTimer = null;

function flushChannels() {
  clearTimeout(saveChannelTimer);
  saveChannelTimer = null;
  try { atomicJson(CHANNELS_FILE, channelDb); } catch {}
}

function scheduleChannelSave() {
  if (saveChannelTimer) return;
  saveChannelTimer = setTimeout(flushChannels, 2000);
  if (saveChannelTimer.unref) saveChannelTimer.unref();
}

function recordPersistentChannelMsg(channelId, authorName, content) {
  if (!channelId || !content) return;
  const clean = redact(String(content).replace(/\s+/g, ' ').trim()).slice(0, 260);
  if (!clean) return;
  channelDb.logs = channelDb.logs || {};
  const arr = channelDb.logs[channelId] || [];
  arr.push(`${authorName}: ${clean}`);
  if (arr.length > 14) arr.shift();
  channelDb.logs[channelId] = arr;
  scheduleChannelSave();
}

function getPersistentChannelMsgs(channelId) {
  return channelDb.logs?.[channelId] || [];
}

function formatPulseIst(ms) {
  try {
    return new Date(ms || Date.now()).toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    }) + ' IST';
  } catch {
    return '';
  }
}

const BOT_CMD_CH_RE = /^(?:bot[-_]?usages?|bot[-_]?cmds?|bot[-_]?commands?)$/i;

function isBotNoise(channelName, text) {
  const cleanCh = normalizeChannelLabel(channelName) || '';
  return BOT_CMD_CH_RE.test(cleanCh) || Boolean(detectDiscordBotCommand(text));
}

function observePublicMessage(authorOrMember, channelName, content, isStaff = false, ts = Date.now(), msgId = '') {
  const user = authorOrMember?.user || authorOrMember;
  if (!user || !user.id || user.bot) return false;
  const cleanText = redact(
    String(content || '')
      .replace(/<a?:([a-zA-Z0-9_]+):\d+>/g, ':$1:')
      .replace(/\s+/g, ' ')
      .trim()
  ).slice(0, 220);
  if (!cleanText || cleanText.length < 2 || /^\s*[!/]/.test(cleanText)) return false;

  const cleanCh = normalizeChannelLabel(channelName) || String(channelName || 'public').slice(0, 32);
  // Skip dedicated bot-command grind channels and pure bot commands (OwO Olb/Owc/Oz/Ob, pls, /tiers, !cmd)
  if (isBotNoise(cleanCh, cleanText)) {
    return false;
  }
  const displayName = authorOrMember?.displayName || user.globalName || user.username || 'Member';
  const ist = formatPulseIst(ts);

  // Dedupe check against rolling pulse
  channelDb.publicPulse = Array.isArray(channelDb.publicPulse) ? channelDb.publicPulse : [];
  const dupKey = msgId
    ? channelDb.publicPulse.some(p => p.id && p.id === msgId)
    : channelDb.publicPulse.some(p => p.userId === user.id && p.channel === cleanCh && Math.abs((p.ts || 0) - ts) < 3000 && p.text === cleanText);
  if (dupKey) return false;

  const rec = ensureUserRecord({ id: user.id, username: user.username, displayName });
  if (rec) {
    rec.publicStats = rec.publicStats || { msgCount: 0, isStaff: false, channels: {}, recentSnippets: [], lastAt: '' };
    rec.publicStats.msgCount = (rec.publicStats.msgCount || 0) + 1;
    rec.publicStats.isStaff = Boolean(isStaff || rec.publicStats.isStaff);
    rec.publicStats.lastAt = new Date(ts).toISOString();
    rec.publicStats.channels = rec.publicStats.channels || {};
    rec.publicStats.channels[cleanCh] = (rec.publicStats.channels[cleanCh] || 0) + 1;
    rec.publicStats.recentSnippets = rec.publicStats.recentSnippets || [];
    rec.publicStats.recentSnippets.push({ id: msgId || undefined, at: ist, channel: cleanCh, text: cleanText });
    if (rec.publicStats.recentSnippets.length > 6) rec.publicStats.recentSnippets.shift();
    scheduleMemorySave();
  }

  channelDb.publicPulse.push({
    id: msgId || undefined,
    ts,
    ist,
    channel: cleanCh,
    userId: user.id,
    displayName,
    username: user.username || 'user',
    isStaff: !!isStaff,
    text: cleanText,
  });

  // Sort chronologically and balance per channel so one busy room doesn't evict every other public room
  channelDb.publicPulse.sort((a, b) => (a.ts || 0) - (b.ts || 0));
  if (channelDb.publicPulse.length > 65) {
    const chCounts = new Map();
    const kept = [];
    for (let i = channelDb.publicPulse.length - 1; i >= 0; i--) {
      const item = channelDb.publicPulse[i];
      const n = (chCounts.get(item.channel) || 0) + 1;
      if (n <= 14 && kept.length < 55) {
        chCounts.set(item.channel, n);
        kept.push(item);
      }
    }
    kept.reverse();
    channelDb.publicPulse = kept;
  }
  scheduleChannelSave();
  return true;
}

function seedPublicPulse(entries = []) {
  if (!Array.isArray(entries) || !entries.length) return 0;
  let added = 0;
  for (const e of entries) {
    if (!e || !e.userId || !e.text) continue;
    const ok = observePublicMessage(
      { id: e.userId, username: e.username || 'user', displayName: e.displayName || 'Member', bot: false },
      e.channel || 'public',
      e.text,
      !!e.isStaff,
      e.ts || Date.now(),
      e.id || ''
    );
    if (ok) added++;
  }
  return added;
}

function getGuildBehaviorContext(query = '', targetIds = []) {
  const lower = String(query || '').toLowerCase();
  const wantsBehaviorOrPulse = (targetIds && targetIds.length > 0) ||
    /\b(?:behavior|behave|behaviour|attitude|vibe|mahol|mahaul|mood|chat|chats|chatting|active|activity|staff|member|members|toxic|friendly|fighting|ladai|kya\s*chal|chal\s*raha|kaun\s*kya|kar\s*raha|kaisa\s*hai|kaise\s*hain|overall|server\s*ka|community|event|events|announcement|announce|tournament|upcoming|recent|aane\s*wala|ane\s*wala|honey\s*wala|hone\s*wala|pichh?la|updates?|chill[- ]chat|leagues[- ]chat|teams[- ]changes|support)\b/i.test(lower);
  if (!wantsBehaviorOrPulse) return '';

  const sections = [];
  const rawPulse = Array.isArray(channelDb.publicPulse) ? channelDb.publicPulse : [];
  const pulse = rawPulse.filter(p => p && !isBotNoise(p.channel, p.text));
  if (pulse.length) {
    const recentPulse = pulse.slice(-22).map(p => `[${p.ist || ''} #${p.channel} ${p.displayName}${p.isStaff ? ' (Staff)' : ''}]: ${p.text}`);
    sections.push(`[RECENT PUBLIC CHAT PULSE (ALL PUBLIC CHANNELS — ZERO PRIVATE CHATS)]:\n${recentPulse.join('\n')}`);
  }

  const users = Object.values(memoryDb.users || {}).filter(u => u?.publicStats?.msgCount > 0);
  if (users.length) {
    const staffUsers = users.filter(u => u.publicStats?.isStaff).sort((a, b) => (b.publicStats?.msgCount || 0) - (a.publicStats?.msgCount || 0)).slice(0, 6);
    const regularUsers = users.filter(u => !u.publicStats?.isStaff).sort((a, b) => (b.publicStats?.msgCount || 0) - (a.publicStats?.msgCount || 0)).slice(0, 6);

    const fmtUserStat = u => {
      const chSummary = Object.entries(u.publicStats.channels || {})
        .filter(([c]) => !BOT_CMD_CH_RE.test(normalizeChannelLabel(c) || c))
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3)
        .map(([c, n]) => `#${c}(${n})`)
        .join(', ');
      const lastTwo = (u.publicStats.recentSnippets || [])
        .filter(s => !isBotNoise(s.channel, s.text))
        .slice(-2)
        .map(s => `[#${s.channel}] "${s.text.slice(0, 90)}"`)
        .join(' | ');
      return `- ${u.displayName} (@${u.username})${u.publicStats.isStaff ? ' [Staff]' : ' [Member]'}: ${u.publicStats.msgCount} public msgs (${chSummary || 'public'})${lastTwo ? ` — Recent: ${lastTwo}` : ''}`;
    };

    const summaryLines = [];
    if (staffUsers.length) summaryLines.push('Staff Public Activity:\n' + staffUsers.map(fmtUserStat).join('\n'));
    if (regularUsers.length) summaryLines.push('Top Active Members:\n' + regularUsers.map(fmtUserStat).join('\n'));
    if (summaryLines.length) {
      sections.push(`[OBSERVED STAFF & MEMBER PUBLIC BEHAVIOR SUMMARY]:\n${summaryLines.join('\n')}`);
    }
  }

  if (Array.isArray(targetIds) && targetIds.length) {
    const detailLines = [];
    for (const id of targetIds.slice(0, 4)) {
      const u = memoryDb.users?.[id];
      const cleanSnips = (u?.publicStats?.recentSnippets || []).filter(s => !isBotNoise(s.channel, s.text));
      if (!cleanSnips.length) continue;
      const snips = cleanSnips.slice(-5).map(s => `[${s.at} #${s.channel}] "${s.text}"`).join(' ; ');
      detailLines.push(`- ${u.displayName} (@${u.username}, ${u.publicStats.isStaff ? 'Staff' : 'Member'}, ${u.publicStats.msgCount} public msgs): ${snips}`);
    }
    if (detailLines.length) {
      sections.push(`[TARGET MEMBER OBSERVED PUBLIC BEHAVIOR DETAILS]:\n${detailLines.join('\n')}`);
    }
  }

  return sections.join('\n\n');
}

function muteChannel(channelId, minutes = 15) {
  channelDb.mutedUntil = channelDb.mutedUntil || {};
  channelDb.mutedUntil[channelId] = Date.now() + Math.max(1, Math.min(240, minutes)) * 60000;
  flushChannels();
  return channelDb.mutedUntil[channelId];
}

function unmuteChannel(channelId) {
  if (channelDb.mutedUntil?.[channelId]) {
    delete channelDb.mutedUntil[channelId];
    flushChannels();
    return true;
  }
  return false;
}

function isChannelMuted(channelId) {
  const until = channelDb.mutedUntil?.[channelId] || 0;
  if (!until) return false;
  if (Date.now() > until) {
    delete channelDb.mutedUntil[channelId];
    scheduleChannelSave();
    return false;
  }
  return true;
}

function getTopActiveUsers(limit = 10) {
  const list = Object.values(memoryDb.users || {});
  list.sort((a, b) => (b.messageCount || 0) - (a.messageCount || 0));
  return list.slice(0, limit);
}

function buildLeaderboardEmbed(guild) {
  const top = getTopActiveUsers(10);
  const medals = ['🥇', '🥈', '🥉'];
  const desc = top.length
    ? top.map((u, i) => `${medals[i] || `**#${i + 1}**`} <@${u.id}> (\`${u.username}\`) — **${u.messageCount || 0}** chats`).join('\n')
    : '*Abhi chats start hui hain — baat karo to rank up hoga!*';
  return {
    embeds: [
      new EmbedBuilder()
        .setColor('#00E5FF')
        .setTitle(`🏆 ${guild?.name || "VaultOp's Glacier"} • Flex AI Top Companions`)
        .setDescription(desc)
        .setFooter({ text: 'Flex AI Ultra Memory • Leaderboard persists across restarts' })
        .setTimestamp(),
    ],
  };
}

function flushMemory() {
  clearTimeout(saveMemTimer);
  saveMemTimer = null;
  try { atomicJson(MEMORY_FILE, memoryDb); } catch {}
}

function scheduleMemorySave() {
  if (saveMemTimer) return;
  saveMemTimer = setTimeout(flushMemory, 1500);
  if (saveMemTimer.unref) saveMemTimer.unref();
}

function flushConversations() {
  clearTimeout(saveConvoTimer);
  saveConvoTimer = null;
  try { atomicJson(CONVO_FILE, convoDb); } catch {}
}

function scheduleConvoSave() {
  if (saveConvoTimer) return;
  saveConvoTimer = setTimeout(flushConversations, 1500);
  if (saveConvoTimer.unref) saveConvoTimer.unref();
}

function ensureUserRecord(user) {
  const id = typeof user === 'string' ? user : user?.id;
  if (!id) return null;
  memoryDb.users = memoryDb.users || {};
  const existing = memoryDb.users[id];
  const now = new Date().toISOString();
  if (!existing) {
    memoryDb.users[id] = {
      id,
      username: user.username || 'unknown',
      displayName: user.displayName || user.globalName || user.username || 'Member',
      firstSeenAt: now,
      lastSeenAt: now,
      messageCount: 0,
      facts: [],
      explicitNotes: [],
      recentTopics: [],
      warnings: [],
    };
  }
  const rec = memoryDb.users[id];
  if (typeof user === 'object' && user) {
    if (user.username) rec.username = user.username;
    if (user.displayName || user.globalName) rec.displayName = user.displayName || user.globalName;
  }
  return rec;
}

function touchUserInteraction(user, channelId) {
  const rec = ensureUserRecord(user);
  if (!rec) return null;
  rec.lastSeenAt = new Date().toISOString();
  rec.lastChannelId = channelId || rec.lastChannelId || null;
  rec.messageCount = (rec.messageCount || 0) + 1;
  scheduleMemorySave();
  return rec;
}

function normalizeFact(text) {
  return redact(String(text || '').replace(/\s+/g, ' ').trim()).slice(0, 140);
}

function isDuplicateFact(list, candidate) {
  const norm = candidate.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!norm || norm.length < 3) return true;
  return list.some(item => {
    const a = String(item).toLowerCase().replace(/[^a-z0-9]/g, '');
    return a === norm || (a.length > 8 && norm.length > 8 && (a.includes(norm) || norm.includes(a)));
  });
}

function addUserFact(userId, fact) {
  const rec = ensureUserRecord(userId);
  const clean = normalizeFact(fact);
  if (!rec || !clean || clean.length < 4) return false;
  rec.facts = rec.facts || [];
  if (isDuplicateFact(rec.facts, clean) || isDuplicateFact(rec.explicitNotes || [], clean)) return false;
  rec.facts.push(clean);
  if (rec.facts.length > 18) rec.facts.shift();
  scheduleMemorySave();
  return true;
}

function addExplicitNote(user, note) {
  const rec = ensureUserRecord(user);
  const clean = normalizeFact(note);
  if (!rec || !clean || clean.length < 3) return false;
  rec.explicitNotes = rec.explicitNotes || [];
  if (isDuplicateFact(rec.explicitNotes, clean)) return false;
  rec.explicitNotes.push(clean);
  if (rec.explicitNotes.length > 12) rec.explicitNotes.shift();
  flushMemory();
  return true;
}

function forgetUserMemory(userId, queryText) {
  const rec = memoryDb.users?.[userId];
  if (!rec) return 0;
  const q = String(queryText || '').toLowerCase().trim();
  if (!q) return 0;
  let removed = 0;
  const filterFn = item => {
    const hit = String(item).toLowerCase().includes(q);
    if (hit) removed++;
    return !hit;
  };
  rec.explicitNotes = (rec.explicitNotes || []).filter(filterFn);
  rec.facts = (rec.facts || []).filter(filterFn);
  rec.recentTopics = (rec.recentTopics || []).filter(t => !String(t.summary || '').toLowerCase().includes(q));
  if (removed > 0) flushMemory();
  return removed;
}

function clearUserMemory(userId) {
  const rec = memoryDb.users?.[userId];
  if (!rec) return false;
  rec.facts = [];
  rec.explicitNotes = [];
  rec.recentTopics = [];
  flushMemory();
  // Also clear conversation threads for this user
  const suffix = `:${userId}`;
  if (convoDb.threads) {
    for (const k of Object.keys(convoDb.threads)) {
      if (k.endsWith(suffix)) delete convoDb.threads[k];
    }
    flushConversations();
  }
  return true;
}

function recordTopicSummary(user, channelName, userMsg, botReply) {
  const rec = ensureUserRecord(user);
  if (!rec) return;
  const cleanQ = redact(String(userMsg || '').replace(/<@!?\d+>/g, '').replace(/\s+/g, ' ').trim()).slice(0, 95);
  const cleanA = redact(String(botReply || '').replace(/\s+/g, ' ').trim()).slice(0, 95);
  if (!cleanQ) return;
  const whenIst = new Date().toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
  rec.recentTopics = rec.recentTopics || [];
  rec.recentTopics.push({
    at: whenIst,
    ts: Date.now(),
    channel: channelName || 'chat',
    asked: cleanQ,
    replied: cleanA,
  });
  if (rec.recentTopics.length > 8) rec.recentTopics.shift();
  scheduleMemorySave();
}

function addWarning(targetUser, modId, reason) {
  const rec = ensureUserRecord(targetUser);
  if (!rec) return null;
  rec.warnings = rec.warnings || [];
  const item = {
    id: `W${Date.now().toString(36).toUpperCase().slice(-5)}`,
    at: new Date().toISOString(),
    by: modId,
    reason: redact(String(reason || 'No reason provided').trim()).slice(0, 200),
  };
  rec.warnings.push(item);
  if (rec.warnings.length > 25) rec.warnings.shift();
  flushMemory();
  return { warning: item, total: rec.warnings.length };
}

function getWarnings(userId) {
  return memoryDb.users?.[userId]?.warnings || [];
}

function clearWarnings(userId) {
  const rec = memoryDb.users?.[userId];
  if (!rec) return 0;
  const n = (rec.warnings || []).length;
  rec.warnings = [];
  flushMemory();
  return n;
}

function getConversationHistory(historyKey) {
  convoDb.threads = convoDb.threads || {};
  const entry = convoDb.threads[historyKey];
  if (!entry || !Array.isArray(entry.turns)) return [];
  // Keep persistent memory for 14 days so Flex AI remembers conversations across restarts & days
  if (Date.now() - (entry.updatedAt || 0) > 14 * 24 * 60 * 60 * 1000) {
    delete convoDb.threads[historyKey];
    scheduleConvoSave();
    return [];
  }
  const sliced = entry.turns.slice(-12);
  while (sliced.length && sliced[0].role !== 'user') sliced.shift();
  return sliced;
}

function saveConversationHistory(historyKey, turns) {
  convoDb.threads = convoDb.threads || {};
  const trimmed = (turns || []).slice(-12).map(t => ({
    role: t.role,
    text: String(t.parts?.[0]?.text || t.text || '').slice(0, 700),
  })).filter(t => t.text);
  delete convoDb.threads[historyKey];
  convoDb.threads[historyKey] = {
    updatedAt: Date.now(),
    turns: trimmed.map(t => ({ role: t.role, parts: [{ text: t.text }] })),
  };
  const keys = Object.keys(convoDb.threads);
  if (keys.length > 200) {
    for (const k of keys.slice(0, keys.length - 180)) delete convoDb.threads[k];
  }
  scheduleConvoSave();
}

function getMemoryPromptContext(userId) {
  const rec = memoryDb.users?.[userId];
  if (!rec) return '';
  const parts = [`[LONG-TERM MEMORY FOR THIS USER (${rec.displayName}, @${rec.username})]:`];
  parts.push(`- Conversations so far: ${rec.messageCount || 0} messages | First met: ${String(rec.firstSeenAt || '').slice(0, 10)}`);
  if (rec.explicitNotes?.length) {
    parts.push(`- Pinned User Memories: ${rec.explicitNotes.map(n => `"${n}"`).join(' ; ')}`);
  }
  if (rec.facts?.length) {
    parts.push(`- Known User Facts & Vibes: ${rec.facts.slice(-12).map(f => `"${f}"`).join(' ; ')}`);
  }
  if (rec.recentTopics?.length) {
    const recent = rec.recentTopics.slice(-5).map(t => `[${t.at} in #${t.channel}] User: "${t.asked}" -> Flex: "${t.replied}"`).join(' | ');
    parts.push(`- Recent Past Conversations (cross-channel): ${recent}`);
  }
  if (rec.warnings?.length) {
    parts.push(`- Active Server Warnings: ${rec.warnings.length}`);
  }
  return parts.join('\n');
}

function buildMemoryCard(user, targetUser = user, includeWarnings = false) {
  const rec = memoryDb.users?.[targetUser.id];
  const notes = rec?.explicitNotes || [];
  const facts = rec?.facts || [];
  const topics = rec?.recentTopics || [];
  const warns = rec?.warnings || [];

  const desc = [
    `**User:** <@${targetUser.id}> (\`${targetUser.username}\`)`,
    `**Messages Remembered:** \`${rec?.messageCount || 0}\` • **First Met:** \`${rec?.firstSeenAt ? rec.firstSeenAt.slice(0, 10) : 'Today'}\``,
    '',
    `📌 **Pinned Memories:**`,
    notes.length ? notes.map((n, i) => `> **${i + 1}.** ${n}`).join('\n') : '*None yet — say `remember that <anything>` anytime!*',
    '',
    `🧠 **Learned Facts & Preferences:**`,
    facts.length ? facts.slice(-10).map(f => `• ${f}`).join('\n') : '*Chat more with Flex AI to build memory!*',
    '',
    `💬 **Recent Past Topics:**`,
    topics.length ? topics.slice(-4).map(t => `• \`${t.at}\` (#${t.channel}): *${t.asked.slice(0, 60)}*`).join('\n') : '*No prior topics stored yet*',
    ...((includeWarnings && warns.length) ? ['', `⚠️ **Warnings (Staff View):** \`${warns.length}\``] : []),
  ].join('\n');

  const embed = new EmbedBuilder()
    .setColor('#00E5FF')
    .setAuthor({
      name: `🧠 Flex AI Long-Term Memory • ${rec?.displayName || targetUser.username}`,
      iconURL: typeof targetUser.displayAvatarURL === 'function' ? targetUser.displayAvatarURL({ size: 256 }) : null,
    })
    .setDescription(desc.slice(0, 3900))
    .setFooter({ text: 'Persistent across restarts • Say "forget <word>" or click Clear' })
    .setTimestamp();

  const components = targetUser.id === user.id ? [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`mem_clear:${user.id}`).setLabel('Clear My Memory').setEmoji('🗑️').setStyle(ButtonStyle.Danger)
    ),
  ] : [];

  return { embeds: [embed], components };
}

// --- Persistent Reminders ---
function parseDurationMs(text) {
  const m = String(text || '').match(/(\d+(?:\.\d+)?)\s*(s|sec|secs|second|seconds|m|min|mins|minute|minutes|h|hr|hrs|hour|hours|d|day|days)\b/i);
  if (!m) return null;
  const val = parseFloat(m[1]);
  const unit = m[2].toLowerCase();
  if (unit.startsWith('s')) return Math.round(val * 1000);
  if (unit.startsWith('m')) return Math.round(val * 60 * 1000);
  if (unit.startsWith('h')) return Math.round(val * 3600 * 1000);
  if (unit.startsWith('d')) return Math.round(val * 86400 * 1000);
  return null;
}

function addReminder(guildId, channelId, userId, dueAtMs, text) {
  reminderDb.items = reminderDb.items || [];
  const item = {
    id: `R${Date.now().toString(36)}`,
    guildId,
    channelId,
    userId,
    dueAt: dueAtMs,
    text: redact(String(text || 'Reminder!').trim()).slice(0, 300),
    createdAt: Date.now(),
  };
  reminderDb.items.push(item);
  if (reminderDb.items.length > 250) reminderDb.items.shift();
  atomicJson(REMINDERS_FILE, reminderDb);
  return item;
}

let reminderTimer = null;
function startReminderLoop(client) {
  if (reminderTimer) return;
  reminderTimer = setInterval(async () => {
    try {
      const items = reminderDb.items || [];
      if (!items.length) return;
      const now = Date.now();
      const due = items.filter(r => r.dueAt <= now);
      if (!due.length) return;
      reminderDb.items = items.filter(r => r.dueAt > now);
      atomicJson(REMINDERS_FILE, reminderDb);

      for (const r of due) {
        try {
          const ch = client.channels.cache.get(r.channelId) || await client.channels.fetch(r.channelId).catch(() => null);
          const msgContent = `⏰ **Reminder for <@${r.userId}>:** ${r.text}`;
          if (ch && typeof ch.send === 'function') {
            await ch.send({ content: msgContent, allowedMentions: { users: [r.userId] } }).catch(() => {});
          } else {
            const u = await client.users.fetch(r.userId).catch(() => null);
            if (u) await u.send(msgContent).catch(() => {});
          }
        } catch {}
      }
    } catch {}
  }, 12000);
  if (reminderTimer.unref) reminderTimer.unref();
}

module.exports = {
  ensureUserRecord,
  touchUserInteraction,
  addUserFact,
  addExplicitNote,
  forgetUserMemory,
  clearUserMemory,
  recordTopicSummary,
  addWarning,
  getWarnings,
  clearWarnings,
  getConversationHistory,
  saveConversationHistory,
  getMemoryPromptContext,
  buildMemoryCard,
  parseDurationMs,
  addReminder,
  startReminderLoop,
  flushMemory,
  flushChannels,
  recordPersistentChannelMsg,
  getPersistentChannelMsgs,
  observePublicMessage,
  seedPublicPulse,
  getGuildBehaviorContext,
  muteChannel,
  unmuteChannel,
  isChannelMuted,
  getTopActiveUsers,
  buildLeaderboardEmbed,
};
