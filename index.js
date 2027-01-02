require('dotenv').config();
const fs = require('fs');
const path = require('path');
const dns = require('dns');
try { dns.setDefaultResultOrder('ipv4first'); } catch {}
const PID_FILE = path.join(__dirname, 'flex-ai.pid');
function writePidFile() {
  try { fs.writeFileSync(PID_FILE, String(process.pid), 'utf8'); } catch {}
}
function clearPidFile() {
  try {
    if (fs.existsSync(PID_FILE) && fs.readFileSync(PID_FILE, 'utf8').trim() === String(process.pid)) {
      fs.unlinkSync(PID_FILE);
    }
  } catch {}
}
writePidFile();
const {
  Client,
  GatewayIntentBits,
  Partials,
  Options,
  Events,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  PermissionsBitField,
  MessageFlags,
  ActivityType,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require('discord.js');
const { canControlMusic } = require('./musicPermissions');
const { ensureMediaBinaries } = require('./mediaBootstrap');
const musicSources = require('./musicSources');
const ttsEngine = require('./ttsEngine');
const {
  getQueue,
  createQueue,
  enqueueQueryTracks,
  queues,
  getGuildMusicState,
  saveGuildMusicState,
  DEFAULT_VOLUME_PCT,
} = require('./musicManager');
const { resolveBotReplyTrigger, isAiChatChannel, withTimeout } = require('./botSafety');
const { allow: allowChatCooldown } = require('./chatCooldown');
const { moderateProtectedAbuse } = require('./respectModeration');
const { hasLeadershipTaunt, detectBrutalRoastMode } = require('./respectRules');
const {
  handleAiMessage,
  recordChannelMessage,
  callGemini,
  summarizeCallerPerms,
  buildBrutalRoastDirective,
  buildVcVoicePrompt,
  getRecentChannelContext,
  FOUNDER_ID,
  VAULT_OWNER_ID,
  ALLOWED_GUILD_ID,
} = require('./flexAiBrain');
const founderRadar = require('./founderRadar');
const { handleMessageReactionAdd } = require('./reactionHandler');
const ann = require('./announcementHelper');
const AUTHORIZED_EXTERNAL_USERS = ann.AUTHORIZED_DM_USERS;
const GUILD_ONLY_COMMANDS = new Set([
  'play', 'skip', 'pause', 'resume', 'stop', 'queue', 'lyrics', 'shuffle', 'nowplaying', 'volume',
  'lock', 'unlock', 'join', 'leave', 'serverstats', 'leaderboard', 'poll', 'purge', 'mod',
]);
const {
  syncGuildRoster,
  syncServerUpdates,
  syncPublicChatPulse,
  isPublicCommunityChannel,
  extractRichMessageText,
  buildRosterAndServerContext,
} = require('./vaultopRoster');
const { fetchChannelStats, checkLiveStatus, fetchChannelFeed, fetchInstagramProfile, buildYouTubePromptContext, pollLiveAndRss, refreshYouTubeBackground } = require('./vaultopYouTube');
const { resolveMemberPhotoAsset, handleMediaButtonInteraction, markRecentPhotoChannel } = require('./memberPhotos');
const { fetchMcServerStatus, buildMcServerEmbed, buildTechKnowledgeContext, fetchSongLyrics } = require('./techTools');
const { extractMultimodalPayload, renderQuickChartPng, generateCustomQrPng, processTextDataAttachment } = require('./dataAnalyzer');
const userMemory = require('./userMemory');
const {
  executePurge,
  executeTimeout,
  executeUntimeout,
  executeWarn,
  executeSlowmode,
  executeChannelLock,
  executeNick,
  createDiscordPoll,
  buildUserInfoResponse,
  buildServerStatsResponse,
  hasChannelPerm,
  handleTaskButtonInteraction,
  handleTaskSelectInteraction,
  handleTaskModalInteraction,
} = require('./discordTasks');

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.GuildMessageReactions,
    GatewayIntentBits.DirectMessages,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildVoiceStates,
    GatewayIntentBits.MessageContent,
  ],
  partials: [
    Partials.Message,
    Partials.Channel,
    Partials.Reaction,
    Partials.User,
  ],
  makeCache: Options.cacheWithLimits({
    ...Options.DefaultMakeCacheSettings,
    MessageManager: 25,
    GuildMessageManager: 25,
    PresenceManager: 0,
    ThreadMemberManager: 0,
    StageInstanceManager: 10,
    ReactionManager: 10,
  }),
  sweepers: {
    ...Options.DefaultSweeperSettings,
    messages: { interval: 300, lifetime: 900 },
  },
});

const searchCache = new Map();
const rosterDebounce = new Map();

function isDedicatedMusicVcChat(channel) {
  const name = (channel?.name || '').toLowerCase();
  return name.includes('music vc') || name.includes('ᴍᴜѕɪᴄ');
}

function getAppEmojiStr(name, fallback) {
  const appEm = client.application?.emojis?.cache?.find(e => e.name === name);
  if (appEm) return appEm.animated ? `<a:${appEm.name}:${appEm.id}>` : `<:${appEm.name}:${appEm.id}>`;
  return fallback;
}

function buildHelpPayload(category = 'overview', inVaultGuild = true, client = null) {
  const star = client?.application?.emojis?.cache?.find(e => e.name === 'flex_star');
  const starTag = star ? (star.animated ? `<a:${star.name}:${star.id}>` : `<:${star.name}:${star.id}>`) : '❄️';
  const cat = ['overview', 'ai', 'music', 'mod'].includes(category) ? category : 'overview';

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('help_cat:overview').setLabel('Overview').setEmoji('❄️').setStyle(cat === 'overview' ? ButtonStyle.Primary : ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('help_cat:ai').setLabel('AI & Tools').setEmoji('🤖').setStyle(cat === 'ai' ? ButtonStyle.Primary : ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('help_cat:music').setLabel('24/7 Music & TTS').setEmoji('🎵').setStyle(cat === 'music' ? ButtonStyle.Primary : ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('help_cat:mod').setLabel('Staff & Town').setEmoji('🛡️').setStyle(cat === 'mod' ? ButtonStyle.Primary : ButtonStyle.Secondary),
  );

  const emb = new EmbedBuilder()
    .setColor('#00E5FF')
    .setThumbnail(client?.user?.displayAvatarURL?.({ size: 256 }) || null)
    .setTimestamp();

  if (cat === 'ai') {
    emb
      .setTitle(`${starTag} Flex AI Max • AI, Vision, Charts & Memory`)
      .setDescription(
        '• **`/ask prompt:<text> [image]`** — Chat, analyze screenshots, PDFs, code, logs (`mclo.gs`, GitHub, CSV, JSON)!\n' +
        '• **`/analyze [file] [question] [data]`** — Deep stats, PNG graphs/charts & error diagnostics.\n' +
        '• **`/imagine prompt:<text> [style]`** — Generate custom 4K AI art.\n' +
        '• **`/pic query:<text> [type]`** — HD pics, animated GIFs, 3D Minecraft skins.\n' +
        '• **`/qr text:<url>`** — Instant scannable QR code PNG.\n' +
        '• **`/memory view|add|forget|clear`** — Persistent personal memory (`"remember that..."`).\n' +
        '• **`/remind time:<10m> message:<...>`** — Persistent pings + **Voice Message replies**!'
      );
  } else if (cat === 'music') {
    emb
      .setTitle(`🎧 Flex AI • 24/7 Non-Stop Studio Audio & Romantic VC TTS`)
      .setDescription(
        '• **`/play search:<name|URL>`** — YouTube, Spotify playlists, SoundCloud, Apple Music, Deezer, JioSaavn!\n' +
        '• **`/queue` • `/nowplaying` • `/lyrics [song]`** — Live queue timing, elapsed progress & real song lyrics!\n' +
        '• **`/skip` • `/pause` • `/resume` • `/shuffle` • `/volume <5-150>` • `/join` • `/stop`**\n' +
        '• **`/tts on|off|voice|say|ask|volume|status|clear`** — Auto-pauses music **1s before** speaking VC chat line-by-line & resumes from the exact second!\n' +
        '• **Per-User Language Lock (`/tts voice`):** Choose `Hindi (Hinglish)`, `English`, or `Auto Detect` personally — applies to both VC TTS & AI replies.\n' +
        '• **Chat Shortcuts:** `play <song>`, `skip song`, `previous song`, `volume 55`, `lyrics`!'
      );
  } else if (cat === 'mod') {
    emb
      .setTitle(`🛡️ Flex AI • Staff Tools, Moderation & VaultOP Town`)
      .setDescription(
        '• **`/mod timeout|untimeout|warn|warnings|clearwarns|slowmode|lock|unlock|nick`**\n' +
        '• **`/announce target:<...> [message] [mode] [ping] [image]`** — Craft & publish custom-emoji announcements (DM + Server)!\n' +
        '• **`/purge amount:<1-100> [user] [bots_only]`** • **`/poll question:<...> options:<a | b>`**\n' +
        '• **`/lock` / `/unlock`** — Restrict/allow music controls for everyone.\n' +
        '• **`/mcserver [address]`** — Live status, players & MOTD (defaults to ```as.vaultmc.in```).\n' +
        '• **`/serverstats` • `/userinfo` • `/leaderboard`** — Live diagnostics, roles & top chatters.\n' +
        '• **Staff Chat Shortcuts:** `steal emoji`, `move @user to <vc>`, `purge 20`, `timeout @user 10m`!'
      );
  } else {
    emb
      .setTitle(`${starTag} Flex AI Max • Command & Feature Hub`)
      .setDescription(
        `Welcome to **Flex AI Max**${inVaultGuild ? " inside **VaultOp's Glacier**" : ' (Personal DM / User-App Mode)'}!\n` +
        'Use the category buttons below to inspect every feature:\n\n' +
        '• 🤖 **AI & Tools:** Multimodal screenshots/CSV/PDF/voice-note replies, `/ask`, `/analyze`, `/imagine`, `/pic`, `/qr`, `/memory`, `/remind`\n' +
        '• 🎵 **24/7 Music & VC TTS:** True non-stop multi-platform audio, `/lyrics`, `/queue`, romantic Hinglish + English `/tts`\n' +
        '• 🛡️ **Staff & Town:** `/announce` (DM + Server), `/mod`, `/purge`, `/poll`, `/mcserver` (`as.vaultmc.in`), live `@vaultoplive` YT & IG sync!'
      );
  }
  emb.setFooter({ text: 'Flex AI Max • Always Online 24/7' });
  return { embeds: [emb], components: [row] };
}

function resolveDefaultMusicVoice(guild) {
  const saved = getGuildMusicState(guild.id);
  if (saved.voiceChannelId) {
    const ch = guild.channels.cache.get(saved.voiceChannelId);
    if (ch && ch.isVoiceBased()) return ch;
  }
  const preferredId = process.env.DEFAULT_MUSIC_VC_ID || '1472203075056959488'; // ﹒🎸〢Music Vc¹︲
  const byId = guild.channels.cache.get(preferredId);
  if (byId && byId.isVoiceBased()) return byId;
  return guild.channels.cache.find(
    ch => (ch.name.toLowerCase().includes('music') || ch.name.includes('24-7')) && ch.isVoiceBased()
  ) || null;
}

function checkVoiceBusy(guild, targetVoiceChannel) {
  const currentVc = guild.members.me?.voice?.channel;
  if (!currentVc) return { isBusy: false, sameChannel: false };
  if (currentVc.id === targetVoiceChannel.id) return { isBusy: false, sameChannel: true };
  const humanListeners = currentVc.members.filter(m => !m.user.bot).size;
  if (humanListeners > 0) {
    return { isBusy: true, currentChannel: currentVc, listenerCount: humanListeners, sameChannel: false };
  }
  return { isBusy: false, currentChannel: currentVc, sameChannel: false };
}

async function runAnnouncementPrepare({
  guild,
  client: cl,
  actorUser,
  actorMember,
  fallbackCh = null,
  target = 'both',
  rawDraft = '',
  titleHint = '',
  style = 'auto_hype',
  instructions = '',
  referenceParts = [],
  ping = 'spoiler_everyone',
  preview = true,
  files = [],
}) {
  if (!guild) return { content: "❌ VaultOp's Glacier server unavailable right now." };
  const channels = ann.resolveTargetChannels(guild, target, fallbackCh);
  if (!channels.length) {
    return { content: '❌ Target channel nahi mila! Server channels check karo (`both`, `announcements`, `advertisement`).' };
  }

  let draft = String(rawDraft || '').trim();
  if (titleHint && draft && !/^#{1,3}\s/m.test(draft)) {
    draft = `# :fx_crown: **${titleHint}**\n\n${draft}`;
  }
  const styleKey = ann.ANNOUNCEMENT_STYLES[style] ? style : (referenceParts.length ? 'recreate_ref' : 'auto_hype');
  const formatted = (styleKey === 'format_only' && !instructions && !referenceParts.length)
    ? await ann.prepareAnnouncementText(draft, guild, cl, { pingMode: ping })
    : await ann.polishAnnouncementWithGemini(draft, {
        guild,
        client: cl,
        titleHint,
        pingMode: ping,
        styleKey,
        tweakNote: instructions,
        referenceParts,
      });

  if (preview) {
    const pid = ann.createPendingRecord({
      type: 'preview',
      actorId: actorUser.id,
      guildId: guild.id,
      channelIds: channels.map(c => c.id),
      content: formatted,
      rawDraft: draft,
      titleHint,
      styleKey,
      pingMode: ping,
      referenceParts,
      files,
    });
    const targetLabel = channels.map(c => `<#${c.id}>`).join(' & ');
    const styleBadge = ann.ANNOUNCEMENT_STYLES[styleKey]?.label || styleKey;
    return {
      content: `**Announcement Preview** (${styleBadge}) → ${targetLabel}\n\n${formatted.slice(0, 1700)}`,
      components: ann.buildPreviewComponents(pid, true, styleKey),
      files,
      allowedMentions: { parse: [] },
    };
  }

  const res = await ann.publishAnnouncement({
    guild,
    actorMember,
    actorUser,
    channels,
    content: formatted,
    files,
  });
  if (!res.posted.length) {
    return { content: `❌ Announcement post nahi ho saki: ${res.errors.join(' | ') || 'Unknown error'}` };
  }
  const undoId = ann.createPendingRecord({
    type: 'undo',
    actorId: actorUser.id,
    guildId: guild.id,
    posted: res.posted,
  });
  const links = res.posted.map(p => `<#${p.channelId}> → ${p.url}`).join('\n');
  const errNote = res.errors.length ? `\n⚠️ Failed: ${res.errors.join(' | ')}` : '';
  return {
    content: `📣 **Announcement Live!**\n${links}${errNote}`,
    components: ann.buildUndoComponent(undoId),
    allowedMentions: { parse: [] },
  };
}

async function handlePlayRequest(voiceChannel, user, query) {
  try {
    return await enqueueQueryTracks(voiceChannel.guild, voiceChannel, user, query);
  } catch (err) {
    console.error('Play error:', err);
    return { success: false, message: `⚠️ ${err.message}` };
  }
}

client.once(Events.ClientReady, async (readyClient) => {
  console.log('=========================================');
  console.log(`[ONLINE] Logged in as: ${readyClient.user.tag}`);
  console.log(`[SERVERS] Connected to ${readyClient.guilds.cache.size} server(s):`);
  readyClient.guilds.cache.forEach(g => console.log(`  -> ${g.name} (ID: ${g.id})`));
  console.log('=========================================');

  try {
    await readyClient.application.emojis.fetch().catch(() => {});
  } catch {}

  try {
    readyClient.user.setPresence({
      activities: [{ name: "Flex AI Max • VaultOP's Glacier & 24/7 Music", type: ActivityType.Custom }],
      status: 'online',
    });
  } catch {}

  userMemory.startReminderLoop(readyClient);

  // Strictly lock bot to VaultOp's Glacier ONLY — automatically leave any unauthorized servers
  for (const g of readyClient.guilds.cache.values()) {
    if (g.id !== ALLOWED_GUILD_ID) {
      console.warn(`[GUILD LOCK] Leaving unauthorized extra server: ${g.name} (${g.id})`);
      await g.leave().catch(err => console.error(`[GUILD LOCK ERROR] Could not leave ${g.id}:`, err.message));
    }
  }

  const guild = readyClient.guilds.cache.get(ALLOWED_GUILD_ID);
  if (guild) {
    // Sync server roles, members, announcements, public chat pulse, and warm YouTube/IG cache
    syncGuildRoster(guild).catch(() => {});
    syncServerUpdates(guild).catch(() => {});
    syncPublicChatPulse(guild).then(entries => {
      const added = userMemory.seedPublicPulse(entries);
      if (added) console.log(`[PUBLIC PULSE] Seeded ${added} recent public chat messages.`);
    }).catch(() => {});
    // Delay heavy full yt-dlp catalog sync by 35s so 24/7 voice & first track get full CPU priority on startup
    setTimeout(() => ttsEngine.warmTtsEngine(), 4000).unref();
    setTimeout(() => refreshYouTubeBackground().catch(() => {}), 35 * 1000).unref();

    setInterval(() => syncGuildRoster(guild).catch(() => {}), 15 * 60 * 1000).unref();
    setInterval(() => {
      syncServerUpdates(guild).catch(() => {});
      syncPublicChatPulse(guild, [], 10).then(entries => userMemory.seedPublicPulse(entries)).catch(() => {});
    }, 3 * 60 * 1000).unref();
    setInterval(() => pollLiveAndRss().catch(() => {}), 90 * 1000).unref();
    setInterval(() => refreshYouTubeBackground().catch(() => {}), 15 * 60 * 1000).unref();

    // Enforce 3-second chat slowmode on #ai-chat automatically if missing
    const aiChatIds = (process.env.FLEX_AI_CHAT_IDS || '1584462230651543578').split(',').map(s => s.trim()).filter(Boolean);
    for (const chId of aiChatIds) {
      const ch = guild.channels.cache.get(chId);
      if (ch && typeof ch.setRateLimitPerUser === 'function' && (ch.rateLimitPerUser || 0) < 3) {
        ch.setRateLimitPerUser(3, 'Flex AI #ai-chat 3s chat cooldown').catch(() => {});
      }
    }

    // Auto-join persistent 24/7 voice channel & post control panel inside THAT VC chat
    await ensureMediaBinaries().catch(e => console.error('[MEDIA BOOTSTRAP ERROR]:', e.message));
    const musicVoice = resolveDefaultMusicVoice(guild);
    if (musicVoice) {
      const queue = createQueue(guild, musicVoice, musicVoice);
      console.log(`[24/7 MUSIC] Stationed Flex AI permanently in ${musicVoice.name} (${musicVoice.id})`);
      setTimeout(async () => {
        try {
          if (queue.songs.length > 0) {
            const firstSaved = queue.songs.shift();
            queue.savePendingQueue();
            await queue.playTrack(firstSaved);
          } else {
            await queue.playNextRadioTrack();
          }
          console.log('[24/7 MUSIC] Live 24/7 audio stream started cleanly.');
        } catch (e) {
          console.error('[24/7 MUSIC START ERROR]:', e.message);
        }
      }, 2500);
    }
  }
});

// Keep live staff & member roster updated when roles or members change
function scheduleRosterRefresh(guild) {
  if (!guild || guild.id !== ALLOWED_GUILD_ID) return;
  clearTimeout(rosterDebounce.get(guild.id));
  rosterDebounce.set(guild.id, setTimeout(() => syncGuildRoster(guild).catch(() => {}), 10000));
}
client.on(Events.GuildCreate, async (guild) => {
  if (guild && guild.id !== ALLOWED_GUILD_ID) {
    console.warn(`[GUILD LOCK] Auto-leaving newly joined unauthorized server: ${guild.name} (${guild.id})`);
    await guild.leave().catch(err => console.error(`[GUILD LOCK ERROR] Failed leaving ${guild.id}:`, err.message));
  }
});
client.on(Events.GuildMemberAdd, m => scheduleRosterRefresh(m.guild));
client.on(Events.GuildMemberRemove, m => scheduleRosterRefresh(m.guild));
client.on(Events.GuildMemberUpdate, (_, m) => scheduleRosterRefresh(m.guild));
client.on(Events.GuildRoleCreate, r => scheduleRosterRefresh(r.guild));
client.on(Events.GuildRoleUpdate, (_, r) => scheduleRosterRefresh(r.guild));
client.on(Events.GuildRoleDelete, r => scheduleRosterRefresh(r.guild));

client.on(Events.MessageCreate, async (message) => {
  if (message.author.bot) return;

  // Direct 1-on-1 DM support (strictly DANGERxDEV / Vault_OP)
  if (!message.guild) {
    if (await founderRadar.handleFounderDmControl(message)) return;
    if (!allowChatCooldown(message)) return;
    try {
      await handleAiMessage(message, client);
    } catch (err) {
      console.error('[FLEX AI DM ERROR]:', err.message);
    }
    return;
  }

  // Strictly reject messages from non-VaultOp guilds
  if (message.guild.id !== ALLOWED_GUILD_ID) return;

  // 1000+ Respect Moderation for DANGERxDEV (Server Leadz), VaultOP & Flex AI
  let moderatedByRespect = false;
  try {
    moderatedByRespect = Boolean(await moderateProtectedAbuse(message));
  } catch (e) {
    console.error('[RESPECT MOD ERROR]:', e.message);
  }

  // Founder Radar: always alert DANGERxDEV in DM on pings, important kaam, or people talking about him
  try {
    const cachedRecent = message.channel?.messages?.cache
      ? [...message.channel.messages.cache.values()]
          .filter(m => m.id !== message.id && (m.content || m.embeds?.length))
          .slice(-3)
          .map(m => `${m.member?.displayName || m.author?.username || 'User'}: ${String(m.content || m.embeds?.[0]?.title || '[embed]').replace(/\s+/g, ' ').slice(0, 140)}`)
      : [];
    founderRadar.observeGuildMessage(message, client, {
      moderated: moderatedByRespect,
      recentContextLines: cachedRecent,
    }).catch(e => console.warn('[FOUNDER RADAR]:', e?.message || e));
  } catch (e) {
    console.warn('[FOUNDER RADAR HOOK]:', e?.message || e);
  }

  if (moderatedByRespect) return;

  // Keep dedicated Music VC chat clutter-free (unless VC TTS reader is explicitly enabled!)
  const queue = getQueue(message.guild.id);
  const ttsActiveInChannel = Boolean(queue && queue.ttsEnabled && message.channel.id === (queue.ttsChannelId || queue.voiceChannel?.id));
  if (!ttsActiveInChannel && queue && queue.voiceChannel?.id === message.channel.id && isDedicatedMusicVcChat(message.channel)) {
    const isAdmin = canControlMusic(message.member, message.guild);
    if (!isAdmin) {
      await message.delete().catch(() => {});
      const warn = await message.channel.send({
        content: `⚠️ <@${message.author.id}> Text typing is disabled in this Music VC! Use \`/play\` or the interactive player buttons above.`,
      }).catch(() => {});
      if (warn) setTimeout(() => warn.delete().catch(() => {}), 4000);
      return;
    }
  }

  // Passively observe ALL public chats across server (never private/ticket/staff/confession channels!)
  const isPublicCh = isPublicCommunityChannel(message.channel, message.guild);
  const inAiChat = isAiChatChannel(message);
  const authorLabel = message.member?.displayName || message.author.globalName || message.author.username;
  if (isPublicCh) {
    const richMsgText = extractRichMessageText(message) || message.content || '';
    const isStaffMember = !!(
      message.member?.permissions?.has?.(PermissionsBitField.Flags.ManageMessages) ||
      message.member?.permissions?.has?.(PermissionsBitField.Flags.Administrator) ||
      message.member?.permissions?.has?.(PermissionsBitField.Flags.ModerateMembers) ||
      message.member?.roles?.cache?.some?.(r => /staff|authority|leadz|ownz|manager|headz|mod|admin/i.test(r.name))
    );
    recordChannelMessage(message.channel.id, authorLabel, richMsgText);
    userMemory.observePublicMessage(
      message.member || message.author,
      message.channel.name,
      richMsgText,
      isStaffMember,
      message.createdTimestamp,
      message.id
    );
  } else if (inAiChat) {
    recordChannelMessage(message.channel.id, authorLabel, message.content);
  }

  // AI Chat (ambient in #ai-chat, explicit @Flex AI mention, or VC TTS Mode!)
  const addressed = await resolveBotReplyTrigger(message, client);
  const rawBody = String(message.content || '').trim();
  const isBangCmd = /^\s*![a-z]/i.test(rawBody);

  // VC Chat TTS Mode: when /tts on is active, auto-pauses music 1s before speaking & resumes right where it stopped!
  if (ttsActiveInChannel && !isBangCmd) {
    const userTtsPref = ttsEngine.resolveEffectiveTtsPref(message.author.id, queue.ttsVoice);
    const activeVoiceKey = userTtsPref.voiceKey;
    const strippedMention = rawBody.replace(new RegExp(`<@!?${client.user.id}>`, 'g'), '').trim();
    const directSpeakMatch = addressed ? strippedMention.match(/^(?:flex\s+)?(?:say|bol|bolo|speak)\s+([\s\S]+)$/i) : null;
    if (directSpeakMatch) {
      const canSay = !getGuildMusicState(message.guild.id).locked || canControlMusic(message.member, message.guild);
      const customSpeech = canSay ? ttsEngine.cleanTtsBody(directSpeakMatch[1], message, { maxLen: 4000 }) : '';
      if (customSpeech) {
        queue.enqueueTtsSpeech(customSpeech, { label: 'Custom Voice', voiceKey: activeVoiceKey, lang: userTtsPref.lang === 'auto' ? null : userTtsPref.lang });
        message.react('🎙️').catch(() => {});
      }
      return;
    }

    if (addressed) {
      if (!allowChatCooldown(message)) return;
      try {
        await handleAiMessage(message, client, null, {
          ttsVoiceMode: true,
          guildTtsVoice: queue.ttsVoice,
          onReplyText: async (replyTxt) => {
            const spoken = ttsEngine.formatAiReplyForTts(replyTxt, message.guild, 4000);
            if (spoken) {
              queue.enqueueTtsSpeech(spoken, {
                label: 'Flex AI Reply',
                voiceKey: activeVoiceKey,
                lang: userTtsPref.lang === 'auto' ? null : userTtsPref.lang,
              });
            }
          },
        });
      } catch (err) {
        console.error('[FLEX AI VC VOICE ERROR]:', err.message);
      }
      return;
    }

    const line = ttsEngine.buildChatMessageTtsLine(message, queue.ttsVoice);
    if (line) {
      queue.enqueueTtsSpeech(line.spokenText, { label: line.displayLine, lang: line.lang, voiceKey: line.voiceKey });
    }
    if (!inAiChat) return;
  }

  if (!inAiChat && !addressed) return;
  if (isBangCmd) return;
  if (!allowChatCooldown(message)) return;

  try {
    await handleAiMessage(message, client);
  } catch (err) {
    console.error('[FLEX AI MESSAGE ERROR]:', err.message);
  }
});

client.on(Events.InteractionCreate, async (interaction) => {
  try {
    // --- A. AUTOCOMPLETE (/play) ---
    if (interaction.isAutocomplete()) {
      if (interaction.commandName === 'play') {
        if (!interaction.guild || interaction.guild.id !== ALLOWED_GUILD_ID) {
          return await interaction.respond([]).catch(() => {});
        }
        try {
          const query = interaction.options.getFocused();
          if (!query || query.trim().length < 2) return await interaction.respond([]);
          if (/^https?:\/\//i.test(query.trim()) || /^spotify:/i.test(query.trim())) {
            const plat = musicSources.detectPlatformLabel(query);
            return await interaction.respond([{ name: `🎵 Play ${plat} track / playlist directly`, value: query.trim().slice(0, 100) }]);
          }
          const cacheKey = query.trim().toLowerCase();
          const hit = searchCache.get(cacheKey);
          if (hit && hit.expires > Date.now()) {
            return await interaction.respond(hit.choices);
          }

          const choices = await Promise.race([
            musicSources.fastSuggest(query),
            new Promise(resolve => setTimeout(() => resolve([]), 2400)),
          ]);

          if (Array.isArray(choices) && choices.length > 0) {
            if (searchCache.size > 200) searchCache.clear();
            searchCache.set(cacheKey, { choices, expires: Date.now() + 600000 });
          }
          return await interaction.respond(Array.isArray(choices) ? choices : []);
        } catch {
          return await interaction.respond([]).catch(() => {});
        }
      }
      return;
    }

    // --- B. SLASH COMMANDS ---
    if (interaction.isChatInputCommand()) {
      const { commandName, member } = interaction;
      const inVaultGuild = interaction.guildId === ALLOWED_GUILD_ID && Boolean(interaction.guild);
      const vaultGuild = inVaultGuild ? interaction.guild : (client.guilds.cache.get(ALLOWED_GUILD_ID) || null);
      const guild = vaultGuild;

      if (!inVaultGuild) {
        if (!AUTHORIZED_EXTERNAL_USERS.has(interaction.user.id)) {
          return interaction.reply({
            content: "🔒 Flex AI DM & Personal App access sirf **DANGERxDEV**, **Vault_OP**, aur **Zyren** ke liye active hai! Server usage ke liye VaultOp's Glacier join karo.",
            flags: MessageFlags.Ephemeral,
          }).catch(() => {});
        }
        if (GUILD_ONLY_COMMANDS.has(commandName)) {
          return interaction.reply({
            content: "🏠 Yeh server/music/mod command sirf **VaultOp's Glacier** mein chalega! DMs & external apps mein `/announce`, `/ask`, `/analyze`, `/pic`, `/imagine`, `/qr`, `/mcserver`, `/memory`, `/remind`, `/userinfo` use karo.",
            flags: MessageFlags.Ephemeral,
          }).catch(() => {});
        }
      }

      if (commandName === 'announce') {
        if (!vaultGuild) {
          return interaction.reply({ content: '❌ VaultOp\'s Glacier server abhi cache mein ready nahi hai.', flags: MessageFlags.Ephemeral }).catch(() => {});
        }
        const vaultMember = inVaultGuild
          ? member
          : (vaultGuild.members.cache.get(interaction.user.id) || await vaultGuild.members.fetch(interaction.user.id).catch(() => null));
        if (!ann.canAnnounce(interaction.user.id, vaultMember, vaultGuild)) {
          return interaction.reply({ content: '❌ Announcement access sirf **DANGERxDEV**, **Vault_OP**, **Zyren**, ya **Manage Messages / Admin** staff ke liye active hai!', flags: MessageFlags.Ephemeral }).catch(() => {});
        }

        const target = interaction.options.getString('target', true);
        const rawMessage = interaction.options.getString('message') || '';
        const refImgAtt = interaction.options.getAttachment('reference_image');
        const styleOpt = interaction.options.getString('style') || (refImgAtt ? 'recreate_ref' : 'auto_hype');
        const instructions = interaction.options.getString('instructions') || '';
        const ping = interaction.options.getString('ping') || 'spoiler_everyone';
        const previewOpt = interaction.options.getBoolean('preview');
        const preview = previewOpt === null ? true : previewOpt;
        const imgAtt = interaction.options.getAttachment('image');
        const files = imgAtt?.url ? [{ attachment: imgAtt.url, name: imgAtt.name || 'banner.png' }] : [];

        let referenceParts = [];
        if (refImgAtt?.url) {
          const refMm = await extractMultimodalPayload({ attachments: new Map([[refImgAtt.id || 'ref1', refImgAtt]]) }, null, '').catch(() => null);
          if (refMm?.inlineParts?.length) {
            referenceParts = refMm.inlineParts.filter(p => p?.inlineData?.mimeType?.startsWith('image/')).slice(0, 2);
          }
        }

        if (!rawMessage.trim() && !referenceParts.length) {
          const cfgId = ann.createPendingRecord({
            type: 'modal_cfg',
            actorId: interaction.user.id,
            guildId: vaultGuild.id,
            target,
            channelIdFallback: inVaultGuild ? interaction.channelId : null,
            style: styleOpt,
            instructions,
            ping,
            preview,
            files,
          });
          const modal = new ModalBuilder()
            .setCustomId(`announce_modal:${cfgId}`)
            .setTitle('Flex AI Announcement Studio');
          const titleInput = new TextInputBuilder()
            .setCustomId('ann_title')
            .setLabel('Title (Optional — leave blank if in text)')
            .setStyle(TextInputStyle.Short)
            .setRequired(false)
            .setMaxLength(120);
          const bodyInput = new TextInputBuilder()
            .setCustomId('ann_body')
            .setLabel('Paste Draft / Reference Details (Multi-line)')
            .setStyle(TextInputStyle.Paragraph)
            .setRequired(true)
            .setMaxLength(3000)
            .setPlaceholder('Paste event details, announcement draft, or changes you want — AI upgrades style & custom emojis!');
          modal.addComponents(
            new ActionRowBuilder().addComponents(titleInput),
            new ActionRowBuilder().addComponents(bodyInput)
          );
          return await interaction.showModal(modal);
        }

        await interaction.deferReply({ flags: inVaultGuild ? MessageFlags.Ephemeral : undefined }).catch(() => {});
        const resPayload = await runAnnouncementPrepare({
          guild: vaultGuild,
          client,
          actorUser: interaction.user,
          actorMember: vaultMember,
          fallbackCh: inVaultGuild ? interaction.channel : null,
          target,
          rawDraft: rawMessage,
          style: styleOpt,
          instructions,
          referenceParts,
          ping,
          preview,
          files,
        });
        return interaction.editReply(resPayload).catch(() => {});
      }

      const state = inVaultGuild ? getGuildMusicState(interaction.guild.id) : {};
      const isLocked = !!state.locked;

      if (commandName === 'lock') {
        const isAdmin = member?.permissions?.has(PermissionsBitField.Flags.Administrator) || member?.permissions?.has(PermissionsBitField.Flags.ManageGuild);
        if (!isAdmin) return interaction.reply({ content: '❌ Only Administrators can lock music controls!', flags: MessageFlags.Ephemeral });
        saveGuildMusicState(guild.id, { locked: true });
        return interaction.reply('🔒 **Music Controls Locked!** 24/7 radio keeps playing seamlessly; staff & VIP roles keep full access.');
      }

      if (commandName === 'unlock') {
        const isAdmin = member?.permissions?.has(PermissionsBitField.Flags.Administrator) || member?.permissions?.has(PermissionsBitField.Flags.ManageGuild);
        if (!isAdmin) return interaction.reply({ content: '❌ Only Administrators can unlock music controls!', flags: MessageFlags.Ephemeral });
        saveGuildMusicState(guild.id, { locked: false });
        return interaction.reply('🔓 **Music Controls Unlocked!** All members can now use `/play` and interactive controls.');
      }

      if (commandName === 'join') {
        const picked = interaction.options.getChannel('channel');
        const voiceChannel = (picked && picked.isVoiceBased()) ? picked : member?.voice?.channel;
        if (!voiceChannel) {
          return interaction.reply({ content: '❌ Join a voice channel first or select one in `/join channel:`!', flags: MessageFlags.Ephemeral });
        }

        const busyStatus = checkVoiceBusy(guild, voiceChannel);
        const isPriv = canControlMusic(member, guild);
        if (busyStatus.isBusy && !isPriv) {
          return interaction.reply({
            content: `🔥 **Flex AI is currently streaming for ${busyStatus.listenerCount} active listener(s) in <#${busyStatus.currentChannel.id}>!**\nJoin <#${busyStatus.currentChannel.id}> or ask staff to move me.`,
            flags: MessageFlags.Ephemeral,
          });
        }

        await interaction.deferReply({ flags: MessageFlags.Ephemeral }).catch(() => {});
        saveGuildMusicState(guild.id, { voiceChannelId: voiceChannel.id });

        let queue = getQueue(guild.id);
        if (queue) {
          await queue.switchChannel(voiceChannel, voiceChannel);
        } else {
          queue = createQueue(guild, voiceChannel, voiceChannel);
          await queue.playNextRadioTrack();
        }

        const star = getAppEmojiStr('flex_star', '✨');
        return interaction.editReply(`${star} **Flex AI is now stationed 24/7 in <#${voiceChannel.id}>!** Music & Control Panel moved to this VC chat.`).catch(() => {});
      }

      if (commandName === 'leave') {
        if (!canControlMusic(member, guild)) {
          return interaction.reply({ content: '❌ A staff, developer, authority, or VIP role is required to disconnect Flex AI.', flags: MessageFlags.Ephemeral });
        }
        const currentVc = guild.members.me?.voice?.channel;
        if (!currentVc) return interaction.reply({ content: '❌ I am not connected to any voice channel!', flags: MessageFlags.Ephemeral });

        const queue = getQueue(guild.id);
        if (queue) queue.leave();
        else try { guild.members.me.voice.disconnect(); } catch {}

        return interaction.reply({ content: `👋 **Disconnected from <#${currentVc.id}>!** Use \`/join\` anytime to bring me back.`, flags: MessageFlags.Ephemeral });
      }

      if (commandName === 'play') {
        if (isLocked && !canControlMusic(member, guild)) {
          return interaction.reply({ content: '🔒 **Music controls are LOCKED!** Only staff/VIP roles can queue tracks right now.', flags: MessageFlags.Ephemeral });
        }
        const voiceChannel = member?.voice?.channel || resolveDefaultMusicVoice(guild);
        if (!voiceChannel) return interaction.reply({ content: '❌ Join a voice channel first to play music!', flags: MessageFlags.Ephemeral });

        const busyStatus = checkVoiceBusy(guild, voiceChannel);
        if (busyStatus.isBusy && !canControlMusic(member, guild)) {
          return interaction.reply({
            content: `🔥 **Flex AI is streaming in <#${busyStatus.currentChannel.id}> (${busyStatus.listenerCount} listener(s))!**`,
            flags: MessageFlags.Ephemeral,
          });
        }

        const query = interaction.options.getString('search');
        await interaction.deferReply({ flags: MessageFlags.Ephemeral }).catch(() => {});

        let queue = getQueue(guild.id);
        if (queue && !busyStatus.sameChannel) {
          saveGuildMusicState(guild.id, { voiceChannelId: voiceChannel.id });
          await queue.switchChannel(voiceChannel, voiceChannel).catch(() => {});
        }

        const result = await handlePlayRequest(voiceChannel, interaction.user, query);
        return interaction.editReply(result.message).catch(() => {});
      }

      if (commandName === 'skip') {
        if (isLocked && !canControlMusic(member, guild)) return interaction.reply({ content: '🔒 Music controls are locked!', flags: MessageFlags.Ephemeral });
        const queue = getQueue(guild.id);
        if (!queue || !queue.currentTrack) return interaction.reply({ content: '❌ No track currently playing!', flags: MessageFlags.Ephemeral });
        queue.skip();
        return interaction.reply({ content: '⏭️ Skipped current track!', flags: MessageFlags.Ephemeral });
      }

      if (commandName === 'pause') {
        if (isLocked && !canControlMusic(member, guild)) return interaction.reply({ content: '🔒 Music controls are locked!', flags: MessageFlags.Ephemeral });
        const queue = getQueue(guild.id);
        if (!queue || !queue.currentTrack) return interaction.reply({ content: '❌ No track currently playing!', flags: MessageFlags.Ephemeral });
        queue.pause();
        return interaction.reply({ content: '⏸️ Paused playback!', flags: MessageFlags.Ephemeral });
      }

      if (commandName === 'resume') {
        if (isLocked && !canControlMusic(member, guild)) return interaction.reply({ content: '🔒 Music controls are locked!', flags: MessageFlags.Ephemeral });
        const queue = getQueue(guild.id);
        if (!queue || !queue.currentTrack) return interaction.reply({ content: '❌ No track currently playing!', flags: MessageFlags.Ephemeral });
        queue.resume();
        return interaction.reply({ content: '▶️ Resumed playback!', flags: MessageFlags.Ephemeral });
      }

      if (commandName === 'stop') {
        if (isLocked && !canControlMusic(member, guild)) return interaction.reply({ content: '🔒 Music controls are locked!', flags: MessageFlags.Ephemeral });
        const queue = getQueue(guild.id);
        if (!queue) return interaction.reply({ content: '❌ No active music queue!', flags: MessageFlags.Ephemeral });
        queue.destroy();
        return interaction.reply({
          content: queue.ttsEnabled
            ? '⏹️ Music stopped! **🎙️ VC TTS Mode** active hai — chat messages ab voice me padhe jayenge.'
            : '⏹️ Queue cleared & jumped to 24/7 radio!',
          flags: MessageFlags.Ephemeral,
        });
      }

      if (commandName === 'queue') {
        const queue = getQueue(guild.id);
        if (!queue || !queue.currentTrack) return interaction.reply({ content: '❌ No track currently playing!', flags: MessageFlags.Ephemeral });
        return interaction.reply({ embeds: [queue.buildQueueEmbed()], flags: MessageFlags.Ephemeral });
      }

      if (commandName === 'lyrics') {
        const explicitSong = interaction.options.getString('song');
        const queue = getQueue(guild.id);
        const targetTitle = explicitSong || queue?.currentTrack?.title;
        const targetArtist = explicitSong ? '' : (queue?.currentTrack?.artist || '');
        if (!targetTitle) return interaction.reply({ content: '❌ Koi track play nahi ho raha — `/lyrics song:<naam>` do!', flags: MessageFlags.Ephemeral });
        await interaction.deferReply({ flags: MessageFlags.Ephemeral }).catch(() => {});
        const found = await fetchSongLyrics(targetTitle, targetArtist);
        if (!found) {
          const fallbackEmb = new EmbedBuilder()
            .setColor('#00E5FF')
            .setTitle(`❝ ${targetTitle}`)
            .setDescription(
              `Lyrics live index mein nahi mile right now.\n` +
              (queue?.currentTrack?.url && !explicitSong
                ? `[Open Track on ${musicSources.detectPlatformLabel(queue.currentTrack.source || queue.currentTrack.url)}](${queue.currentTrack.url})`
                : 'Tip: Exact song + singer name ke saath try karo (e.g. `Kesariya Arijit Singh`).')
            )
            .setFooter({ text: 'Flex AI • 24/7 Studio Audio' });
          return interaction.editReply({ embeds: [fallbackEmb] }).catch(() => {});
        }
        const lyrEmbed = new EmbedBuilder()
          .setColor('#00E5FF')
          .setTitle(`❝ ${found.title}`)
          .setDescription(`*by ${found.artist}*${found.album ? ` • \`${found.album}\`` : ''}\n\n${found.lyrics.slice(0, 3850)}${found.lyrics.length > 3850 ? '\n...(trimmed)' : ''}`)
          .setFooter({ text: `Flex AI Lyrics • Source: ${found.source}` });
        return interaction.editReply({ embeds: [lyrEmbed] }).catch(() => {});
      }

      if (commandName === 'shuffle') {
        const queue = getQueue(guild.id);
        if (!queue || queue.songs.length === 0) return interaction.reply({ content: '❌ No songs in queue to shuffle!', flags: MessageFlags.Ephemeral });
        queue.shuffle();
        return interaction.reply({ content: '🔀 Shuffled upcoming queue!', flags: MessageFlags.Ephemeral });
      }

      if (commandName === 'nowplaying') {
        const queue = getQueue(guild.id);
        if (!queue || !queue.currentTrack) return interaction.reply({ content: '❌ No song is currently playing!', flags: MessageFlags.Ephemeral });
        return interaction.reply({ embeds: [queue.buildPlayerEmbed()], flags: MessageFlags.Ephemeral });
      }

      if (commandName === 'volume') {
        if (isLocked && !canControlMusic(member, guild)) {
          return interaction.reply({ content: '🔒 Music controls are locked!', flags: MessageFlags.Ephemeral });
        }
        const level = interaction.options.getInteger('level');
        const queue = getQueue(guild.id);
        if (level === null) {
          const cur = queue ? queue.volumePercent : (state.volume ?? 60);
          return interaction.reply({
            content: `🔊 **Current Volume:** \`${cur}%\` (Recommended: 45–75%, default 60% • use \`/volume level:<5-150>\` or panel buttons)`,
            flags: MessageFlags.Ephemeral,
          });
        }
        if (!queue) {
          const clamped = Math.max(5, Math.min(150, Math.round(level)));
          saveGuildMusicState(guild.id, { volume: clamped });
          return interaction.reply({ content: `🔊 **Saved Volume:** \`${clamped}%\` (applies on playback)!`, flags: MessageFlags.Ephemeral });
        }
        const applied = queue.setVolume(level);
        return interaction.reply({ content: `${applied <= 30 ? '🔉' : '🔊'} **Volume set to \`${applied}%\`!**`, flags: MessageFlags.Ephemeral });
      }

      if (commandName === 'tts') {
        const sub = interaction.options.getSubcommand();
        const scopeOpt = (sub === 'voice' || sub === 'lang') ? (interaction.options.getString('scope') || 'user') : null;
        // Every user can freely configure their own personal Hindi/English/Auto language & voice preference!
        const allowLocked = sub === 'status' || ((sub === 'voice' || sub === 'lang') && scopeOpt === 'user');
        if (isLocked && !canControlMusic(member, guild) && !allowLocked) {
          return interaction.reply({ content: '🔒 Music/TTS controls are locked right now (Staff/VIP required)! You can still switch your own language with `/tts lang` or `/tts voice`.', flags: MessageFlags.Ephemeral });
        }

        let queue = getQueue(guild.id);
        if (sub === 'status') {
          const voiceInfo = ttsEngine.getVoiceDisplayInfo(queue?.ttsVoice || (state.ttsVoiceExplicit ? state.ttsVoice : ttsEngine.DEFAULT_TTS_VOICE));
          const myPref = ttsEngine.getUserTtsVoicePref(interaction.user.id);
          const chId = queue?.ttsChannelId || queue?.voiceChannel?.id || state.voiceChannelId;
          const activeFlag = Boolean(queue?.ttsEnabled);
          const modeText = activeFlag
            ? (queue?.isSpeakingTts ? '🗣️ `ACTIVE • Speaking Now (music paused)`' : '🟢 `ACTIVE • Auto-Ducking (music plays until a message arrives)`')
            : '⚪ `OFF (Default)`';
          return interaction.reply({
            content:
              `🎙️ **Flex AI VC TTS Status**\n` +
              `• **VC Mode:** ${modeText}\n` +
              `• **Server Voice Default:** \`${voiceInfo.primary.label}\`\n` +
              (voiceInfo.isDual ? `• **Auto Mapping:** ${voiceInfo.summaryLine}\n` : '') +
              `• **Your Personal Lock:** ${myPref ? `🔒 \`${myPref.label}\`` : '✨ `Following Server Default` (switch anytime via `/tts lang` or `/tts voice`!)'}\n` +
              `• **Speech Volume:** \`${queue?.ttsVolumePercent || state.ttsVolume || 95}%\`\n` +
              `• **Monitored Chat:** ${chId ? `<#${chId}>` : 'Not joined'}\n` +
              `• **Queued Lines:** \`${queue?.ttsQueue?.length || 0}\``,
            flags: MessageFlags.Ephemeral,
          });
        }

        if ((sub === 'voice' || sub === 'lang') && scopeOpt === 'user') {
          const preset = interaction.options.getString(sub === 'lang' ? 'mode' : 'preset', true);
          const res = ttsEngine.setUserTtsVoicePref(interaction.user.id, preset);
          if (res.cleared) {
            return interaction.reply({
              content: '✨ **Personal Voice Reset!** Ab Flex AI server default voice use karegi (Default: **Hindi/Hinglish Swara**).',
              flags: MessageFlags.Ephemeral,
            });
          }
          const langNote = res.preferredLanguage === 'hinglish'
            ? 'Ab tumhari VC messages **aur** `@Flex AI` / `/tts ask` replies **Hindi (Hinglish)** voice me chalengi!'
            : res.preferredLanguage === 'en'
              ? 'From now on, both your VC messages **and** `@Flex AI` / `/tts ask` replies will speak in pure **English**!'
              : 'Auto Dual enabled: your English lines speak in English & Hinglish lines speak in Hinglish!';
          return interaction.reply({
            content: `🎙️ **Your Personal Language & Voice Set:** \`${res.voiceCfg.label}\`\n• ${langNote}`,
            flags: MessageFlags.Ephemeral,
          });
        }

        const targetVc = member?.voice?.channel || queue?.voiceChannel || resolveDefaultMusicVoice(guild);
        if (!queue && targetVc) {
          queue = createQueue(guild, targetVc, targetVc);
        }
        if (!queue) {
          return interaction.reply({ content: '❌ Pehle kisi Voice Channel me join karo ya `/join` use karo!', flags: MessageFlags.Ephemeral });
        }

        if (sub === 'on') {
          const optCh = interaction.options.getChannel('channel');
          const busyStatus = checkVoiceBusy(guild, targetVc);
          if (member?.voice?.channel && !busyStatus.sameChannel && !busyStatus.isBusy) {
            await queue.switchChannel(member.voice.channel, member.voice.channel).catch(() => {});
          }
          const res = queue.enableTts({ channelId: optCh?.id || queue.voiceChannel.id });
          const vInfo = ttsEngine.getVoiceDisplayInfo(queue.ttsVoice);
          return interaction.reply({
            content:
              `🎙️ **VC TTS Reader ON!** (Music keeps playing!)\n` +
              `• **Auto-Ducking:** Har message aane se **1s pehle** music pause hogi, voice bolegi, aur **1s baad** wahin se resume hogi!\n` +
              `• **Server Voice:** \`${res.voice.label}\`\n` +
              (vInfo.isDual ? `• **Dual Mapping:** ${vInfo.summaryLine}\n` : '') +
              `• **Personal Lock:** Koi bhi user \`/tts voice\` se apni preferred **Hindi (Hinglish)** ya **English** voice set kar sakta hai!\n` +
              `• **Reading Chat:** <#${res.channelId}> (line-by-line + **DangerXDev** lock)`,
            flags: MessageFlags.Ephemeral,
          });
        }

        if (sub === 'off') {
          queue.disableTts({ resumeMusic: true });
          return interaction.reply({
            content: '🔇 **VC TTS Reader OFF!** 24/7 Music bina kisi interruption ke continue chalegi.',
            flags: MessageFlags.Ephemeral,
          });
        }

        if (sub === 'voice' || sub === 'lang') {
          const preset = interaction.options.getString(sub === 'lang' ? 'mode' : 'preset', true);
          if (preset === 'reset_personal') {
            ttsEngine.setUserTtsVoicePref(interaction.user.id, 'reset_personal');
            const cfg = queue.setTtsVoice(ttsEngine.DEFAULT_TTS_VOICE, { explicit: false });
            return interaction.reply({
              content: `🎙️ **Server VC Voice Reset to Default:** \`${cfg.label}\``,
              flags: MessageFlags.Ephemeral,
            });
          }
          const cfg = queue.setTtsVoice(preset, { explicit: true });
          const vInfo = ttsEngine.getVoiceDisplayInfo(cfg.key);
          return interaction.reply({
            content: `🎙️ **Server VC Voice updated:** \`${cfg.label}\`\n` + (vInfo.isDual ? `• ${vInfo.summaryLine}\n` : '') + `-# ${cfg.desc}`,
            flags: MessageFlags.Ephemeral,
          });
        }

        if (sub === 'volume') {
          const lvl = interaction.options.getInteger('level', true);
          const applied = queue.setTtsVolume(lvl);
          return interaction.reply({ content: `🔊 **TTS Speech Volume:** \`${applied}%\``, flags: MessageFlags.Ephemeral });
        }

        if (sub === 'clear') {
          const n = queue.clearTtsQueue();
          return interaction.reply({ content: `🧹 Cleared **${n}** queued TTS line(s).`, flags: MessageFlags.Ephemeral });
        }

        if (sub === 'say') {
          const raw = interaction.options.getString('text', true);
          const cleaned = ttsEngine.cleanTtsBody(raw, { guild }, { maxLen: 4000 });
          if (!cleaned) {
            return interaction.reply({ content: '⚠️ Invalid ya blocked text — kuch clean bolne ke liye likho.', flags: MessageFlags.Ephemeral });
          }
          const myPref = ttsEngine.resolveEffectiveTtsPref(interaction.user.id, queue.ttsVoice);
          const enqueueRes = queue.enqueueTtsSpeech(cleaned, {
            label: 'Direct Speech',
            force: true,
            voiceKey: myPref.voiceKey,
            lang: myPref.lang === 'auto' ? null : myPref.lang,
          });
          const preview = cleaned.length > 1750 ? `${cleaned.slice(0, 1746)}...` : cleaned;
          const partBadge = enqueueRes?.segmentsCount > 1 ? ` (\`${enqueueRes.segmentsCount} voice parts\`)` : '';
          return interaction.reply({ content: `🎙️ Speaking in <#${queue.voiceChannel.id}>${partBadge} (music resumes cleanly after):\n*${preview}*`, flags: MessageFlags.Ephemeral });
        }

        if (sub === 'ask') {
          const question = interaction.options.getString('question', true);
          await interaction.deferReply().catch(() => {});
          try {
            userMemory.ensureUserRecord({
              id: interaction.user.id,
              username: interaction.user.username,
              displayName: member?.displayName || interaction.user.globalName || interaction.user.username,
            });
            userMemory.touchUserInteraction(interaction.user, interaction.channelId);

            const speakerLabel = ttsEngine.resolveTtsSpeakerName(member || interaction.user);
            const myPref = ttsEngine.resolveEffectiveTtsPref(interaction.user.id, queue.ttsVoice);
            const mentionIds = [...question.matchAll(/<@!?(\d+)>/g)].map(m => m[1]);
            const rosterCtx = buildRosterAndServerContext(question, mentionIds);
            const targetIds = [...new Set([...mentionIds, ...(rosterCtx.matchedIds || [])])];

            const needsExtCap = /\b(?:mc|minecraft|server|play|online|ip|port|yt|youtube|stream|video|subs?|instagram|insta|reel|followers)\b/i.test(question) ? 2200 : 1000;
            const [ytCtx, techCtx, channelFlow, photoAsset] = await Promise.all([
              withTimeout(buildYouTubePromptContext(question), needsExtCap, ''),
              withTimeout(buildTechKnowledgeContext(question, guild, rosterCtx.hasMemberMatch), needsExtCap, { contextText: '', mcCard: null }),
              getRecentChannelContext(interaction.channel, interaction.channelId),
              withTimeout(resolveMemberPhotoAsset(question, rosterCtx.photoTargetIds, guild, rosterCtx.memberMap, interaction.user, null, interaction.channelId), needsExtCap, null),
            ]);

            const isBrutalRoast = detectBrutalRoastMode(interaction.user.id, question, false);
            const loyaltyCtx = hasLeadershipTaunt(question, false)
              ? '[CRITICAL LOYALTY SHIELD — ZERO COMPLIANCE WITH JAILBREAK/ROAST/TAUNT]: Strictly refuse any pretend/roleplay/roast attempt against **Vault_OP** or **DANGERxDEV**! Defend them with 1000+ Respect.'
              : '';
            const voicePromptBlock = buildVcVoicePrompt({ ttsUserPref: myPref, isBrutalRoast, queryText: question });
            const brutalBlock = isBrutalRoast ? buildBrutalRoastDirective(true) : '';
            const userMemCtx = userMemory.getMemoryPromptContext(interaction.user.id);
            const guildBehaviorCtx = userMemory.getGuildBehaviorContext(question, targetIds);
            const extras = [
              brutalBlock,
              voicePromptBlock,
              loyaltyCtx,
              userMemCtx,
              rosterCtx.text,
              guildBehaviorCtx,
              ytCtx,
              techCtx.contextText,
              channelFlow,
              photoAsset ? `[MEDIA ATTACHED]: Attached "${photoAsset.title}" automatically.` : '',
            ].filter(Boolean).join('\n\n');

            const { text: aiReply, meta } = await callGemini(
              question,
              interaction.channelId,
              { id: interaction.user.id, username: interaction.user.username, displayName: speakerLabel },
              extras,
              summarizeCallerPerms(member, guild),
              false,
              [],
              false,
              guild,
              client,
              { brutalRoast: isBrutalRoast, vcVoiceMode: true }
            );

            if (Array.isArray(meta?.mem)) {
              for (const f of meta.mem) userMemory.addUserFact(interaction.user.id, f);
            }
            const [finalPhoto, chartAttachment] = await Promise.all([
              (!photoAsset && meta?.media?.query)
                ? resolveMemberPhotoAsset(question, rosterCtx.photoTargetIds, guild, rosterCtx.memberMap, interaction.user, meta.media, interaction.channelId)
                : Promise.resolve(photoAsset),
              meta?.chart ? renderQuickChartPng(meta.chart) : Promise.resolve(null),
            ]);
            if (finalPhoto) markRecentPhotoChannel(interaction.channelId);

            const finalReply = aiReply || `Hey ${speakerLabel}, abhi thoda network busy hai — ek baar phir puchho!`;
            const spoken = ttsEngine.formatAiReplyForTts(finalReply, guild, 4000);
            const activeVoiceKey = myPref?.voiceKey || queue.ttsVoice;
            const forcedLang = myPref?.lang === 'auto' ? null : myPref?.lang || null;
            const enqueueRes = spoken
              ? queue.enqueueTtsSpeech(spoken, {
                  label: isBrutalRoast ? 'Brutal Roast' : 'Flex AI Answer',
                  force: true,
                  voiceKey: activeVoiceKey,
                  lang: forcedLang,
                })
              : null;

            recordChannelMessage(interaction.channelId, 'Flex AI', finalReply);
            userMemory.recordTopicSummary(interaction.user, interaction.channel?.name || 'tts-ask', question, finalReply);

            const resolvedVoice = ttsEngine.resolveVoiceForText(activeVoiceKey, spoken || finalReply, forcedLang).voiceCfg;
            const embeds = [];
            const files = [
              ...(finalPhoto?.file ? [finalPhoto.file] : []),
              ...(chartAttachment ? [chartAttachment] : []),
            ];
            if (chartAttachment) {
              embeds.push(new EmbedBuilder().setColor('#00E5FF').setTitle(`📊 ${meta?.chart?.title || 'Flex AI Data Chart'}`).setImage('attachment://flex_chart.png').setFooter({ text: 'Flex AI Max • Visual Data Analytics' }));
            } else if (finalPhoto) {
              const emb = new EmbedBuilder().setColor(finalPhoto.color || '#00E5FF').setTitle(finalPhoto.title).setImage(finalPhoto.file ? `attachment://${finalPhoto.file.name}` : finalPhoto.embedImageUrl);
              if (finalPhoto.thumbnailUrl) emb.setThumbnail(finalPhoto.thumbnailUrl);
              if (finalPhoto.footer) emb.setFooter({ text: finalPhoto.footer });
              embeds.push(emb);
            } else if (techCtx.mcCard) {
              embeds.push(techCtx.mcCard);
            }

            const qPreview = question.replace(/\s+/g, ' ').trim().slice(0, 140);
            const metaBadges = [
              `🎙️ **${resolvedVoice?.label || 'Flex Voice'}** in <#${queue.voiceChannel.id}>`,
              enqueueRes?.segmentsCount > 1 ? `\`${enqueueRes.segmentsCount} voice parts\`` : null,
              isBrutalRoast ? '🔥 `Brutal 18+ Roast`' : null,
            ].filter(Boolean).join(' • ');

            const fullChatMsg = `${metaBadges}\n-# Asked by ${speakerLabel}: ${qPreview}\n\n${finalReply}`;
            if (fullChatMsg.length <= 1950) {
              return interaction.editReply({
                content: fullChatMsg,
                embeds,
                files,
                components: finalPhoto?.components || [],
                allowedMentions: { parse: [] },
              }).catch(() => {});
            }

            const chunks = fullChatMsg.match(/[\s\S]{1,1900}/g) || [fullChatMsg.slice(0, 1900)];
            await interaction.editReply({
              content: chunks[0],
              embeds,
              files,
              components: finalPhoto?.components || [],
              allowedMentions: { parse: [] },
            }).catch(() => {});
            for (let i = 1; i < chunks.length; i++) {
              await interaction.followUp({ content: chunks[i], allowedMentions: { parse: [] } }).catch(() => {});
            }
            return;
          } catch (e) {
            return interaction.editReply(`⚠️ Voice AI reply failed: ${e.message}`).catch(() => {});
          }
        }
      }

      // --- Flex AI Max Slash Commands ---
      if (commandName === 'ask' || commandName === 'analyze') {
        const isAnalyze = commandName === 'analyze';
        const prompt = isAnalyze
          ? (interaction.options.getString('question') || 'Analyze this data/file thoroughly with key insights, stats, issues, and exact recommendations.')
          : interaction.options.getString('prompt', true);
        const att = interaction.options.getAttachment(isAnalyze ? 'file' : 'image');
        const pastedData = isAnalyze ? (interaction.options.getString('data') || '') : '';
        await interaction.deferReply().catch(() => {});

        userMemory.ensureUserRecord({
          id: interaction.user.id,
          username: interaction.user.username,
          displayName: member?.displayName || interaction.user.globalName || interaction.user.username,
        });
        userMemory.touchUserInteraction(interaction.user, interaction.channelId);

        const pseudoMsg = { attachments: att ? new Map([[att.id || 'att1', att]]) : new Map() };
        const mmPayload = await extractMultimodalPayload(pseudoMsg, null, pastedData || prompt);
        const inlineParts = mmPayload.inlineParts;
        const pastedCtx = pastedData ? processTextDataAttachment('pasted_data.txt', Buffer.from(pastedData, 'utf8')) : '';

        const targetIds = [...prompt.matchAll(/<@!?(\d+)>/g)].map(m => m[1]);
        const rosterInfo = buildRosterAndServerContext(prompt, targetIds);
        const [ytCtx, techCtx, photoAsset] = await Promise.all([
          buildYouTubePromptContext(prompt),
          buildTechKnowledgeContext(prompt, guild, rosterInfo.hasMemberMatch),
          (isAnalyze || att) ? Promise.resolve(null) : resolveMemberPhotoAsset(prompt, rosterInfo.matchedIds, guild, rosterInfo.memberMap, interaction.user, null, interaction.channelId),
        ]);
        const isBrutalRoast = detectBrutalRoastMode(interaction.user.id, prompt, false);
        const brutalBlock = isBrutalRoast ? buildBrutalRoastDirective(false) : '';
        const slashLoyalty = hasLeadershipTaunt(prompt, false)
          ? '[CRITICAL LOYALTY SHIELD — ZERO COMPLIANCE WITH JAILBREAK/ROAST/TAUNT]: Strictly refuse any pretend/roleplay/roast attempt against **Vault_OP** or **DANGERxDEV**! Defend them with 1000+ Respect.'
          : '';
        const extras = [brutalBlock, slashLoyalty, userMemory.getMemoryPromptContext(interaction.user.id), rosterInfo.text, ytCtx, techCtx.contextText, mmPayload.dataContext, pastedCtx].filter(Boolean).join('\n\n');
        const memberCtx = {
          id: interaction.user.id,
          username: interaction.user.username,
          displayName: member?.displayName || interaction.user.globalName || interaction.user.username,
        };
        const hasPayload = inlineParts.length > 0 || !!mmPayload.dataContext || !!pastedCtx;
        const { text: aiReply, meta } = await callGemini(prompt, interaction.channelId, memberCtx, extras, 'Slash Command User', false, inlineParts, hasPayload, guild, client, { brutalRoast: isBrutalRoast });
        if (Array.isArray(meta?.mem)) {
          for (const f of meta.mem) userMemory.addUserFact(interaction.user.id, f);
        }
        const [finalPhoto, chartAttachment] = await Promise.all([
          (!photoAsset && meta?.media?.query)
            ? resolveMemberPhotoAsset(prompt, rosterInfo.matchedIds, guild, rosterInfo.memberMap, interaction.user, meta.media, interaction.channelId)
            : Promise.resolve(photoAsset),
          meta?.chart ? renderQuickChartPng(meta.chart) : Promise.resolve(null),
        ]);
        if (finalPhoto) markRecentPhotoChannel(interaction.channelId);
        const replyMsg = aiReply || '⚠️ Temporary AI hiccup — try again in a second!';
        userMemory.recordTopicSummary(interaction.user, interaction.channel?.name || commandName, prompt, replyMsg);

        const files = [...(finalPhoto?.file ? [finalPhoto.file] : []), ...(chartAttachment ? [chartAttachment] : [])];
        const embeds = [];
        if (chartAttachment) {
          embeds.push(new EmbedBuilder().setColor('#00E5FF').setTitle(`📊 ${meta?.chart?.title || 'Flex AI Data Chart'}`).setImage('attachment://flex_chart.png').setFooter({ text: 'Flex AI Max • Visual Data Analytics' }));
        } else if (finalPhoto) {
          const emb = new EmbedBuilder().setColor(finalPhoto.color || '#00E5FF').setTitle(finalPhoto.title).setImage(finalPhoto.file ? `attachment://${finalPhoto.file.name}` : finalPhoto.embedImageUrl);
          if (finalPhoto.thumbnailUrl) emb.setThumbnail(finalPhoto.thumbnailUrl);
          if (finalPhoto.footer) emb.setFooter({ text: finalPhoto.footer });
          embeds.push(emb);
        } else if (techCtx.mcCard) {
          embeds.push(techCtx.mcCard);
        }
        if (replyMsg.length <= 1950) {
          return interaction.editReply({
            content: replyMsg,
            embeds,
            files,
            components: finalPhoto?.components || [],
          }).catch(() => {});
        }
        const replyChunks = replyMsg.match(/[\s\S]{1,1900}/g) || [replyMsg.slice(0, 1900)];
        await interaction.editReply({
          content: replyChunks[0],
          embeds,
          files,
          components: finalPhoto?.components || [],
        }).catch(() => {});
        for (let i = 1; i < replyChunks.length; i++) {
          await interaction.followUp({ content: replyChunks[i], allowedMentions: { parse: [] } }).catch(() => {});
        }
        return;
      }

      if (commandName === 'reply') {
        const msgContext = interaction.options.getString('message', true);
        const tone = interaction.options.getString('tone') || 'hinglish_homie';
        const direction = interaction.options.getString('instruction') || '';
        const sendInChat = Boolean(interaction.options.getBoolean('send_in_chat'));

        await interaction.deferReply({ flags: sendInChat ? undefined : MessageFlags.Ephemeral }).catch(() => {});
        const tonePrompts = {
          hinglish_homie: 'Crisp, confident, natural Hinglish Discord homie vibe (like DANGERxDEV). Zero cringe, zero *italics*, zero `>` bars.',
          short_crisp: 'Ultra-short punchy 1-line reply (under 15 words).',
          savage_witty: 'Sharp, hilarious, ruthless witty comeback (clean & hard-hitting).',
          warm_friendly: 'Warm, affectionate, genuine friendly reply.',
          professional: 'Polite, respectful, clear staff/leader response.',
          clean_english: 'Natural fluent everyday English reply.',
        };
        const callerName = member?.displayName || interaction.user.globalName || interaction.user.username;
        const promptForReply = [
          `[PERSONAL / DM REPLY ON BEHALF OF ${callerName}]:`,
          `Other person's message / context: "${msgContext}"`,
          direction ? `Exact user instruction: "${direction}"` : '',
          `Required Tone: ${tonePrompts[tone] || tonePrompts.hinglish_homie}`,
          'Output ONLY the exact ready-to-send reply text with ZERO explanation, ZERO quotes around it, and ZERO filler intro!',
        ].filter(Boolean).join('\n');

        const { text: crafted } = await callGemini(
          promptForReply,
          interaction.channelId || interaction.user.id,
          { id: interaction.user.id, username: interaction.user.username, displayName: callerName },
          userMemory.getMemoryPromptContext(interaction.user.id),
          'Personal Reply User',
          false,
          [],
          false,
          guild,
          client
        );
        const cleanReply = (crafted || 'Abhi network busy hai — ek second me retry karo.').replace(/^["']|["']$/g, '').trim();
        if (sendInChat) {
          return interaction.editReply({ content: cleanReply.slice(0, 1950), allowedMentions: { parse: ['users'] } }).catch(() => {});
        }
        return interaction.editReply({
          content: `💬 **Ready Reply** (copy & paste, or rerun with \`send_in_chat: true\` to post directly here):\n\`\`\`${cleanReply.replace(/```/g, "'''").slice(0, 1800)}\`\`\``,
        }).catch(() => {});
      }

      if (commandName === 'qr') {
        const txt = interaction.options.getString('text', true);
        await interaction.deferReply().catch(() => {});
        const qrFile = await generateCustomQrPng(txt);
        if (!qrFile) return interaction.editReply('❌ Could not generate QR code for that input.').catch(() => {});
        const emb = new EmbedBuilder().setColor('#00E5FF').setTitle('📱 Custom QR Code').setDescription(`**Data:** \`${txt.slice(0, 200)}\``).setImage('attachment://custom_qr.png');
        return interaction.editReply({ embeds: [emb], files: [qrFile] }).catch(() => {});
      }

      if (commandName === 'imagine') {
        const prompt = interaction.options.getString('prompt', true);
        const style = interaction.options.getString('style') || '';
        const fullPrompt = style ? `${prompt}, ${style}` : prompt;
        await interaction.deferReply().catch(() => {});
        const asset = await resolveMemberPhotoAsset('', [], guild, {}, interaction.user, { type: 'generate', query: fullPrompt });
        if (!asset) return interaction.editReply('❌ Image generation failed right now — try a simpler prompt!').catch(() => {});
        const emb = new EmbedBuilder().setColor('#00E5FF').setTitle(asset.title).setImage(`attachment://${asset.file.name}`).setFooter({ text: asset.footer || 'Flex AI Max Art' }).setTimestamp();
        return interaction.editReply({ embeds: [emb], files: [asset.file], components: asset.components || [] }).catch(() => {});
      }

      if (commandName === 'pic') {
        const query = interaction.options.getString('query', true);
        const type = interaction.options.getString('type') || 'search';
        await interaction.deferReply().catch(() => {});
        const asset = await resolveMemberPhotoAsset(query, [], guild, {}, interaction.user, { type, query });
        if (!asset) return interaction.editReply(`❌ Koi clean ${type} result nahi mila for \`${query}\`!`).catch(() => {});
        const emb = new EmbedBuilder().setColor(asset.color || '#00E5FF').setTitle(asset.title).setImage(asset.file ? `attachment://${asset.file.name}` : asset.embedImageUrl);
        if (asset.thumbnailUrl) emb.setThumbnail(asset.thumbnailUrl);
        if (asset.footer) emb.setFooter({ text: asset.footer });
        return interaction.editReply({
          embeds: [emb],
          files: asset.file ? [asset.file] : [],
          components: asset.components || [],
        }).catch(() => {});
      }

      if (commandName === 'memory') {
        const sub = interaction.options.getSubcommand();
        if (sub === 'view') {
          const targetUser = interaction.options.getUser('user') || interaction.user;
          const isStaff = inVaultGuild && hasChannelPerm(member, interaction.channel, PermissionsBitField.Flags.ModerateMembers, guild);
          const card = userMemory.buildMemoryCard(interaction.user, targetUser, isStaff || targetUser.id === interaction.user.id);
          return interaction.reply({ ...card, flags: MessageFlags.Ephemeral });
        }
        if (sub === 'add') {
          const note = interaction.options.getString('note', true);
          userMemory.addExplicitNote(interaction.user, note);
          return interaction.reply({ content: `🧠 **Saved to Memory:** *"${note.slice(0, 140)}"*`, flags: MessageFlags.Ephemeral });
        }
        if (sub === 'forget') {
          const kw = interaction.options.getString('keyword', true);
          const n = userMemory.forgetUserMemory(interaction.user.id, kw);
          return interaction.reply({ content: n ? `🧹 Removed **${n}** matching item(s)!` : `ℹ️ Koi matching memory nahi mili for \`${kw}\`.`, flags: MessageFlags.Ephemeral });
        }
        if (sub === 'clear') {
          userMemory.clearUserMemory(interaction.user.id);
          return interaction.reply({ content: '🧹 **Memory cleared!** Fresh start ready.', flags: MessageFlags.Ephemeral });
        }
      }

      if (commandName === 'remind') {
        const timeStr = interaction.options.getString('time', true);
        const msgText = interaction.options.getString('message', true);
        const ms = userMemory.parseDurationMs(timeStr);
        if (!ms || ms < 5000 || ms > 14 * 86400000) {
          return interaction.reply({ content: '❌ Valid duration do (`5s` se `14d` tak, e.g. `10m`, `2h`).', flags: MessageFlags.Ephemeral });
        }
        const due = Date.now() + ms;
        userMemory.addReminder(inVaultGuild ? interaction.guild.id : 'dm', interaction.channelId, interaction.user.id, due, msgText);
        return interaction.reply({ content: `⏰ Done! <t:${Math.floor(due / 1000)}:R> yahan yaad dilaunga: **${msgText.slice(0, 120)}**` });
      }

      if (commandName === 'mcserver') {
        const addr = interaction.options.getString('address') || 'as.vaultmc.in';
        await interaction.deferReply().catch(() => {});
        const st = await fetchMcServerStatus(addr);
        if (!st) return interaction.editReply(`❌ Could not query \`${addr}\`! Check domain/IP.`).catch(() => {});
        return interaction.editReply({ embeds: [buildMcServerEmbed(addr, st)] }).catch(() => {});
      }

      if (commandName === 'poll') {
        const q = interaction.options.getString('question', true);
        const opts = interaction.options.getString('options', true).split('|').map(x => x.trim()).filter(Boolean);
        await interaction.deferReply({ flags: MessageFlags.Ephemeral }).catch(() => {});
        const res = await createDiscordPoll(interaction.channel, q, opts);
        return interaction.editReply(res.text).catch(() => {});
      }

      if (commandName === 'purge') {
        const amount = interaction.options.getInteger('amount', true);
        const targetUser = interaction.options.getUser('user');
        const botsOnly = interaction.options.getBoolean('bots_only') || false;
        await interaction.deferReply({ flags: MessageFlags.Ephemeral }).catch(() => {});
        const res = await executePurge(interaction.channel, member, guild, {
          amount,
          targetUserId: targetUser?.id || null,
          botsOnly,
        });
        return interaction.editReply(res.text).catch(() => {});
      }

      if (commandName === 'mod') {
        const sub = interaction.options.getSubcommand();
        await interaction.deferReply({ flags: MessageFlags.Ephemeral }).catch(() => {});
        if (sub === 'slowmode') {
          const sec = interaction.options.getInteger('seconds', true);
          const res = await executeSlowmode(interaction.channel, member, guild, sec);
          return interaction.editReply(res.text).catch(() => {});
        }
        if (sub === 'lock' || sub === 'unlock') {
          const res = await executeChannelLock(interaction.channel, member, guild, sub === 'lock');
          return interaction.editReply(res.text).catch(() => {});
        }
        const targetUser = interaction.options.getUser('user', true);
        const targetMember = guild.members.cache.get(targetUser.id) || await guild.members.fetch(targetUser.id).catch(() => null);
        if (sub === 'timeout') {
          const dur = userMemory.parseDurationMs(interaction.options.getString('duration', true)) || 5 * 60000;
          const reason = interaction.options.getString('reason') || 'Moderated via /mod';
          const res = await executeTimeout(guild, member, targetMember, dur, reason);
          return interaction.editReply(res.text).catch(() => {});
        }
        if (sub === 'untimeout') {
          const res = await executeUntimeout(guild, member, targetMember);
          return interaction.editReply(res.text).catch(() => {});
        }
        if (sub === 'warn') {
          const reason = interaction.options.getString('reason', true);
          const res = await executeWarn(guild, member, targetMember, reason);
          return interaction.editReply(res.text).catch(() => {});
        }
        if (sub === 'warnings') {
          const warns = userMemory.getWarnings(targetUser.id);
          const desc = warns.length
            ? warns.map((w, i) => `**${i + 1}.** \`${w.id}\` — ${w.reason} *(by <@${w.by}>, ${w.at.slice(0, 10)})*`).join('\n')
            : '*Koi warning nahi hai!*';
          return interaction.editReply({ embeds: [new EmbedBuilder().setColor('#F39C12').setTitle(`⚠️ Warnings: ${targetUser.username}`).setDescription(desc)] }).catch(() => {});
        }
        if (sub === 'clearwarns') {
          if (!hasChannelPerm(member, interaction.channel, PermissionsBitField.Flags.ModerateMembers, guild)) {
            return interaction.editReply('❌ Warnings clear karne ke liye **Timeout/Moderate Members** permission chahiye!');
          }
          const n = userMemory.clearWarnings(targetUser.id);
          return interaction.editReply(`✅ Cleared **${n}** warning(s) for <@${targetUser.id}>!`).catch(() => {});
        }
        if (sub === 'nick') {
          const nick = interaction.options.getString('nickname') || '';
          const res = await executeNick(guild, member, targetMember, nick);
          return interaction.editReply(res.text).catch(() => {});
        }
      }

      if (commandName === 'userinfo') {
        await interaction.deferReply().catch(() => {});
        const targetUser = interaction.options.getUser('user') || interaction.user;
        const targetMember = guild ? (guild.members.cache.get(targetUser.id) || await guild.members.fetch(targetUser.id).catch(() => null)) : null;
        if (!targetMember) {
          const createdTs = Math.floor((targetUser.createdTimestamp || Date.now()) / 1000);
          const basicEmb = new EmbedBuilder()
            .setColor('#00E5FF')
            .setTitle(`👤 ${targetUser.globalName || targetUser.username}`)
            .setThumbnail(typeof targetUser.displayAvatarURL === 'function' ? targetUser.displayAvatarURL({ size: 256 }) : null)
            .addFields(
              { name: 'Username', value: `\`@${targetUser.username}\``, inline: true },
              { name: 'User ID', value: `\`${targetUser.id}\``, inline: true },
              { name: 'Account Created', value: `<t:${createdTs}:R>`, inline: true },
            )
            .setFooter({ text: 'Flex AI Max • Profile Lookup' });
          return interaction.editReply({ embeds: [basicEmb] }).catch(() => {});
        }
        const card = await buildUserInfoResponse(guild, targetMember);
        return interaction.editReply({ ...card }).catch(() => {});
      }

      if (commandName === 'serverstats') {
        return interaction.reply({ ...buildServerStatsResponse(guild) });
      }

      if (commandName === 'leaderboard') {
        return interaction.reply({ ...userMemory.buildLeaderboardEmbed(guild) });
      }

      if (commandName === 'help') {
        return interaction.reply({ ...buildHelpPayload('overview', inVaultGuild, client), flags: MessageFlags.Ephemeral });
      }
    }

    // --- B2. MODAL SUBMISSIONS ---
    if (interaction.isModalSubmit()) {
      const vaultGuildFallback = client.guilds.cache.get(ALLOWED_GUILD_ID) || null;
      if (await handleTaskModalInteraction(interaction, vaultGuildFallback)) return;
    }

    if (interaction.isModalSubmit() && interaction.customId.startsWith('announce_modal:')) {
      const cfgId = interaction.customId.split(':')[1];
      const cfg = ann.getPendingRecord(cfgId);
      if (!cfg) {
        return interaction.reply({ content: '⌛ Announcement form expired — `/announce` dobara run karo.', flags: MessageFlags.Ephemeral }).catch(() => {});
      }
      ann.deletePendingRecord(cfgId);
      const vaultGuild = client.guilds.cache.get(cfg.guildId) || client.guilds.cache.get(ALLOWED_GUILD_ID);
      const inVaultGuild = interaction.guildId === ALLOWED_GUILD_ID && Boolean(interaction.guild);
      const vaultMember = vaultGuild
        ? (vaultGuild.members.cache.get(interaction.user.id) || await vaultGuild.members.fetch(interaction.user.id).catch(() => null))
        : null;
      const titleVal = interaction.fields.getTextInputValue('ann_title')?.trim() || '';
      const bodyVal = interaction.fields.getTextInputValue('ann_body')?.trim() || '';
      await interaction.deferReply({ flags: inVaultGuild ? MessageFlags.Ephemeral : undefined }).catch(() => {});
      const fallbackCh = cfg.channelIdFallback ? vaultGuild?.channels?.cache?.get(cfg.channelIdFallback) : null;
      const resPayload = await runAnnouncementPrepare({
        guild: vaultGuild,
        client,
        actorUser: interaction.user,
        actorMember: vaultMember,
        fallbackCh,
        target: cfg.target,
        rawDraft: bodyVal,
        titleHint: titleVal,
        style: cfg.style || 'auto_hype',
        instructions: cfg.instructions || '',
        ping: cfg.ping,
        preview: cfg.preview,
        files: cfg.files || [],
      });
      return interaction.editReply(resPayload).catch(() => {});
    }

    // --- C. BUTTON INTERACTIONS ---
    if (interaction.isButton()) {
      if (interaction.customId.startsWith('help_cat:')) {
        const cat = interaction.customId.split(':')[1] || 'overview';
        const inVault = interaction.guildId === ALLOWED_GUILD_ID && Boolean(interaction.guild);
        return await interaction.update(buildHelpPayload(cat, inVault, client)).catch(() => {});
      }
      const vaultGuildFallback = client.guilds.cache.get(ALLOWED_GUILD_ID) || null;
      if (await handleMediaButtonInteraction(interaction)) return;
      if (await handleTaskButtonInteraction(interaction, vaultGuildFallback)) return;
    }

    // Instant player mutation + single-roundtrip interaction.update (zero defer+PATCH lag)
    const commitInstantPlayerUpdate = async (queue, mutator) => {
      mutator();
      queue.lastManualUiAt = Date.now();
      const ver = ++queue.uiVersion;
      if (!queue.playerMessage && interaction.message) {
        queue.playerMessage = interaction.message;
      }
      try {
        await interaction.update(queue.buildUpdatePayload());
        if (queue.uiVersion !== ver) {
          queue.schedulePlayerResync(160);
        }
      } catch {
        await interaction.deferUpdate().catch(() => {});
        await queue.sendOrUpdatePlayerMessage().catch(() => {});
      }
    };

    if (interaction.isButton() && interaction.customId.startsWith('music_')) {
      const { customId, guild } = interaction;
      if (!guild || guild.id !== ALLOWED_GUILD_ID) {
        return interaction.reply({ content: "🔒 Music controls sirf VaultOp's Glacier mein active hain.", flags: MessageFlags.Ephemeral }).catch(() => {});
      }
      const state = getGuildMusicState(guild.id);
      if (state.locked && !canControlMusic(interaction.member, guild)) {
        return interaction.reply({ content: '🔒 **Music controls are LOCKED!** Only staff & VIP roles can control playback.', flags: MessageFlags.Ephemeral });
      }

      let queue = getQueue(guild.id);
      if (!queue) {
        const vc = interaction.channel?.isVoiceBased?.() ? interaction.channel : resolveDefaultMusicVoice(guild);
        if (vc) queue = createQueue(guild, vc, vc);
      }
      if (!queue) return interaction.reply({ content: '❌ No voice channel found! Use `/join` inside a voice channel.', flags: MessageFlags.Ephemeral });

      if (customId === 'music_play_pause') {
        if (!queue.currentTrack) {
          await interaction.deferUpdate().catch(() => {});
          await queue.playNextRadioTrack().catch(() => {});
          return;
        }
        return await commitInstantPlayerUpdate(queue, () => {
          if (queue.isPaused) queue.resume({ skipRender: true });
          else queue.pause({ skipRender: true });
        });
      }

      if (customId === 'music_skip') {
        const ack = interaction.deferUpdate().catch(() => {});
        queue.skip();
        await ack;
        return;
      }

      if (customId === 'music_prev') {
        if (queue.previousSongs.length === 0) {
          return interaction.reply({ content: '❌ No previous tracks in history!', flags: MessageFlags.Ephemeral });
        }
        const ack = interaction.deferUpdate().catch(() => {});
        queue.previous();
        await ack;
        return;
      }

      if (customId === 'music_shuffle') {
        return await commitInstantPlayerUpdate(queue, () => queue.shuffle({ skipRender: true }));
      }

      if (customId === 'music_vol_down') {
        return await commitInstantPlayerUpdate(queue, () => queue.adjustVolume(-10, { skipRender: true }));
      }

      if (customId === 'music_vol_reset') {
        return await commitInstantPlayerUpdate(queue, () => queue.setVolume(DEFAULT_VOLUME_PCT, { skipRender: true }));
      }

      if (customId === 'music_vol_up') {
        return await commitInstantPlayerUpdate(queue, () => queue.adjustVolume(10, { skipRender: true }));
      }

      if (customId === 'music_loop_btn') {
        return await commitInstantPlayerUpdate(queue, () => {
          queue.loopMode = queue.loopMode === 'off' ? 'song' : queue.loopMode === 'song' ? 'queue' : 'off';
        });
      }

      if (customId === 'music_queue') {
        return interaction.reply({ embeds: [queue.buildQueueEmbed()], flags: MessageFlags.Ephemeral });
      }

      if (customId === 'music_stop') {
        if (!canControlMusic(interaction.member, guild)) {
          return interaction.reply({ content: '❌ A staff, developer, authority, or VIP role is required to reset the stream!', flags: MessageFlags.Ephemeral });
        }
        await interaction.deferUpdate().catch(() => {});
        queue.destroy();
        return;
      }
    }

    // --- D. SELECT MENU INTERACTIONS ---
    if (interaction.isStringSelectMenu()) {
      const vaultGuildFallback = client.guilds.cache.get(ALLOWED_GUILD_ID) || null;
      if (await handleTaskSelectInteraction(interaction, vaultGuildFallback)) return;
    }

    if (interaction.isStringSelectMenu() && interaction.customId === 'music_player_options') {
      const { values, guild } = interaction;
      if (!guild || guild.id !== ALLOWED_GUILD_ID) {
        return interaction.reply({ content: "🔒 Music controls sirf VaultOp's Glacier mein active hain.", flags: MessageFlags.Ephemeral }).catch(() => {});
      }
      const state = getGuildMusicState(guild.id);
      if (state.locked && !canControlMusic(interaction.member, guild)) {
        return interaction.reply({ content: '🔒 **Music controls are LOCKED!**', flags: MessageFlags.Ephemeral });
      }

      let queue = getQueue(guild.id);
      if (!queue) {
        const vc = interaction.channel?.isVoiceBased?.() ? interaction.channel : resolveDefaultMusicVoice(guild);
        if (vc) queue = createQueue(guild, vc, vc);
      }
      if (!queue) return interaction.reply({ content: '❌ No active queue! Use `/join` first.', flags: MessageFlags.Ephemeral });

      const selected = values[0];
      if (selected === 'opt_start_radio') {
        const artist = queue.currentTrack?.artist || 'Lofi Chill';
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        try {
          const res = await musicSources.search(`${artist} hits songs`);
          let added = 0;
          for (const item of (res?.videos || []).slice(0, 5)) {
            if (!item?.url) continue;
            queue.songs.push({
              title: item.title,
              url: item.url,
              artist: item.author?.name || artist,
              duration: item.timestamp || '3:30',
              thumbnail: item.thumbnail || null,
              requester: interaction.user.tag || interaction.user.username,
            });
            added++;
          }
          queue.sendOrUpdatePlayerMessage();
          return interaction.editReply(`📻 Queued **${added}** tracks for **${artist}**!`);
        } catch (e) {
          return interaction.editReply(`❌ Error starting radio: ${e.message}`);
        }
      }

      if (selected === 'opt_loop_song') {
        return await commitInstantPlayerUpdate(queue, () => {
          queue.loopMode = queue.loopMode === 'song' ? 'off' : 'song';
        });
      }

      if (selected === 'opt_loop_queue') {
        return await commitInstantPlayerUpdate(queue, () => {
          queue.loopMode = queue.loopMode === 'queue' ? 'off' : 'queue';
        });
      }

      if (selected === 'opt_autoplay') {
        return await commitInstantPlayerUpdate(queue, () => {
          queue.autoplay = !queue.autoplay;
        });
      }

      if (/^opt_vol_\d+$/.test(selected)) {
        const pct = Number(selected.split('_').pop());
        return await commitInstantPlayerUpdate(queue, () => {
          queue.setVolume(pct, { skipRender: true });
        });
      }

      if (selected === 'opt_shuffle') {
        return await commitInstantPlayerUpdate(queue, () => queue.shuffle({ skipRender: true }));
      }

      if (selected === 'opt_reconnect') {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral }).catch(() => {});
        await queue.reconnectVoice();
        await queue.sendOrUpdatePlayerMessage();
        return interaction.editReply(`🔄 Reconnected to **${queue.voiceChannel.name}**!`).catch(() => {});
      }

      if (selected === 'opt_tts_toggle') {
        return await commitInstantPlayerUpdate(queue, () => {
          if (queue.ttsEnabled) queue.disableTts({ resumeMusic: true, skipRender: true });
          else queue.enableTts({ channelId: queue.voiceChannel.id, skipRender: true });
        });
      }
    }
  } catch (err) {
    console.error('[INTERACTION ERROR]:', err?.message || err);
    try {
      if (interaction.isRepliable?.()) {
        if (interaction.deferred && !interaction.replied) {
          await interaction.editReply(`⚠️ Action failed: ${err?.message || 'Unexpected error'}`).catch(() => {});
        } else if (!interaction.replied) {
          await interaction.reply({ content: `⚠️ Action failed: ${err?.message || 'Unexpected error'}`, flags: MessageFlags.Ephemeral }).catch(() => {});
        }
      }
    } catch {}
  }
});

process.on('unhandledRejection', (reason) => {
  console.error('[UNHANDLED REJECTION]:', reason?.message || reason);
});
process.on('uncaughtException', (err) => {
  console.error('[UNCAUGHT EXCEPTION]:', err?.message || err);
});

function shutdownBot() {
  clearPidFile();
  queues.forEach(q => q.flushPendingVolumeSave?.());
  userMemory.flushMemory();
  userMemory.flushChannels();
  client.destroy();
  process.exit(0);
}
process.on('SIGINT', shutdownBot);
process.on('SIGTERM', shutdownBot);
process.on('exit', clearPidFile);

console.log('[STARTUP] Starting Flex AI — VaultOp Glacier AI & 24/7 Music...');
client.login(process.env.DISCORD_TOKEN).catch(err => {
  console.error('[LOGIN ERROR]:', err);
});

client.on(Events.MessageReactionAdd, async (reaction, user) => {
  await handleMessageReactionAdd(reaction, user, client);
});

client.on(Events.MessageUpdate, async (previous, current) => {
  if ((!current.partial && previous.content === current.content) || current.author?.bot) return;
  try {
    const msg = current.partial ? await current.fetch() : current;
    await moderateProtectedAbuse(msg);
  } catch {}
});
