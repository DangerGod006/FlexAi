'use strict';
const {
  EmbedBuilder,
  PermissionsBitField,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require('discord.js');
const { FOUNDER_ID, VAULT_OWNER_ID } = require('./respectRules');
const { canControlMusic } = require('./musicPermissions');
const musicSources = require('./musicSources');
const { getQueue, createQueue, enqueueQueryTracks, getGuildMusicState, saveGuildMusicState } = require('./musicManager');
const { fetchSongLyrics } = require('./techTools');
const userMemory = require('./userMemory');
const { fxEmoji } = require('./emojiHelper');
const ann = require('./announcementHelper');
const founderRadar = require('./founderRadar');

const pendingDestructive = new Map();
const recentUserBursts = new Map();
const recentPlayfulTimeouts = new Map();

function normalizeSpamText(text) {
  return String(text || '').toLowerCase().replace(/<@!?\d+>/g, '').replace(/\s+/g, ' ').trim();
}

function recordUserBurst(guildId, channelId, userId, text) {
  if (!guildId || !channelId || !userId) return { sameCount: 0, burstCount: 0, norm: '' };
  const key = `${guildId}:${channelId}:${userId}`;
  const now = Date.now();
  const norm = normalizeSpamText(text);
  const arr = (recentUserBursts.get(key) || []).filter(item => now - item.at < 90_000);
  arr.push({ at: now, norm });
  if (arr.length > 12) arr.shift();
  recentUserBursts.delete(key);
  recentUserBursts.set(key, arr);
  if (recentUserBursts.size > 350) recentUserBursts.delete(recentUserBursts.keys().next().value);

  const sameCount = norm ? arr.filter(x => x.norm === norm).length : 0;
  const burstCount = arr.filter(x => now - x.at < 25_000).length;
  return { sameCount, burstCount, norm };
}

function getUserSpamMetrics(guildId, channelId, userId) {
  if (!guildId || !channelId || !userId) return { sameCount: 0, burstCount: 0, norm: '' };
  const arr = (recentUserBursts.get(`${guildId}:${channelId}:${userId}`) || []).filter(item => Date.now() - item.at < 90_000);
  if (!arr.length) return { sameCount: 0, burstCount: 0, norm: '' };
  const lastNorm = arr[arr.length - 1].norm;
  const now = Date.now();
  return {
    sameCount: lastNorm ? arr.filter(x => x.norm === lastNorm).length : 0,
    burstCount: arr.filter(x => now - x.at < 25_000).length,
    norm: lastNorm,
  };
}

async function executePlayfulSpamTimeout(guild, targetMember, durationMs = 60_000, reason = 'Playful anti-spam / repeat flood') {
  if (!guild || !targetMember) return { ok: false, silentSuccess: true };
  if (isProtectedUser(guild, targetMember.id)) return { ok: false, silentSuccess: true };
  if (hasChannelPerm(targetMember, null, PermissionsBitField.Flags.ModerateMembers, guild)) {
    return { ok: false, silentSuccess: true };
  }
  const me = guild.members.me;
  if (me && targetMember.roles?.highest?.position >= me.roles?.highest?.position) {
    return { ok: false, silentSuccess: true };
  }
  if (!targetMember.moderatable) return { ok: false, silentSuccess: true };

  const cdKey = `${guild.id}:${targetMember.id}`;
  const lastCd = recentPlayfulTimeouts.get(cdKey) || 0;
  if (Date.now() - lastCd < 90_000) return { ok: false, silentSuccess: true };

  // Strictly clamp playful anti-spam timeout to 1-2 minutes (60s - 120s)
  const clampedMs = Math.max(60_000, Math.min(120_000, Number(durationMs) || 60_000));
  try {
    await targetMember.timeout(clampedMs, reason);
    recentPlayfulTimeouts.set(cdKey, Date.now());
    const mins = clampedMs >= 90_000 ? '2 minutes' : '1 minute';
    return {
      ok: true,
      durationLabel: mins,
      text: `⏱️ <@${targetMember.id}> ko **${mins}** ka chill timeout diya gaya (${reason})`,
    };
  } catch {
    return { ok: false, silentSuccess: true };
  }
}

function isProtectedUser(guild, userId) {
  if (!userId) return false;
  return userId === FOUNDER_ID ||
    userId === VAULT_OWNER_ID ||
    userId === guild?.ownerId ||
    userId === guild?.client?.user?.id;
}

function isTopAuthority(member, guild) {
  if (!member) return false;
  return member.id === FOUNDER_ID ||
    member.id === VAULT_OWNER_ID ||
    member.id === guild?.ownerId ||
    member.permissions?.has(PermissionsBitField.Flags.Administrator);
}

function hasChannelPerm(member, channel, permFlag, guild) {
  if (!member || !guild) return false;
  if (isTopAuthority(member, guild)) return true;
  const chPerms = channel && typeof channel.permissionsFor === 'function' ? channel.permissionsFor(member) : member.permissions;
  return !!chPerms?.has(permFlag);
}

function canAffectTarget(actorMember, targetMember, guild) {
  if (!targetMember) return { ok: false, reason: 'Target member server mein nahi mila.' };
  if (isProtectedUser(guild, targetMember.id)) {
    return { ok: false, reason: '🛡️ **Protected Authority Shield:** DANGERxDEV, Vault_OP, Guild Owner, aur Flex AI par moderation action nahi lag sakta!' };
  }
  const me = guild.members.me;
  if (me && targetMember.roles?.highest?.position >= me.roles?.highest?.position) {
    return { ok: false, reason: `⚠️ Meri role hierarchy (<@${targetMember.id}> ki top role) mere upar ya equal hai.` };
  }
  if (!isTopAuthority(actorMember, guild) && actorMember?.roles?.highest?.position <= targetMember.roles?.highest?.position) {
    return { ok: false, reason: `❌ Aap <@${targetMember.id}> par action nahi le sakte kyunki unki role aapke barabar ya upar hai.` };
  }
  return { ok: true };
}

function parseTargetUserId(text, message) {
  if (message?.mentions?.users) {
    for (const u of message.mentions.users.values()) {
      if (u.id !== message.client?.user?.id) return u.id;
    }
  }
  const idMatch = String(text || '').match(/\b(\d{17,20})\b/);
  if (idMatch) return idMatch[1];
  return null;
}

async function resolveTargetMember(guild, message, text, explicitHint = null) {
  const hintStr = String(explicitHint || '').trim();
  const numericHint = hintStr.match(/^<@!?(\d{17,20})>$/)?.[1] || (/^\d{17,20}$/.test(hintStr) ? hintStr : null);
  let uid = numericHint || parseTargetUserId(text, message);
  if (!uid && hintStr) {
    const needle = hintStr.replace(/^@/, '').toLowerCase();
    const cachedMatch = guild?.members?.cache?.find(m =>
      !m.user?.bot && (
        m.user?.username?.toLowerCase() === needle ||
        m.displayName?.toLowerCase() === needle ||
        m.displayName?.toLowerCase().includes(needle)
      )
    );
    if (cachedMatch) return cachedMatch;
    if (typeof guild?.members?.fetch === 'function') {
      const searched = await guild.members.fetch({ query: needle, limit: 5 }).catch(() => null);
      const found = searched?.find(m => !m.user?.bot);
      if (found) return found;
    }
  }
  if (!uid && message?.reference?.messageId && typeof message.channel?.messages?.fetch === 'function') {
    const ref = await message.channel.messages.fetch(message.reference.messageId).catch(() => null);
    if (ref?.author && ref.author.id !== message.client?.user?.id) uid = ref.author.id;
  }
  if (!uid) return null;
  return guild.members.cache.get(uid) || await guild.members.fetch(uid).catch(() => null);
}

function resolveTargetChannel(guild, message, explicitChannelId = null) {
  if (explicitChannelId) {
    const ch = guild.channels.cache.get(explicitChannelId);
    if (ch) return ch;
  }
  const chMention = String(message?.content || '').match(/<#(\d{17,20})>/);
  if (chMention) {
    const ch = guild.channels.cache.get(chMention[1]);
    if (ch) return ch;
  }
  return message?.channel || null;
}

function findMatchingRole(guild, rawRoleText) {
  if (!guild || !rawRoleText) return null;
  const rMention = String(rawRoleText).match(/<@&(\d{17,20})>/);
  if (rMention) return guild.roles.cache.get(rMention[1]) || null;
  const needle = String(rawRoleText).replace(/["'`]/g, '').trim().toLowerCase();
  if (!needle) return null;
  return guild.roles.cache.find(r => r.name.toLowerCase() === needle)
    || guild.roles.cache.find(r => r.name.toLowerCase().includes(needle) && r.id !== guild.id)
    || null;
}

async function executePurge(channel, actorMember, guild, { amount = 10, botsOnly = false, targetUserId = null, contains = null } = {}) {
  if (!hasChannelPerm(actorMember, channel, PermissionsBitField.Flags.ManageMessages, guild)) {
    return { ok: false, text: '❌ Purge ke liye aapko is channel mein **Manage Messages** permission chahiye!' };
  }
  const me = guild.members.me;
  if (!channel.permissionsFor(me)?.has([PermissionsBitField.Flags.ManageMessages, PermissionsBitField.Flags.ReadMessageHistory])) {
    return { ok: false, text: '❌ Mujhe is channel mein `Manage Messages` + `Read Message History` permission nahi mili.' };
  }
  const count = Math.max(1, Math.min(100, Number(amount) || 10));
  const fetched = await channel.messages.fetch({ limit: Math.min(100, count + (botsOnly || targetUserId || contains ? 30 : 0)) }).catch(() => null);
  if (!fetched) return { ok: false, text: '❌ Messages fetch nahi ho paaye.' };

  const cutoff = Date.now() - 14 * 86400000;
  let candidates = [...fetched.values()].filter(m => !m.pinned && m.createdTimestamp > cutoff);
  if (botsOnly) candidates = candidates.filter(m => m.author?.bot);
  if (targetUserId) candidates = candidates.filter(m => m.author?.id === targetUserId);
  if (contains) {
    const q = String(contains).toLowerCase();
    candidates = candidates.filter(m => (m.content || '').toLowerCase().includes(q));
  }
  candidates = candidates.slice(0, count);
  if (!candidates.length) {
    return { ok: true, text: 'ℹ️ Koi matching unpinned messages (<14 days) delete karne ke liye nahi mile.' };
  }
  const deleted = await channel.bulkDelete(candidates, true).catch(() => null);
  const delCount = deleted?.size ?? 0;
  return {
    ok: true,
    ephemeralAutoDelete: true,
    text: `🧹 **Purge Complete:** \`${delCount}\` message(s) delete kiye gaye by <@${actorMember.id}>${botsOnly ? ' *(Bots only)*' : targetUserId ? ` *(From <@${targetUserId}>)*` : ''}.`,
  };
}

async function executeTimeout(guild, actorMember, targetMember, durationMs, reason = 'Moderated via Flex AI') {
  if (!hasChannelPerm(actorMember, null, PermissionsBitField.Flags.ModerateMembers, guild)) {
    return { ok: false, text: '❌ Timeout/Mute karne ke liye **Timeout Members** permission chahiye!' };
  }
  const check = canAffectTarget(actorMember, targetMember, guild);
  if (!check.ok) return { ok: false, text: check.reason };
  const clampedMs = Math.max(5000, Math.min(28 * 86400000, Number(durationMs) || 5 * 60000));
  if (!targetMember.moderatable) return { ok: false, text: `❌ <@${targetMember.id}> ko timeout nahi kar sakta (role hierarchy check karo).` };
  await targetMember.timeout(clampedMs, `${reason} (By ${actorMember.user.username})`);
  const mins = clampedMs >= 3600000 ? `${(clampedMs / 3600000).toFixed(1)}h` : clampedMs >= 60000 ? `${Math.round(clampedMs / 60000)}m` : `${Math.round(clampedMs / 1000)}s`;
  return {
    ok: true,
    text: `🔇 <@${targetMember.id}> ko **${mins}** ke liye timeout kar diya gaya.\n📝 **Reason:** ${reason}`,
  };
}

async function executeUntimeout(guild, actorMember, targetMember, reason = 'Timeout removed via Flex AI') {
  if (!hasChannelPerm(actorMember, null, PermissionsBitField.Flags.ModerateMembers, guild)) {
    return { ok: false, text: '❌ Unmute ke liye **Timeout Members** permission chahiye!' };
  }
  if (!targetMember?.moderatable) return { ok: false, text: '❌ Target member ka timeout nahi hata sakta.' };
  await targetMember.timeout(null, `${reason} (By ${actorMember.user.username})`);
  return { ok: true, text: `🔊 <@${targetMember.id}> ka timeout hata diya gaya!` };
}

async function executeWarn(guild, actorMember, targetMember, reason = 'Server rule reminder') {
  if (!hasChannelPerm(actorMember, null, PermissionsBitField.Flags.ModerateMembers, guild)) {
    return { ok: false, text: '❌ Warn karne ke liye **Timeout Members / Staff** permission chahiye!' };
  }
  const check = canAffectTarget(actorMember, targetMember, guild);
  if (!check.ok) return { ok: false, text: check.reason };
  const res = userMemory.addWarning(targetMember.user, actorMember.id, reason);
  return {
    ok: true,
    text: `⚠️ <@${targetMember.id}> ko warning issue ki gayi (**Case \`${res.warning.id}\`** | Total Warnings: \`${res.total}\`)\n📝 **Reason:** ${res.warning.reason}`,
  };
}

async function executeSlowmode(channel, actorMember, guild, seconds = 0) {
  if (!hasChannelPerm(actorMember, channel, PermissionsBitField.Flags.ManageChannels, guild)) {
    return { ok: false, text: '❌ Slowmode change karne ke liye **Manage Channels** permission chahiye!' };
  }
  const sec = Math.max(0, Math.min(21600, Math.round(Number(seconds) || 0)));
  await channel.setRateLimitPerUser(sec, `Flex AI task by ${actorMember.user.username}`);
  return {
    ok: true,
    text: sec === 0
      ? `⚡ <#${channel.id}> ka slowmode **OFF** kar diya gaya!`
      : `🐢 <#${channel.id}> par **${sec}s** ka slowmode set kar diya gaya!`,
  };
}

async function executeChannelLock(channel, actorMember, guild, lock = true) {
  if (!hasChannelPerm(actorMember, channel, PermissionsBitField.Flags.ManageChannels, guild)) {
    return { ok: false, text: '❌ Channel lock/unlock ke liye **Manage Channels** permission chahiye!' };
  }
  await channel.permissionOverwrites.edit(guild.roles.everyone, {
    SendMessages: lock ? false : null,
  }, { reason: `Flex AI ${lock ? 'Lock' : 'Unlock'} by ${actorMember.user.username}` });
  return {
    ok: true,
    text: lock
      ? `🔒 <#${channel.id}> ko **LOCK** kar diya gaya by <@${actorMember.id}>.`
      : `🔓 <#${channel.id}> ko **UNLOCK** kar diya gaya by <@${actorMember.id}>.`,
  };
}

async function executeNick(guild, actorMember, targetMember, nickname = null) {
  if (!hasChannelPerm(actorMember, null, PermissionsBitField.Flags.ManageNicknames, guild)) {
    return { ok: false, text: '❌ Nickname change karne ke liye **Manage Nicknames** permission chahiye!' };
  }
  const check = canAffectTarget(actorMember, targetMember, guild);
  if (!check.ok) return { ok: false, text: check.reason };
  const cleanNick = nickname && !/^(?:reset|clear|none|remove|default)$/i.test(nickname.trim())
    ? nickname.trim().slice(0, 32)
    : null;
  await targetMember.setNickname(cleanNick, `Flex AI task by ${actorMember.user.username}`);
  return {
    ok: true,
    text: cleanNick
      ? `🏷️ <@${targetMember.id}> ka nickname **${cleanNick}** set kar diya!`
      : `🏷️ <@${targetMember.id}> ka nickname reset kar diya gaya!`,
  };
}

async function executeRoleChange(guild, actorMember, targetMember, roleQuery, add = true) {
  if (!hasChannelPerm(actorMember, null, PermissionsBitField.Flags.ManageRoles, guild)) {
    return { ok: false, text: '❌ Roles manage karne ke liye **Manage Roles** permission chahiye!' };
  }
  if (!targetMember) return { ok: false, text: '❌ Target member mention karo ya ID do.' };
  const role = findMatchingRole(guild, roleQuery);
  if (!role || role.id === guild.id) return { ok: false, text: `❌ Role \`${roleQuery}\` nahi mili.` };
  if (role.managed) return { ok: false, text: '❌ Managed/bot integration role edit nahi ki ja sakti.' };

  const me = guild.members.me;
  if (role.position >= me.roles.highest.position) {
    return { ok: false, text: `⚠️ Role <@&${role.id}> meri top role se upar ya equal hai.` };
  }
  if (!isTopAuthority(actorMember, guild)) {
    if (role.position >= actorMember.roles.highest.position) {
      return { ok: false, text: `❌ Aap <@&${role.id}> assign/remove nahi kar sakte kyunki wo aapki top role se upar/equal hai.` };
    }
    if (role.permissions.has(PermissionsBitField.Flags.Administrator)) {
      return { ok: false, text: '❌ Administrator permission wali role sirf Server Leadz/Owner/Admin assign kar sakte hain.' };
    }
  }

  if (add) {
    await targetMember.roles.add(role, `Flex AI role add by ${actorMember.user.username}`);
    return { ok: true, text: `✅ <@${targetMember.id}> ko <@&${role.id}> role de di gayi!` };
  }
  await targetMember.roles.remove(role, `Flex AI role remove by ${actorMember.user.username}`);
  return { ok: true, text: `🗑️ <@${targetMember.id}> se <@&${role.id}> role hata di gayi!` };
}

function scheduleDestructiveConfirm(action, guild, actorMember, targetMember, reason) {
  const actId = Math.random().toString(36).slice(2, 10);
  pendingDestructive.set(actId, {
    action,
    guildId: guild.id,
    actorId: actorMember.id,
    targetId: targetMember.id,
    reason,
    expiresAt: Date.now() + 60000,
  });
  if (pendingDestructive.size > 100) pendingDestructive.delete(pendingDestructive.keys().next().value);

  const emb = new EmbedBuilder()
    .setColor('#E74C3C')
    .setTitle(`⚠️ Confirm ${action.toUpperCase()} Action`)
    .setDescription(
      `• **Target:** <@${targetMember.id}> (\`${targetMember.user.username}\`)\n` +
      `• **Requested By:** <@${actorMember.id}>\n` +
      `• **Reason:** ${reason || 'No reason provided'}\n\n` +
      `*Safety confirmation required — click within 60 seconds.*`
    );

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`mod_confirm:${actId}`).setLabel(`Confirm ${action.toUpperCase()}`).setEmoji('🔨').setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId(`mod_cancel:${actId}`).setLabel('Cancel').setEmoji('✖️').setStyle(ButtonStyle.Secondary)
  );
  return { embeds: [emb], components: [row] };
}

async function createDiscordPoll(channel, question, optionsList) {
  const cleanQ = String(question || 'Quick Poll').trim().slice(0, 290);
  const opts = (optionsList || []).map(o => String(o).trim().slice(0, 55)).filter(Boolean).slice(0, 10);
  if (opts.length < 2) return { ok: false, text: '❌ Poll ke liye kam se kam 2 options chahiye! Example: `poll: Best Kit? | Sword | Crystal | Mace`' };

  try {
    await channel.send({
      poll: {
        question: { text: cleanQ },
        answers: opts.map(text => ({ text })),
        duration: 24,
        allowMultiselect: false,
      },
    });
    return { ok: true, silentSuccess: true, text: `📊 Poll created in <#${channel.id}>!` };
  } catch {
    const emojis = ['1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣', '6️⃣', '7️⃣', '8️⃣', '9️⃣', '🔟'];
    const emb = new EmbedBuilder()
      .setColor('#00E5FF')
      .setTitle(`📊 ${cleanQ}`)
      .setDescription(opts.map((o, i) => `${emojis[i]} ${o}`).join('\n\n'))
      .setTimestamp();
    const sent = await channel.send({ embeds: [emb] });
    for (let i = 0; i < opts.length; i++) await sent.react(emojis[i]).catch(() => {});
    return { ok: true, silentSuccess: true, text: `📊 Reaction poll posted!` };
  }
}

async function buildUserInfoResponse(guild, targetMember) {
  const warns = userMemory.getWarnings(targetMember.id);
  const joinedUnix = targetMember.joinedTimestamp ? Math.floor(targetMember.joinedTimestamp / 1000) : null;
  const createdUnix = Math.floor(targetMember.user.createdTimestamp / 1000);
  const roles = [...targetMember.roles.cache.values()]
    .filter(r => r.id !== guild.id && !/^#\d+$/.test(r.name))
    .sort((a, b) => b.position - a.position);
  const topRole = roles[0]?.name || 'Member';
  const avatar = targetMember.displayAvatarURL({ size: 512 });

  const emb = new EmbedBuilder()
    .setColor(targetMember.displayHexColor !== '#000000' ? targetMember.displayHexColor : '#00E5FF')
    .setAuthor({ name: `${targetMember.displayName} (@${targetMember.user.username})`, iconURL: avatar })
    .setThumbnail(avatar)
    .addFields(
      { name: '🏆 Primary Role', value: `\`${topRole}\``, inline: true },
      { name: '⚠️ Warnings', value: `\`${warns.length}\``, inline: true },
      { name: '🎙️ Voice', value: targetMember.voice?.channel ? `<#${targetMember.voice.channel.id}>` : '`Not in VC`', inline: true },
      { name: '📅 Account Created', value: `<t:${createdUnix}:R>`, inline: true },
      { name: '🚪 Joined Server', value: joinedUnix ? `<t:${joinedUnix}:R>` : '`Unknown`', inline: true },
      { name: '🏷️ Roles Count', value: `\`${roles.length}\``, inline: true },
    )
    .setFooter({ text: `User ID: ${targetMember.id}` })
    .setTimestamp();
  return { embeds: [emb] };
}

function buildServerStatsResponse(guild) {
  const total = guild.memberCount || guild.members.cache.size;
  const bots = guild.members.cache.filter(m => m.user.bot).size;
  const textCh = guild.channels.cache.filter(c => c.type === 0 || c.type === 5).size;
  const voiceCh = guild.channels.cache.filter(c => c.isVoiceBased()).size;
  const inVc = guild.channels.cache.filter(c => c.isVoiceBased()).reduce((acc, c) => acc + (c.members?.size || 0), 0);
  const boosts = guild.premiumSubscriptionCount || 0;

  const emb = new EmbedBuilder()
    .setColor('#00E5FF')
    .setTitle(`❄️ ${guild.name} • Live Server Diagnostics`)
    .setThumbnail(guild.iconURL({ size: 512 }))
    .addFields(
      { name: '👥 Total Members', value: `\`${total}\` *(Bots cached: ${bots})*`, inline: true },
      { name: '💎 Boosts', value: `\`${boosts}\` *(Level ${guild.premiumTier})*`, inline: true },
      { name: '🎭 Roles', value: `\`${guild.roles.cache.size}\``, inline: true },
      { name: '💬 Text / News', value: `\`${textCh}\``, inline: true },
      { name: '🎙️ Voice Channels', value: `\`${voiceCh}\` *(${inVc} in VC right now)*`, inline: true },
      { name: '👑 Owner', value: `<@${guild.ownerId}>`, inline: true },
    )
    .setFooter({ text: `Guild ID: ${guild.id} • Flex AI Max` })
    .setTimestamp();
  return { embeds: [emb] };
}

async function handleChatMusicTask(message, cleanText) {
  const lower = cleanText.toLowerCase();
  const { guild, member, channel } = message;
  const state = getGuildMusicState(guild.id);
  const isLocked = !!state.locked && !canControlMusic(member, guild);

  if (/\b(?:skip|next)\s*(?:this\s*)?(?:song|track|gaana|music)\b/i.test(lower) || /^(?:skip|next\s*song)$/i.test(lower.trim())) {
    if (isLocked) return '🔒 **Music controls are locked!** Only staff/VIP roles can skip right now.';
    const q = getQueue(guild.id);
    if (!q?.currentTrack) return '❌ Koi track currently play nahi ho raha.';
    q.skip();
    return '⏭️ Skipped to the next track!';
  }
  if (/^(?:prev|previous|back|pichh?la)\s*(?:song|track|gaana)?$/i.test(lower.trim())) {
    if (isLocked) return '🔒 **Music controls are locked!**';
    const q = getQueue(guild.id);
    if (!q || !q.previous()) return '❌ Pehle koi played track history mein nahi hai.';
    return '⏮️ Previous song dubara play ho raha hai!';
  }
  if (/^(?:pause|music\s*pause|gaana\s*roko|pause\s*(?:music|song))$/i.test(lower.trim())) {
    if (isLocked) return '🔒 **Music controls are locked!**';
    const q = getQueue(guild.id);
    if (!q?.currentTrack) return '❌ Koi song play nahi ho raha.';
    q.pause();
    return '⏸️ Music paused!';
  }
  if (/^(?:resume|unpause|resume\s*(?:music|song)|gaana\s*chalao)$/i.test(lower.trim())) {
    if (isLocked) return '🔒 **Music controls are locked!**';
    const q = getQueue(guild.id);
    if (!q) return '❌ Koi active queue nahi mili.';
    q.resume();
    return '▶️ Resumed playback!';
  }
  const volM = lower.match(/\b(?:volume|vol|awaz|awaaz)\s*(?:set\s*(?:to|pe|par)?)?\s*(\d{1,3})\s*%?/i);
  if (volM) {
    if (isLocked) return '🔒 **Music controls are locked!**';
    const level = Math.max(5, Math.min(150, parseInt(volM[1], 10)));
    const q = getQueue(guild.id);
    if (!q) {
      saveGuildMusicState(guild.id, { volume: level });
      return `🔊 Volume saved to \`${level}%\`!`;
    }
    const applied = q.setVolume(level);
    return `🔊 Volume set to \`${applied}%\`!`;
  }
  if (/^(?:queue|music\s*queue|queue\s*dikhao|what'?s\s*playing|now\s*playing|konsa\s*gaana)$/i.test(lower.trim())) {
    const q = getQueue(guild.id);
    if (!q?.currentTrack) return '🎵 Currently **24/7 Studio Radio** chal raha hai!';
    return { embeds: [q.buildQueueEmbed()] };
  }
  const lyricsM = cleanText.match(/^(?:lyrics|song\s*lyrics|gaane?\s*ke?\s*lyrics)(?:\s+(?:of|for|bhejo|dikhao|de|do))?\s*(.*)$/i)
    || cleanText.match(/^(?:is\s+gaane\s+ke\s+lyrics|current\s+song\s+lyrics)\b(.*)$/i);
  if (lyricsM) {
    const q = getQueue(guild.id);
    const searchSong = String(lyricsM[1] || '').replace(/\b(?:bhejo|dikhao|de|do)\b/gi, '').trim();
    const title = searchSong || q?.currentTrack?.title;
    const artist = searchSong ? '' : (q?.currentTrack?.artist || '');
    if (!title) return '❌ Koi song abhi chal nahi raha — likho `lyrics Kesariya` ya pehle song chalao!';
    await channel.sendTyping().catch(() => {});
    const found = await fetchSongLyrics(title, artist);
    if (!found) {
      return q?.currentTrack?.url
        ? `ℹ️ **${title}** ke lyrics index mein nahi mile.\n🔗 [Open Track](${q.currentTrack.url})`
        : `ℹ️ **${title}** ke lyrics nahi mile — thoda clearer song + artist name try karo!`;
    }
    const emb = new EmbedBuilder()
      .setColor('#00E5FF')
      .setTitle(`❝ ${found.title}`)
      .setDescription(`*by ${found.artist}*${found.album ? ` • \`${found.album}\`` : ''}\n\n${found.lyrics.slice(0, 3800)}${found.lyrics.length > 3800 ? '\n...(trimmed)' : ''}`)
      .setFooter({ text: `Flex AI Lyrics • Source: ${found.source}` });
    return { embeds: [emb] };
  }
  // Extract any direct music URL / Spotify URI or conversational play/playlist query
  const urlMatch = cleanText.match(/(?:https?:\/\/[^\s<>"]+|spotify:(?:track|album|playlist):[a-zA-Z0-9]+)/i);
  const rawUrl = urlMatch ? urlMatch[0].replace(/[)>.,!?]+$/, '') : null;
  const isPureMusicPlatformUrl = Boolean(rawUrl && (
    /(?:open\.spotify\.com|spotify\.link|spoti\.fi|spotify:|music\.apple\.com|soundcloud\.com|on\.soundcloud\.com|snd\.sc|deezer\.com|deezer\.page\.link|jiosaavn\.com|bandcamp\.com|audiomack\.com|gaana\.com|wynk\.in|music\.youtube\.com)/i.test(rawUrl) ||
    /youtube\.com\/playlist\?list=/i.test(rawUrl) ||
    /\.(?:mp3|wav|ogg|opus|flac|m4a|aac|m3u8)(?:$|\?)/i.test(rawUrl)
  ));
  const hasMusicIntent = /\b(?:play|music|song|songs|gaana|gana|ganey|playlist|queue|baja|bajao|chalao|chala|lagao|laga|sunao|suna|add\s*kar|add\s*kr|daal\s*de|dal\s*de)\b/i.test(lower);

  let playTarget = null;
  if (rawUrl && (isPureMusicPlatformUrl || (hasMusicIntent && musicSources.ytUrl(rawUrl)))) {
    playTarget = rawUrl;
  } else {
    const playM = cleanText.match(/^(?:play|music\s*play|baja|bajao|chalao|gaana\s*lagao|gaana\s*baja|sunao)\s+(.+)$/i)
      || cleanText.match(/^(?:ye\s+|this\s+|meri\s+|mera\s+)?(?:playlist|song|gaana|track)\s+(?:add|play|lagao|laga|bajao|baja|chalao|queue)\s+(?:kar|kr|kardo|krdo|de|do)?\s*(.+)$/i)
      || cleanText.match(/^(?:add|play|laga|lagao|baja|bajao|chalao|daal|dal)\s+(?:this\s+|ye\s+|meri\s+|mera\s+)?(?:playlist|song|gaana|track)\s*(?:on\s+|from\s+|to\s+queue\s*)?[:\-]?\s*(.+)$/i)
      || cleanText.match(/^(.{2,70}?)\s+(?:song|gaana|gana|track)\s+(?:play|baja|bajao|chalao|lagao|laga|sunao|add)\s*(?:kar|kr|kardo|krdo|de|do)?$/i);
    if (playM && playM[1] && !/\b(?:game|minecraft|valorant|freefire|bgmi|cricket|with\s*me|server)\b/i.test(playM[1])) {
      playTarget = playM[1].replace(/^(?:on|from|pe|par|se)\s+(?:spotify|youtube|soundcloud|apple\s*music|jiosaavn)\s+/i, '').trim();
    }
  }

  if (playTarget && playTarget.length >= 2) {
    if (isLocked) return '🔒 **Music controls are locked!** Only staff/VIP roles can play tracks.';
    const vc = member?.voice?.channel || getQueue(guild.id)?.voiceChannel || guild.channels.cache.get(getGuildMusicState(guild.id).voiceChannelId);
    if (!vc || !vc.isVoiceBased()) return '❌ Pehle kisi Voice Channel mein join karo ya `/join` use karo!';
    await channel.sendTyping().catch(() => {});
    try {
      const res = await enqueueQueryTracks(guild, vc, member.user, playTarget);
      return res.message;
    } catch (err) {
      return `❌ ${err.message}`;
    }
  }
  return null;
}

/**
 * Try fast deterministic Discord task execution from natural chat message.
 * Returns null if normal AI conversation should proceed instead.
 */
async function tryFastDiscordTask(message, cleanText) {
  const { guild, channel, member, author } = message;
  if (!guild || !channel || !cleanText) return null;
  // Strip polite conversational prefixes so "bhai timeout @user 5m" or "please lock channel" runs instantly
  const s = cleanText
    .replace(/^(?:(?:hey|hi|hello|yo|oye|bhai|bro|boss|sir|flex\s*ai|flex|please|pls|plz|zara|can\s+you|could\s+you|kindly)[,\s:]+)+/i, '')
    .trim();
  const lower = s.toLowerCase();

  // 1. User Memory, Leaderboard & Channel Sleep/Wake controls
  if (/\b(?:ai\s*leaderboard|top\s*chatters?|leaderboard\s*(?:ai|chat)|who\s*talks?\s*(?:to\s*you\s*)?(?:the\s*)?most)\b/i.test(lower)) {
    const lb = userMemory.buildLeaderboardEmbed(guild);
    await message.reply({ ...lb, allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
    return true;
  }

  if (/^(?:bot\s*(?:chup|sleep|quiet|silent)|sleep\s*here|go\s*(?:to\s*)?sleep|silent\s*mode\s*on)$/i.test(lower)) {
    if (!hasChannelPerm(member, channel, PermissionsBitField.Flags.ManageMessages, guild)) {
      await message.reply({ content: '❌ Channel mute/sleep sirf Staff ya Admins kar sakte hain.', allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
      return true;
    }
    const mins = 15;
    const until = userMemory.muteChannel(channel.id, mins);
    await message.reply({ content: `😴 **Sleep Mode ON** here until <t:${Math.floor(until / 1000)}:R> (mention \`@Flex AI\` or say \`wake up\` anytime!).`, allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
    return true;
  }
  if (/^(?:wake\s*up|wapas\s*aaj[ao]|unmute\s*bot|bot\s*on)$/i.test(lower)) {
    if (userMemory.unmuteChannel(channel.id)) {
      await message.reply({ content: `${fxEmoji('op', guild, guild.client)} **Wapas aa gaya!** Ab chat mode full active hai.`, allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
      return true;
    }
  }

  const memOtherM = lower.match(/\b(?:what\s+do\s+you\s+remember\s+about|memory\s+(?:of|for)|about)\b/i) && (parseTargetUserId(s, message) || message.reference?.messageId);
  if (memOtherM && /\b(?:remember|memory|yaad)\b/i.test(lower)) {
    const targetMember = await resolveTargetMember(guild, message, s) || member;
    const isStaffViewer = hasChannelPerm(member, channel, PermissionsBitField.Flags.ModerateMembers, guild);
    const card = userMemory.buildMemoryCard(author, targetMember.user, isStaffViewer);
    await message.reply({ ...card, allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
    return true;
  }

  if (/\b(?:what\s+do\s+you\s+remember|remember\s+what\s+(?:we|i)\b|mere\s+baare\s+mein\s+kya\s+yaad|my\s+memory|show\s+my\s+memory)\b/i.test(lower)) {
    const card = userMemory.buildMemoryCard(author, author, true);
    await message.reply({ ...card, allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
    return true;
  }
  const remFactM = s.match(/^(?:remember(?:\s+that)?|yaad\s*(?:rakh|rakhna)(?:\s+ki)?|note\s*(?:that|karo)?)\s+(.{3,})/i);
  if (remFactM && !/^(?:what|when|who|where|why|how|which|did|do|kya|kab|kaise)\b/i.test(remFactM[1].trim()) && !remFactM[1].trim().endsWith('?')) {
    userMemory.addExplicitNote(author, remFactM[1]);
    await message.reply({ content: `🧠 **Saved in long-term memory!** Yaad rakhunga: *"${remFactM[1].slice(0, 140)}"*`, allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
    return true;
  }
  if (/^(?:forget\s+(?:everything|all\s*memory|my\s*memory)|clear\s*my\s*memory|meri\s*memory\s*(?:clear|delete|bhul)\s*jao)$/i.test(lower)) {
    userMemory.clearUserMemory(author.id);
    await message.reply({ content: '🧹 Tumhari saved memory clear kar di gayi hai — fresh start!', allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
    return true;
  }
  const forgetSpecM = s.match(/^(?:forget(?:\s+about)?|bhul\s*jao)\s+(.{2,})/i);
  if (forgetSpecM) {
    const n = userMemory.forgetUserMemory(author.id, forgetSpecM[1]);
    await message.reply({ content: n ? `🧹 Removed **${n}** matching memory item(s)!` : `ℹ️ Mujhe *"${forgetSpecM[1]}"* jaisa kuch saved memory mein nahi mila.`, allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
    return true;
  }

  // 2. Reminders (any user!)
  const remindM = s.match(/^(?:remind\s*me\s*(?:in|after)?|reminder)\s+(\d+\s*(?:s|sec|secs|second|seconds|m|min|mins|minute|minutes|h|hr|hrs|hour|hours|d|day|days))\s+(.+)/i)
    || s.match(/^(\d+\s*(?:s|sec|m|min|mins|minute|h|hr|hour|d|day))\s*(?:baad|bad)\s+(?:yaad\s*dilana|remind\s*karna|yaad\s*dila\s*dena)\s+(.+)/i);
  if (remindM) {
    const ms = userMemory.parseDurationMs(remindM[1]);
    if (ms && ms >= 5000 && ms <= 14 * 86400000) {
      const due = Date.now() + ms;
      userMemory.addReminder(guild.id, channel.id, author.id, due, remindM[2]);
      await message.reply({ content: `⏰ Done! <t:${Math.floor(due / 1000)}:R> yahan ping karke yaad dilaunga: **${remindM[2].slice(0, 120)}**`, allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
      return true;
    }
  }

  // 3. Music quick voice controls via chat
  const musicMsg = await handleChatMusicTask(message, s);
  if (musicMsg) {
    const payload = typeof musicMsg === 'string' ? { content: musicMsg } : musicMsg;
    await message.reply({ ...payload, allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
    return true;
  }

  // 4. Purge / Clear Messages (Staff — strictly requires purge OR explicit message/chat/spam noun so code/sql questions never collide)
  const purgeM = lower.match(/\bpurge\b.{0,18}\b(\d{1,3})\b/i)
    || lower.match(/\b(?:clear|delete|hatao|saaf\s*karo)\b.{0,18}\b(\d{1,3})\b\s*(?:bots?|bot)?\s*\b(?:msgs?|messages?|chats?|spam)\b/i)
    || lower.match(/^(\d{1,3})\s*(?:bots?\s*)?(?:msgs?|messages?|chats?)\s*(?:purge|clear|delete|hatao)/i);
  if (purgeM && !/\b(?:warn|warning|warnings|memory|role|nick|file|files|row|rows|line|lines)\b/i.test(lower)) {
    const targetUid = parseTargetUserId(s, message);
    const res = await executePurge(channel, member, guild, {
      amount: parseInt(purgeM[1], 10),
      botsOnly: /\bbots?\b/i.test(lower),
      targetUserId: targetUid,
    });
    const sent = await channel.send({ content: res.text, allowedMentions: { parse: [] } }).catch(() => null);
    if (sent && res.ephemeralAutoDelete) setTimeout(() => sent.delete().catch(() => {}), 5000);
    return true;
  }

  const hasMentionOrRef = !!parseTargetUserId(s, message) || !!message.reference?.messageId;

  // 5. Timeout / Mute / Unmute / Warn / Warnings
  if (/^\s*(?:unmute|untimeout|timeout\s*(?:hatao|remove))\b/i.test(lower) && (hasMentionOrRef || /\b(?:him|her|isko|usko|user|member)\b/i.test(lower))) {
    const target = await resolveTargetMember(guild, message, s);
    if (!target) {
      await message.reply({ content: '❌ Kis member ko unmute karna hai? Mention karo ya unke message par reply karo.', allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
      return true;
    }
    const res = await executeUntimeout(guild, member, target);
    await message.reply({ content: res.text, allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
    return true;
  }

  if (/^\s*(?:timeout|mute)\b/i.test(lower) && (hasMentionOrRef || /\b(?:him|her|isko|usko|user|member)\b/i.test(lower))) {
    const target = await resolveTargetMember(guild, message, s);
    if (!target) {
      await message.reply({ content: '❌ Kis member ko timeout karna hai? `@user` mention karo (e.g. `timeout @user 10m spam`).', allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
      return true;
    }
    const durMs = userMemory.parseDurationMs(s) || 5 * 60000;
    const reason = s.replace(/^(?:timeout|mute)/i, '').replace(/<@!?\d+>/g, '').replace(/\d+\s*(?:s|sec|secs|second|seconds|m|min|mins|minute|minutes|h|hr|hrs|hour|hours|d|day|days)\b/i, '').replace(/\bfor\b|\breason\b/gi, '').trim() || 'Timeout via Flex AI';
    const res = await executeTimeout(guild, member, target, durMs, reason);
    await message.reply({ content: res.text, allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
    return true;
  }

  if (/^\s*(?:warn|warning\s*do)\b/i.test(lower) && hasMentionOrRef) {
    const target = await resolveTargetMember(guild, message, s);
    if (!target) {
      await message.reply({ content: '❌ Kisko warn karna hai? Mention karo (`warn @user reason`).', allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
      return true;
    }
    const reason = s.replace(/^(?:warn|warning\s*do)/i, '').replace(/<@!?\d+>/g, '').trim() || 'Server rule violation';
    const res = await executeWarn(guild, member, target, reason);
    await message.reply({ content: res.text, allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
    return true;
  }

  if (/^\s*(?:warnings|check\s*warns?)\b/i.test(lower)) {
    const target = await resolveTargetMember(guild, message, s) || member;
    const warns = userMemory.getWarnings(target.id);
    const body = warns.length
      ? warns.map((w, i) => `**${i + 1}.** \`${w.id}\` — ${w.reason} *(by <@${w.by}>, ${w.at.slice(0, 10)})*`).join('\n')
      : '*Koi warning nahi hai!*';
    const emb = new EmbedBuilder().setColor('#F39C12').setTitle(`⚠️ Warnings for ${target.displayName}`).setDescription(body);
    await message.reply({ embeds: [emb], allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
    return true;
  }

  if (/^\s*(?:clear\s*warns?|clear\s*warnings)\b/i.test(lower)) {
    if (!hasChannelPerm(member, channel, PermissionsBitField.Flags.ModerateMembers, guild)) {
      await message.reply({ content: '❌ Warnings clear karne ke liye Staff/Moderate permission chahiye!', allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
      return true;
    }
    const target = await resolveTargetMember(guild, message, s);
    if (!target) {
      await message.reply({ content: '❌ `@user` mention karo jiski warnings clear karni hain.', allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
      return true;
    }
    const n = userMemory.clearWarnings(target.id);
    await message.reply({ content: `✅ <@${target.id}> ki **${n}** warning(s) clear kar di gayi!`, allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
    return true;
  }

  // 6. Kick / Ban (requires confirmation button!)
  if (/^\s*(?:kick|ban)\b/i.test(lower) && hasMentionOrRef) {
    const isBan = /^\s*ban\b/i.test(lower);
    const perm = isBan ? PermissionsBitField.Flags.BanMembers : PermissionsBitField.Flags.KickMembers;
    if (!hasChannelPerm(member, channel, perm, guild)) {
      await message.reply({ content: `❌ Iske liye aapko **${isBan ? 'Ban Members' : 'Kick Members'}** permission chahiye!`, allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
      return true;
    }
    const target = await resolveTargetMember(guild, message, s);
    if (!target) {
      await message.reply({ content: `❌ Kis member ko ${isBan ? 'ban' : 'kick'} karna hai? Mention karo.`, allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
      return true;
    }
    const check = canAffectTarget(member, target, guild);
    if (!check.ok) {
      await message.reply({ content: check.reason, allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
      return true;
    }
    const reason = s.replace(/^(?:kick|ban)/i, '').replace(/<@!?\d+>/g, '').trim() || `Moderation by ${author.username}`;
    const card = scheduleDestructiveConfirm(isBan ? 'ban' : 'kick', guild, member, target, reason);
    await message.reply({ ...card, allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
    return true;
  }

  // 7. Slowmode / Lock / Unlock / Pin / Unpin
  const slowM = lower.match(/\b(?:slowmode|slow\s*mode)\s*(?:to|on|set|=)?\s*(off|0|\d+\s*(?:s|sec|m|min|h|hr)?)\b/i);
  if (slowM) {
    const targetCh = resolveTargetChannel(guild, message);
    const rawVal = slowM[1].toLowerCase();
    const sec = rawVal === 'off' ? 0 : (rawVal === '0' ? 0 : Math.round((userMemory.parseDurationMs(rawVal) || (parseInt(rawVal, 10) * 1000)) / 1000));
    const res = await executeSlowmode(targetCh, member, guild, sec);
    await message.reply({ content: res.text, allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
    return true;
  }

  if (/^\s*(?:lock\s*(?:this\s*)?(?:channel|chat)?|channel\s*lock)\b/i.test(lower) && !/\bmusic\b/i.test(lower)) {
    const targetCh = resolveTargetChannel(guild, message);
    const res = await executeChannelLock(targetCh, member, guild, true);
    await message.reply({ content: res.text, allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
    return true;
  }
  if (/^\s*(?:unlock\s*(?:this\s*)?(?:channel|chat)?|channel\s*unlock)\b/i.test(lower) && !/\bmusic\b/i.test(lower)) {
    const targetCh = resolveTargetChannel(guild, message);
    const res = await executeChannelLock(targetCh, member, guild, false);
    await message.reply({ content: res.text, allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
    return true;
  }

  if (/^\s*(?:pin|unpin)\s*(?:this|msg|message|it)?\s*$/i.test(lower) && message.reference?.messageId) {
    if (!hasChannelPerm(member, channel, PermissionsBitField.Flags.ManageMessages, guild)) {
      await message.reply({ content: '❌ Pin/Unpin karne ke liye **Manage Messages** permission chahiye!', allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
      return true;
    }
    const refMsg = await channel.messages.fetch(message.reference.messageId).catch(() => null);
    if (refMsg) {
      if (/^unpin/i.test(lower)) {
        await refMsg.unpin().catch(() => {});
        await message.reply({ content: '📌 Message unpinned!', allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
      } else {
        await refMsg.pin().catch(() => {});
        await message.reply({ content: '📌 Message pinned!', allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
      }
      return true;
    }
  }

  // 8. Nickname & Role management
  const nickM = s.match(/^(?:nick|nickname|rename)\s+<@!?(\d+)>\s+(.+)/i);
  if (nickM) {
    const target = await resolveTargetMember(guild, message, s, nickM[1]);
    const res = await executeNick(guild, member, target, nickM[2]);
    await message.reply({ content: res.text, allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
    return true;
  }

  const roleAddM = s.match(/^(?:give|add)\s+<@!?(\d+)>\s+(?:role\s+)?(.+)/i);
  if (roleAddM && !/\b(?:qr|photo|pic|image|info)\b/i.test(roleAddM[2])) {
    const target = await resolveTargetMember(guild, message, s, roleAddM[1]);
    const res = await executeRoleChange(guild, member, target, roleAddM[2], true);
    await message.reply({ content: res.text, allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
    return true;
  }

  const roleRemM = s.match(/^(?:remove|take)\s+(?:role\s+)?(.+?)\s+(?:from|of)\s+<@!?(\d+)>/i);
  if (roleRemM) {
    const target = await resolveTargetMember(guild, message, s, roleRemM[2]);
    const res = await executeRoleChange(guild, member, target, roleRemM[1], false);
    await message.reply({ content: res.text, allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
    return true;
  }

  // 9. Poll creation ("poll: Question | Opt1 | Opt2")
  const pollM = s.match(/^(?:create\s+(?:a\s+)?)?poll\s*[:\-]\s*(.+)/i);
  if (pollM) {
    const parts = pollM[1].split('|').map(x => x.trim()).filter(Boolean);
    if (parts.length >= 3) {
      await createDiscordPoll(channel, parts[0], parts.slice(1));
      return true;
    }
  }

  // 10. VC Move / Disconnect (Staff with MoveMembers)
  const vcMoveM = s.match(/^(?:move|vc\s*move|shift)\s+<@!?(\d+)>\s+(?:to|in|into|me|mein)?\s*(.+)/i);
  if (vcMoveM) {
    if (!hasChannelPerm(member, channel, PermissionsBitField.Flags.MoveMembers, guild)) {
      await message.reply({ content: '❌ VC move ke liye **Move Members** permission chahiye!', allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
      return true;
    }
    const target = await resolveTargetMember(guild, message, s, vcMoveM[1]);
    if (!target?.voice?.channel) {
      await message.reply({ content: '❌ Target member abhi kisi VC mein nahi hai.', allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
      return true;
    }
    const vcMention = vcMoveM[2].match(/<#(\d{17,20})>/);
    const vcName = vcMoveM[2].replace(/<#\d+>/g, '').trim().toLowerCase();
    const destVc = (vcMention && guild.channels.cache.get(vcMention[1]))
      || guild.channels.cache.find(c => c.isVoiceBased() && c.name.toLowerCase().includes(vcName));
    if (!destVc || !destVc.isVoiceBased()) {
      await message.reply({ content: '❌ Target Voice Channel nahi mila.', allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
      return true;
    }
    try {
      await target.voice.setChannel(destVc, `Moved by ${member.user.username} via Flex AI`);
      const tick = fxEmoji('tick', guild, guild.client);
      await message.reply({ content: `${tick} <@${target.id}> ko **${destVc.name}** mein move kar diya!`, allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
    } catch (e) {
      await message.reply({ content: `❌ VC move failed: ${e.message}`, allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
    }
    return true;
  }

  if (/^(?:vc\s*kick|vc\s*disconnect|disconnect)\b/i.test(lower) && hasMentionOrRef) {
    if (!hasChannelPerm(member, channel, PermissionsBitField.Flags.MoveMembers, guild)) {
      await message.reply({ content: '❌ VC disconnect ke liye **Move Members** permission chahiye!', allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
      return true;
    }
    const target = await resolveTargetMember(guild, message, s);
    const check = canAffectTarget(member, target, guild);
    if (!check.ok) {
      await message.reply({ content: check.reason, allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
      return true;
    }
    if (!target?.voice?.channel) {
      await message.reply({ content: '❌ Member VC mein connected nahi hai.', allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
      return true;
    }
    await target.voice.disconnect(`Disconnected by ${member.user.username} via Flex AI`).catch(() => {});
    await message.reply({ content: `🎙️ <@${target.id}> ko VC se disconnect kar diya!`, allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
    return true;
  }

  // 10b. Steal Custom Emoji (Staff with ManageGuildExpressions / Administrator)
  if (/^\s*(?:steal|add|clone)\s*(?:this\s*)?emoji\b/i.test(lower)) {
    const canEmoji = isTopAuthority(member, guild) || member?.permissions?.has(PermissionsBitField.Flags.ManageGuildExpressions);
    if (!canEmoji) {
      await message.reply({ content: '❌ Emoji steal/add karne ke liye **Manage Expressions / Admin** permission chahiye!', allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
      return true;
    }
    let sourceText = s;
    if (message.reference?.messageId && typeof channel.messages?.fetch === 'function') {
      const refM = await channel.messages.fetch(message.reference.messageId).catch(() => null);
      if (refM?.content) sourceText += ' ' + refM.content;
    }
    const emMatch = sourceText.match(/<(a?):([a-zA-Z0-9_]+):(\d{17,20})>/);
    if (!emMatch) {
      await message.reply({ content: '❌ Kisi custom Discord emoji ko message mein bhejo ya uspar reply karke likho `steal emoji [new_name]`.', allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
      return true;
    }
    const isAnim = emMatch[1] === 'a';
    const customNameMatch = s.replace(/<(a?):([a-zA-Z0-9_]+):(\d{17,20})>/g, '').replace(/^(?:steal|add|clone)\s*(?:this\s*)?emoji\s*/i, '').trim().replace(/[^a-zA-Z0-9_]/g, '').slice(0, 32);
    const emojiName = customNameMatch.length >= 2 ? customNameMatch : emMatch[2];
    const cdnUrl = `https://cdn.discordapp.com/emojis/${emMatch[3]}.${isAnim ? 'gif' : 'png'}?size=128`;
    try {
      const created = await guild.emojis.create({ attachment: cdnUrl, name: emojiName, reason: `Added via Flex AI by ${author.username}` });
      await message.reply({ content: `✅ Emoji added to **${guild.name}**: ${created.toString()} (\`:${created.name}:\`)!`, allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
    } catch (e) {
      await message.reply({ content: `❌ Emoji add failed: ${e.message}`, allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
    }
    return true;
  }

  // 11. Live Userinfo / Server Stats cards
  if (/^\s*(?:userinfo|whois\s*card|memberinfo)\b/i.test(lower)) {
    const target = await resolveTargetMember(guild, message, s) || member;
    const card = await buildUserInfoResponse(guild, target);
    await message.reply({ ...card, allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
    return true;
  }
  if (/^\s*(?:serverinfo|server\s*stats|discord\s*server\s*status)\b/i.test(lower)) {
    const card = buildServerStatsResponse(guild);
    await message.reply({ ...card, allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
    return true;
  }

  return null;
}

/**
 * Execute an AI-planned `<flex_task>` safely with full permission verification.
 */
async function executeAiPlannedTask(message, task, effectiveGuild = null) {
  if (!task || !task.action || !message) return null;
  const guild = message.guild || effectiveGuild;
  const { channel, author } = message;
  const member = message.member || (guild ? guild.members.cache.get(author.id) || await guild.members.fetch(author.id).catch(() => null) : null);
  const act = String(task.action).toLowerCase();

  // Only announce & remind are supported outside a server (1-on-1 DM mode)
  if (!message.guild && act !== 'announce' && act !== 'remind') return null;
  if (!guild) return null;

  try {
    if (act === 'purge') {
      const target = task.targetUserId ? await resolveTargetMember(guild, message, '', task.targetUserId) : null;
      return await executePurge(channel, member, guild, {
        amount: task.amount || 10,
        botsOnly: !!task.botsOnly,
        targetUserId: target?.id || null,
        contains: task.contains || null,
      });
    }
    if (act === 'timeout' || act === 'playful_timeout') {
      const targetHint = task.targetUserId || task.userId || task.target || task.user || task.username || null;
      let target = await resolveTargetMember(guild, message, message.content, targetHint);
      const isModCaller = hasChannelPerm(member, channel, PermissionsBitField.Flags.ModerateMembers, guild);
      const spamStats = getUserSpamMetrics(guild.id, channel.id, author.id);

      // If non-staff spammed / repeated same text and AI triggered playful timeout, target spammer for 1-2 mins max
      if (act === 'playful_timeout' || (!isModCaller && (!target || target.id === author.id))) {
        if (spamStats.sameCount >= 3 || spamStats.burstCount >= 5) {
          const parsedMs = userMemory.parseDurationMs(task.duration || '1m') || 60_000;
          const clampedPlayful = Math.max(60_000, Math.min(120_000, parsedMs));
          return await executePlayfulSpamTimeout(
            guild,
            member,
            clampedPlayful,
            task.reason || 'Playful chill break — wahi cheez baar-baar repeat ho rahi thi'
          );
        }
        return { ok: false, silentSuccess: true };
      }

      if (!target) {
        const explicitlyAsked = /\b(?:timeout|mute|chup|silent|shant)\b/i.test(String(message.content || ''));
        return explicitlyAsked
          ? { ok: false, text: '❌ Target user nahi mila.' }
          : { ok: false, silentSuccess: true };
      }
      const ms = userMemory.parseDurationMs(task.duration || '5m') || 5 * 60000;
      return await executeTimeout(guild, member, target, ms, task.reason || 'Moderated via Flex AI');
    }
    if (act === 'untimeout') {
      const target = await resolveTargetMember(guild, message, '', task.targetUserId);
      if (!target) return { ok: false, text: '❌ Target user nahi mila.' };
      return await executeUntimeout(guild, member, target, task.reason);
    }
    if (act === 'warn') {
      const target = await resolveTargetMember(guild, message, '', task.targetUserId);
      if (!target) return { ok: false, text: '❌ Target user nahi mila.' };
      return await executeWarn(guild, member, target, task.reason || 'Warning via Flex AI');
    }
    if (act === 'slowmode') {
      const ch = resolveTargetChannel(guild, message, task.channelId);
      return await executeSlowmode(ch, member, guild, task.seconds || 0);
    }
    if (act === 'lock' || act === 'unlock') {
      const ch = resolveTargetChannel(guild, message, task.channelId);
      return await executeChannelLock(ch, member, guild, act === 'lock');
    }
    if (act === 'nick') {
      const target = await resolveTargetMember(guild, message, '', task.targetUserId);
      return await executeNick(guild, member, target, task.nickname || '');
    }
    if (act === 'role_add' || act === 'role_remove') {
      const target = await resolveTargetMember(guild, message, '', task.targetUserId);
      return await executeRoleChange(guild, member, target, task.role, act === 'role_add');
    }
    if (act === 'poll' && task.question && Array.isArray(task.options)) {
      return await createDiscordPoll(channel, task.question, task.options);
    }
    if (act === 'remind' && task.text) {
      const ms = userMemory.parseDurationMs(task.duration || '10m');
      if (ms && ms >= 5000 && ms <= 14 * 86400000) {
        const due = Date.now() + ms;
        userMemory.addReminder(guild.id, channel.id, author.id, due, task.text);
        return { ok: true, text: `⏰ Reminder set for <t:${Math.floor(due / 1000)}:R>!` };
      }
    }
    if (act === 'music_play' && task.query) {
      const state = getGuildMusicState(guild.id);
      if (state.locked && !canControlMusic(member, guild)) {
        return { ok: false, text: '🔒 **Music controls are locked!** Only staff/VIP roles can play tracks.' };
      }
      const vc = member?.voice?.channel || getQueue(guild.id)?.voiceChannel || guild.channels.cache.get(state.voiceChannelId);
      if (!vc || !vc.isVoiceBased()) {
        return { ok: false, text: '❌ Koi Voice Channel active nahi hai — pehle `/join` use karo!' };
      }
      const res = await enqueueQueryTracks(guild, vc, member.user, String(task.query).trim());
      return { ok: true, text: res.message };
    }
    if (act === 'music_skip' || act === 'music_pause' || act === 'music_resume' || act === 'music_volume') {
      const state = getGuildMusicState(guild.id);
      if (state.locked && !canControlMusic(member, guild)) {
        return { ok: false, text: '🔒 **Music controls are locked!**' };
      }
      const q = getQueue(guild.id);
      if (!q) return { ok: false, text: '❌ Koi active music queue nahi hai.' };
      if (act === 'music_skip') { q.skip(); return { ok: true, text: '⏭️ Skipped to next track!' }; }
      if (act === 'music_pause') { q.pause(); return { ok: true, text: '⏸️ Music paused!' }; }
      if (act === 'music_resume') { q.resume(); return { ok: true, text: '▶️ Resumed 24/7 music!' }; }
      if (act === 'music_volume' && Number.isFinite(Number(task.level))) {
        const applied = q.setVolume(Number(task.level));
        return { ok: true, text: `🔊 Volume set to \`${applied}%\`!` };
      }
    }
    if (act === 'announce') {
      if (!ann.canAnnounce(author.id, member, guild)) {
        return { ok: false, text: '❌ Announcement access sirf **DANGERxDEV**, **Vault_OP**, **Zyren**, ya **Manage Messages / Admin** staff ke liye active hai!' };
      }
      let draft = String(task.content || task.message || '').trim();
      const referenceParts = Array.isArray(task.referenceParts) ? task.referenceParts : [];
      if (!draft && !referenceParts.length) {
        return { ok: false, text: '❌ Announcement content ya reference image empty hai — text/image bhejo ya `/announce` use karo!' };
      }
      if (task.title && draft && !/^#{1,3}\s/m.test(draft)) {
        draft = `# :fx_crown: **${String(task.title).trim()}**\n\n${draft}`;
      }
      const channels = ann.resolveTargetChannels(guild, task.channels || task.target || task.channelId || 'announcements', channel);
      if (!channels.length) {
        return { ok: false, text: '❌ Target announcement channel nahi mila (`#announcements`, `#advertisement`, ya `both` likho).' };
      }

      const pingMode = task.ping || (/@everyone/i.test(draft) ? 'auto' : 'spoiler_everyone');
      const styleKey = ann.ANNOUNCEMENT_STYLES[task.style] ? task.style : (referenceParts.length ? 'recreate_ref' : 'auto_hype');
      const tweakNote = String(task.tweak || task.instructions || '').trim();
      const client = message.client || guild.client;
      const shouldPolish = Boolean(task.polish || task.style || tweakNote || referenceParts.length);
      const formatted = shouldPolish
        ? await ann.polishAnnouncementWithGemini(draft, {
            guild,
            client,
            titleHint: task.title || '',
            pingMode,
            styleKey,
            tweakNote,
            referenceParts,
          })
        : await ann.prepareAnnouncementText(draft, guild, client, { pingMode });

      const files = task.attachUploadedImage
        ? [...(message.attachments?.values?.() || [])]
            .filter(a => a?.url && (/^image\//i.test(a.contentType || '') || /\.(?:png|jpe?g|webp|gif)$/i.test(a.name || '')))
            .slice(0, 4)
            .map(a => ({ attachment: a.url, name: a.name || 'banner.png' }))
        : [];

      if (task.preview !== false) {
        const pid = ann.createPendingRecord({
          type: 'preview',
          actorId: author.id,
          guildId: guild.id,
          channelIds: channels.map(c => c.id),
          content: formatted,
          rawDraft: draft,
          titleHint: task.title || '',
          styleKey,
          pingMode,
          referenceParts,
          files,
        });
        const targetLabel = channels.map(c => `<#${c.id}>`).join(' & ');
        const styleBadge = ann.ANNOUNCEMENT_STYLES[styleKey]?.label || styleKey;
        return {
          ok: true,
          previewPayload: {
            content: `**Announcement Preview** (${styleBadge}) → ${targetLabel}\n\n${formatted.slice(0, 1700)}`,
            components: ann.buildPreviewComponents(pid, true, styleKey),
            files,
            allowedMentions: { parse: [], repliedUser: false },
          },
          text: `📣 **Preview Ready** for ${targetLabel} — Modify/Style-Switch/Post buttons use karo!`,
        };
      }

      const res = await ann.publishAnnouncement({
        guild,
        actorMember: member,
        actorUser: author,
        channels,
        content: formatted,
        files,
      });
      if (!res.posted.length) {
        return { ok: false, text: `❌ Announcement post nahi ho saki: ${res.errors.join(' | ') || 'Unknown error'}` };
      }
      const undoId = ann.createPendingRecord({
        type: 'undo',
        actorId: author.id,
        guildId: guild.id,
        posted: res.posted,
      });
      const linkSummary = res.posted.map(p => `<#${p.channelId}> → ${p.url}`).join('\n');
      const errNote = res.errors.length ? `\n⚠️ Failed: ${res.errors.join(' | ')}` : '';
      return {
        ok: true,
        text: `📣 **Announcement Live!**\n${linkSummary}${errNote}`,
        components: ann.buildUndoComponent(undoId),
      };
    }

    if (act === 'dm_reply' || act === 'proxy_send') {
      if (author.id !== FOUNDER_ID && author.id !== VAULT_OWNER_ID) {
        return { ok: false, text: '🔒 Direct DM / Personal-behalf reply sending sirf **DANGERxDEV** aur **Vault_OP** ke liye active hai!' };
      }
      const replyBody = String(task.content || task.message || '').trim();
      if (!replyBody) {
        return { ok: false, text: '❌ Reply message empty hai — batao kya bhejna hai!' };
      }

      const client = message.client || guild.client;
      const targetHint = String(task.target || task.targetUserId || task.username || '').trim();
      let targetMember = targetHint ? await resolveTargetMember(guild, message, targetHint, targetHint) : null;
      let targetChannelId = task.channelId || null;
      let targetMessageId = task.replyToMessageId || null;

      // Also inspect Founder Radar recent alerts if owner refers to someone who just pinged them!
      if ((!targetMember || !targetChannelId) && author.id === FOUNDER_ID) {
        const recentAlerts = founderRadar.getRecentFounderAlerts(8).slice().reverse();
        const needle = targetHint.toLowerCase().replace(/^@/, '');
        const matchedAlert = recentAlerts.find(a =>
          !needle ||
          String(a.authorId) === needle ||
          String(a.username || '').toLowerCase().includes(needle) ||
          String(a.authorLabel || '').toLowerCase().includes(needle)
        ) || recentAlerts[0];
        if (matchedAlert) {
          if (!targetMember) {
            targetMember = guild.members.cache.get(matchedAlert.authorId) || await guild.members.fetch(matchedAlert.authorId).catch(() => null);
          }
          if (!targetChannelId && matchedAlert.channelId) targetChannelId = matchedAlert.channelId;
          const jumpM = String(matchedAlert.jumpUrl || '').match(/\/(\d{17,20})$/);
          if (!targetMessageId && jumpM) targetMessageId = jumpM[1];
        }
      }

      const destMode = String(task.destination || (message.guild ? 'channel' : 'dm')).toLowerCase();
      if (!targetMember && destMode === 'dm') {
        return { ok: false, text: '❌ Target member nahi mila — user ka exact `@name` ya ID do.' };
      }

      let destChannel = null;
      if (destMode === 'channel') {
        destChannel = (targetChannelId && guild.channels.cache.get(targetChannelId)) ||
          (task.channel ? ann.resolveTargetChannels(guild, task.channel, channel)[0] : null) ||
          (message.guild ? channel : null);
        if (!destChannel || typeof destChannel.send !== 'function') {
          return { ok: false, text: '❌ Target server channel nahi mila.' };
        }
      }

      const senderName = author.id === FOUNDER_ID ? 'DANGERxDEV' : 'Vault_OP';
      const sendNow = Boolean(task.sendNow);

      if (!sendNow) {
        const dmId = ann.createPendingRecord({
          type: 'dm_proxy',
          actorId: author.id,
          guildId: guild.id,
          destMode,
          targetUserId: targetMember?.id || null,
          targetLabel: targetMember?.displayName || targetMember?.user?.username || targetHint || 'Member',
          channelId: destChannel?.id || null,
          replyToMessageId: targetMessageId || null,
          content: replyBody,
          senderName,
        });
        const destLabel = destMode === 'dm'
          ? `DM → <@${targetMember.id}> (\`${targetMember.user.username}\`)`
          : `<#${destChannel.id}>${targetMember ? ` (to <@${targetMember.id}>)` : ''}`;
        return {
          ok: true,
          previewPayload: {
            content: `💬 **Reply-On-Behalf Preview** (${destLabel})\n\n${replyBody.slice(0, 1750)}`,
            components: ann.buildDmProxyPreviewComponents(dmId),
            allowedMentions: { parse: [], repliedUser: false },
          },
          text: `💬 **Preview Ready** for ${destLabel}`,
        };
      }

      if (destMode === 'dm') {
        const u = targetMember?.user || await client.users.fetch(targetMember.id).catch(() => null);
        if (!u) return { ok: false, text: '❌ User DM fetch nahi ho saka.' };
        await u.send({
          content: `💬 **Message from ${senderName}:**\n${replyBody}`,
          allowedMentions: { parse: [] },
        });
        return { ok: true, text: `📤 **Sent DM** to <@${u.id}> (\`${u.username}\`) on your behalf!` };
      }

      const sent = await destChannel.send({
        content: targetMember && !new RegExp(`<@!?${targetMember.id}>`).test(replyBody)
          ? `<@${targetMember.id}> ${replyBody}`
          : replyBody,
        reply: targetMessageId ? { messageReference: targetMessageId, failIfNotExists: false } : undefined,
        allowedMentions: targetMember ? { users: [targetMember.id], repliedUser: true } : { parse: [] },
      });
      return { ok: true, text: `📤 **Posted Reply** in <#${destChannel.id}> → https://discord.com/channels/${guild.id}/${destChannel.id}/${sent.id}` };
    }
  } catch (err) {
    return { ok: false, text: `⚠️ Task error: ${err.message}` };
  }
  return null;
}

async function handleTaskButtonInteraction(interaction, fallbackGuild = null) {
  const { customId, user } = interaction;
  const guild = interaction.guild || fallbackGuild;

  if (customId.startsWith('ann_post:') || customId.startsWith('ann_modify:') || customId.startsWith('ann_repolish:') || customId.startsWith('ann_cancel:') || customId.startsWith('ann_undo:')) {
    const [kind, recId] = customId.split(':');
    const rec = ann.getPendingRecord(recId);
    if (!rec) {
      await interaction.reply({ content: '⌛ Announcement session expired — dobara `/announce` ya message bhejo.', flags: MessageFlags.Ephemeral }).catch(() => {});
      return true;
    }
    const targetGuild = guild || interaction.client.guilds.cache.get(rec.guildId);
    const member = targetGuild ? (targetGuild.members.cache.get(user.id) || await targetGuild.members.fetch(user.id).catch(() => null)) : null;
    if (rec.actorId !== user.id && !isTopAuthority(member, targetGuild)) {
      await interaction.reply({ content: '❌ Sirf jisne yeh announcement banayi wahi use control kar sakta hai.', flags: MessageFlags.Ephemeral }).catch(() => {});
      return true;
    }

    if (kind === 'ann_modify') {
      const modal = new ModalBuilder()
        .setCustomId(`ann_modify_modal:${recId}`)
        .setTitle('Modify / Improve Announcement');
      const tweakInput = new TextInputBuilder()
        .setCustomId('ann_tweak_note')
        .setLabel('What should I improve or change?')
        .setStyle(TextInputStyle.Paragraph)
        .setRequired(false)
        .setMaxLength(1000)
        .setPlaceholder('e.g. Make it punchier & shorter, change prize to ₹500, add 8PM IST, recreate hype...');
      const draftInput = new TextInputBuilder()
        .setCustomId('ann_direct_body')
        .setLabel('Direct Text Edit (Optional — or leave as-is)')
        .setStyle(TextInputStyle.Paragraph)
        .setRequired(false)
        .setMaxLength(2000)
        .setValue(String(rec.content || '').slice(0, 2000));
      modal.addComponents(
        new ActionRowBuilder().addComponents(tweakInput),
        new ActionRowBuilder().addComponents(draftInput)
      );
      await interaction.showModal(modal);
      return true;
    }

    if (kind === 'ann_cancel') {
      ann.deletePendingRecord(recId);
      await interaction.update({ content: '❎ Announcement cancelled — kuch post nahi hua.', embeds: [], components: [] }).catch(() => {});
      return true;
    }

    if (kind === 'ann_repolish') {
      await interaction.deferUpdate().catch(() => {});
      const styleKey = rec.styleKey || 'recreate_ref';
      const polished = await ann.polishAnnouncementWithGemini(rec.rawDraft || rec.content, {
        guild: targetGuild,
        client: interaction.client,
        titleHint: rec.titleHint || '',
        pingMode: rec.pingMode || 'spoiler_everyone',
        styleKey,
        referenceParts: rec.referenceParts || [],
        previousOutput: rec.content || '',
      });
      rec.content = polished;
      const targetLabel = (rec.channelIds || []).map(id => `<#${id}>`).join(' & ');
      const styleBadge = ann.ANNOUNCEMENT_STYLES[styleKey]?.label || styleKey;
      await interaction.editReply({
        content: `**Updated Preview** (${styleBadge}) → ${targetLabel}\n\n${polished.slice(0, 1700)}`,
        components: ann.buildPreviewComponents(recId, true, styleKey),
        allowedMentions: { parse: [] },
      }).catch(() => {});
      return true;
    }

    if (kind === 'ann_post') {
      await interaction.deferUpdate().catch(() => {});
      const channels = (rec.channelIds || [])
        .map(id => targetGuild?.channels?.cache?.get(id))
        .filter(Boolean);
      const res = await ann.publishAnnouncement({
        guild: targetGuild,
        actorMember: member,
        actorUser: user,
        channels,
        content: rec.content,
        files: rec.files || [],
      });
      ann.deletePendingRecord(recId);
      if (!res.posted.length) {
        await interaction.editReply({
          content: `❌ Announcement post nahi ho saki: ${res.errors.join(' | ') || 'Unknown error'}`,
          components: [],
        }).catch(() => {});
        return true;
      }
      const undoId = ann.createPendingRecord({ type: 'undo', actorId: user.id, guildId: targetGuild.id, posted: res.posted });
      const links = res.posted.map(p => `<#${p.channelId}> → ${p.url}`).join('\n');
      const errNote = res.errors.length ? `\n⚠️ Failed: ${res.errors.join(' | ')}` : '';
      await interaction.editReply({
        content: `📣 **Announcement Live!**\n${links}${errNote}`,
        components: ann.buildUndoComponent(undoId),
        allowedMentions: { parse: [] },
      }).catch(() => {});
      return true;
    }

    if (kind === 'ann_undo') {
      await interaction.deferUpdate().catch(() => {});
      let deleted = 0;
      for (const item of rec.posted || []) {
        const ch = targetGuild?.channels?.cache?.get(item.channelId);
        const msg = ch ? await ch.messages.fetch(item.messageId).catch(() => null) : null;
        if (msg) {
          await msg.delete().then(() => { deleted++; }).catch(() => {});
        }
      }
      ann.deletePendingRecord(recId);
      await interaction.editReply({
        content: `🗑️ **Announcement Deleted!** (${deleted}/${(rec.posted || []).length} message(s) removed.)`,
        components: [],
      }).catch(() => {});
      return true;
    }
  }

  if (customId.startsWith('mem_clear:')) {
    const uid = customId.split(':')[1];
    if (uid !== user.id && user.id !== FOUNDER_ID && user.id !== VAULT_OWNER_ID) {
      await interaction.reply({ content: '❌ Aap sirf apni memory clear kar sakte ho!', flags: MessageFlags.Ephemeral }).catch(() => {});
      return true;
    }
    userMemory.clearUserMemory(uid);
    await interaction.update({ content: '🧹 **Memory cleared!** Fresh start ready hai.', embeds: [], components: [] }).catch(() => {});
    return true;
  }

  if (customId.startsWith('mod_confirm:') || customId.startsWith('mod_cancel:')) {
    const [kind, actId] = customId.split(':');
    const pending = pendingDestructive.get(actId);
    if (!pending) {
      await interaction.reply({ content: '⌛ Confirmation expired.', flags: MessageFlags.Ephemeral }).catch(() => {});
      return true;
    }
    if (pending.actorId !== user.id && !isTopAuthority(interaction.member, guild)) {
      await interaction.reply({ content: '❌ Sirf jisne action request kiya wahi confirm/cancel kar sakta hai.', flags: MessageFlags.Ephemeral }).catch(() => {});
      return true;
    }
    pendingDestructive.delete(actId);

    if (kind === 'mod_cancel') {
      await interaction.update({ content: '❎ Action cancelled.', embeds: [], components: [] }).catch(() => {});
      return true;
    }
    if (Date.now() > pending.expiresAt) {
      await interaction.update({ content: '⌛ Confirmation timed out.', embeds: [], components: [] }).catch(() => {});
      return true;
    }

    const target = guild.members.cache.get(pending.targetId) || await guild.members.fetch(pending.targetId).catch(() => null);
    if (!target || isProtectedUser(guild, pending.targetId)) {
      await interaction.update({ content: '⚠️ Action aborted (member unavailable or protected).', embeds: [], components: [] }).catch(() => {});
      return true;
    }

    try {
      if (pending.action === 'ban') {
        await target.ban({ reason: `${pending.reason} (Confirmed by ${user.username})` });
        await interaction.update({ content: `🔨 <@${pending.targetId}> **BANNED** by <@${user.id}>.\n📝 **Reason:** ${pending.reason}`, embeds: [], components: [] });
      } else {
        await target.kick(`${pending.reason} (Confirmed by ${user.username})`);
        await interaction.update({ content: `👢 <@${pending.targetId}> **KICKED** by <@${user.id}>.\n📝 **Reason:** ${pending.reason}`, embeds: [], components: [] });
      }
    } catch (e) {
      await interaction.update({ content: `❌ Failed: ${e.message}`, embeds: [], components: [] }).catch(() => {});
    }
    return true;
  }

  if (customId.startsWith('dm_proxy_send:') || customId.startsWith('dm_proxy_edit:') || customId.startsWith('dm_proxy_cancel:')) {
    const [kind, dmId] = customId.split(':');
    const rec = ann.getPendingRecord(dmId);
    if (!rec) {
      await interaction.reply({ content: '⌛ Reply preview expired.', flags: MessageFlags.Ephemeral }).catch(() => {});
      return true;
    }
    if (rec.actorId !== user.id) {
      await interaction.reply({ content: '❌ Sirf owner jisne yeh reply banaya wahi send kar sakta hai.', flags: MessageFlags.Ephemeral }).catch(() => {});
      return true;
    }
    if (kind === 'dm_proxy_cancel') {
      ann.deletePendingRecord(dmId);
      await interaction.update({ content: '❎ Reply cancelled.', components: [] }).catch(() => {});
      return true;
    }
    if (kind === 'dm_proxy_edit') {
      const modal = new ModalBuilder()
        .setCustomId(`dm_proxy_modal:${dmId}`)
        .setTitle('Edit Reply Before Sending');
      const inp = new TextInputBuilder()
        .setCustomId('dm_proxy_text')
        .setLabel('Your Reply Message')
        .setStyle(TextInputStyle.Paragraph)
        .setRequired(true)
        .setMaxLength(1800)
        .setValue(String(rec.content || '').slice(0, 1800));
      modal.addComponents(new ActionRowBuilder().addComponents(inp));
      await interaction.showModal(modal);
      return true;
    }
    if (kind === 'dm_proxy_send') {
      await interaction.deferUpdate().catch(() => {});
      ann.deletePendingRecord(dmId);
      const targetGuild = guild || interaction.client.guilds.cache.get(rec.guildId);
      if (rec.destMode === 'dm') {
        const u = await interaction.client.users.fetch(rec.targetUserId).catch(() => null);
        if (!u) {
          await interaction.editReply({ content: '❌ Target user DM unreachable.', components: [] }).catch(() => {});
          return true;
        }
        await u.send({ content: `💬 **Message from ${rec.senderName}:**\n${rec.content}`, allowedMentions: { parse: [] } });
        await interaction.editReply({ content: `📤 **Sent DM** to <@${u.id}> (\`${u.username}\`):\n> ${rec.content.slice(0, 400)}`, components: [], allowedMentions: { parse: [] } }).catch(() => {});
        return true;
      }
      const ch = targetGuild?.channels?.cache?.get(rec.channelId);
      if (!ch) {
        await interaction.editReply({ content: '❌ Target channel not found.', components: [] }).catch(() => {});
        return true;
      }
      const sent = await ch.send({
        content: rec.targetUserId && !new RegExp(`<@!?${rec.targetUserId}>`).test(rec.content)
          ? `<@${rec.targetUserId}> ${rec.content}`
          : rec.content,
        reply: rec.replyToMessageId ? { messageReference: rec.replyToMessageId, failIfNotExists: false } : undefined,
        allowedMentions: rec.targetUserId ? { users: [rec.targetUserId], repliedUser: true } : { parse: [] },
      });
      await interaction.editReply({ content: `📤 **Posted Reply** in <#${ch.id}> → https://discord.com/channels/${targetGuild.id}/${ch.id}/${sent.id}`, components: [], allowedMentions: { parse: [] } }).catch(() => {});
      return true;
    }
  }

  return false;
}

async function handleTaskSelectInteraction(interaction, fallbackGuild = null) {
  const { customId, user } = interaction;
  if (!customId.startsWith('ann_style:')) return false;
  const recId = customId.split(':')[1];
  const rec = ann.getPendingRecord(recId);
  if (!rec) {
    await interaction.reply({ content: '⌛ Announcement session expired — `/announce` dobara chalao.', flags: MessageFlags.Ephemeral }).catch(() => {});
    return true;
  }
  const targetGuild = interaction.guild || fallbackGuild || interaction.client.guilds.cache.get(rec.guildId);
  const member = targetGuild ? (targetGuild.members.cache.get(user.id) || await targetGuild.members.fetch(user.id).catch(() => null)) : null;
  if (rec.actorId !== user.id && !isTopAuthority(member, targetGuild)) {
    await interaction.reply({ content: '❌ Sirf author ya admin style switch kar sakta hai.', flags: MessageFlags.Ephemeral }).catch(() => {});
    return true;
  }

  const styleKey = interaction.values?.[0] || 'auto_hype';
  await interaction.deferUpdate().catch(() => {});
  rec.styleKey = styleKey;
  const styled = await ann.polishAnnouncementWithGemini(rec.rawDraft || rec.content, {
    guild: targetGuild,
    client: interaction.client,
    titleHint: rec.titleHint || '',
    pingMode: rec.pingMode || 'spoiler_everyone',
    styleKey,
    referenceParts: rec.referenceParts || [],
    previousOutput: styleKey === 'format_only' ? '' : (rec.content || ''),
  });
  rec.content = styled;
  const targetLabel = (rec.channelIds || []).map(id => `<#${id}>`).join(' & ');
  const styleBadge = ann.ANNOUNCEMENT_STYLES[styleKey]?.label || styleKey;
  await interaction.editReply({
    content: `**Announcement Preview** (${styleBadge}) → ${targetLabel}\n\n${styled.slice(0, 1700)}`,
    components: ann.buildPreviewComponents(recId, true, styleKey),
    allowedMentions: { parse: [] },
  }).catch(() => {});
  return true;
}

async function handleTaskModalInteraction(interaction, fallbackGuild = null) {
  const { customId, user } = interaction;
  if (customId.startsWith('ann_modify_modal:')) {
    const recId = customId.split(':')[1];
    const rec = ann.getPendingRecord(recId);
    if (!rec) {
      await interaction.reply({ content: '⌛ Announcement session expired.', flags: MessageFlags.Ephemeral }).catch(() => {});
      return true;
    }
    const targetGuild = interaction.guild || fallbackGuild || interaction.client.guilds.cache.get(rec.guildId);
    const tweakNote = interaction.fields.getTextInputValue('ann_tweak_note')?.trim() || '';
    const directBody = interaction.fields.getTextInputValue('ann_direct_body')?.trim() || '';
    await interaction.deferUpdate().catch(() => {});

    const styleKey = rec.styleKey || 'auto_hype';
    let updated;
    if (tweakNote) {
      updated = await ann.polishAnnouncementWithGemini(rec.rawDraft || directBody || rec.content, {
        guild: targetGuild,
        client: interaction.client,
        titleHint: rec.titleHint || '',
        pingMode: rec.pingMode || 'spoiler_everyone',
        styleKey,
        tweakNote,
        referenceParts: rec.referenceParts || [],
        previousOutput: directBody || rec.content,
      });
    } else {
      updated = await ann.prepareAnnouncementText(directBody || rec.content, targetGuild, interaction.client, { pingMode: rec.pingMode || 'spoiler_everyone' });
    }
    rec.content = updated;
    const targetLabel = (rec.channelIds || []).map(id => `<#${id}>`).join(' & ');
    const styleBadge = ann.ANNOUNCEMENT_STYLES[styleKey]?.label || styleKey;
    await interaction.editReply({
      content: `**Modified Preview** (${styleBadge}) → ${targetLabel}\n\n${updated.slice(0, 1700)}`,
      components: ann.buildPreviewComponents(recId, true, styleKey),
      allowedMentions: { parse: [] },
    }).catch(() => {});
    return true;
  }

  if (customId.startsWith('dm_proxy_modal:')) {
    const dmId = customId.split(':')[1];
    const rec = ann.getPendingRecord(dmId);
    if (!rec) {
      await interaction.reply({ content: '⌛ Reply session expired.', flags: MessageFlags.Ephemeral }).catch(() => {});
      return true;
    }
    const edited = interaction.fields.getTextInputValue('dm_proxy_text')?.trim();
    if (edited) rec.content = edited;
    await interaction.deferUpdate().catch(() => {});
    const destLabel = rec.destMode === 'dm'
      ? `DM → <@${rec.targetUserId}> (\`${rec.targetLabel}\`)`
      : `<#${rec.channelId}>`;
    await interaction.editReply({
      content: `💬 **Edited Reply Preview** (${destLabel})\n\n${rec.content.slice(0, 1750)}`,
      components: ann.buildDmProxyPreviewComponents(dmId),
      allowedMentions: { parse: [], repliedUser: false },
    }).catch(() => {});
    return true;
  }

  return false;
}

module.exports = {
  isProtectedUser,
  isTopAuthority,
  hasChannelPerm,
  canAffectTarget,
  executePurge,
  executeTimeout,
  executeUntimeout,
  executeWarn,
  executeSlowmode,
  executeChannelLock,
  executeNick,
  executeRoleChange,
  createDiscordPoll,
  buildUserInfoResponse,
  buildServerStatsResponse,
  recordUserBurst,
  getUserSpamMetrics,
  executePlayfulSpamTimeout,
  tryFastDiscordTask,
  executeAiPlannedTask,
  handleTaskButtonInteraction,
  handleTaskSelectInteraction,
  handleTaskModalInteraction,
};
