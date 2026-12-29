'use strict';

const { PermissionsBitField } = require('discord.js');
const { isAiChatChannel } = require('./botSafety');
const { isPublicCommunityChannel: checkPublicCh, normalizeChannelLabel } = require('./publicIntelSync');
const { callGemini, summarizeDiscordMessage: summarizeMsg, recordChannelMessage, FOUNDER_ID, VAULT_OWNER_ID } = require('./flexAiBrain');
const userMemory = require('./userMemory');
const { createQueue } = require('./conversationQueue');

const reactionQueue = createQueue();

const seenReactionEvents = new Map();
const reactedMsgUserCooldown = new Map();
const userReplyCooldown = new Map();
const msgReplyCounts = new Map();

const UNICODE_REACTION_MAP = {
  '🫡': { counter: '🫡', meaning: 'salute / respect' },
  '🔥': { counter: '🔥', meaning: 'fire / hype approval' },
  '❤️': { counter: '🫶', meaning: 'love / appreciation' },
  '♥️': { counter: '🫶', meaning: 'love / appreciation' },
  '💖': { counter: '💖', meaning: 'heart / appreciation' },
  '🫶': { counter: '🫶', meaning: 'heart hands / appreciation' },
  '❤️‍🔥': { counter: '❤️‍🔥', meaning: 'intense love / hype' },
  '😂': { counter: '🤣', meaning: 'laughing hard' },
  '🤣': { counter: '😂', meaning: 'cracking up laughing' },
  '😆': { counter: '😆', meaning: 'laughing' },
  '💀': { counter: '💀', meaning: 'dead laughing / savage moment' },
  '👍': { counter: '👍', meaning: 'thumbs up / agreement' },
  '👌': { counter: '👌', meaning: 'nice / clean approval' },
  '💯': { counter: '💯', meaning: '100% facts / respect' },
  '👑': { counter: '👑', meaning: 'king / top respect' },
  '🤝': { counter: '🤝', meaning: 'handshake / mutual respect' },
  '🙏': { counter: '🙏', meaning: 'namaste / respect' },
  '😎': { counter: '😎', meaning: 'cool / swagger' },
  '🥳': { counter: '🥳', meaning: 'celebration / hype' },
  '👏': { counter: '👏', meaning: 'applause / well said' },
  '🤯': { counter: '🤯', meaning: 'mindblown' },
  '🗿': { counter: '🗿', meaning: 'sigma / chad move' },
  '😭': { counter: '💀', meaning: 'crying laughing / dramatic' },
  '👎': { counter: '💀', meaning: 'thumbs down / disagreement' },
  '🤡': { counter: '🤡', meaning: 'clown / trolling' },
  '💩': { counter: '💀', meaning: 'troll poop reaction' },
  '😡': { counter: '😂', meaning: 'angry reaction' },
  '😠': { counter: '😂', meaning: 'annoyed reaction' },
  '🥶': { counter: '🥶', meaning: 'ice cold' },
};

const CUSTOM_NAME_MAP = [
  { re: /salute|o7|respect/, counter: '🫡', meaning: 'salute / respect' },
  { re: /fire|flame|op|lit|hype/, counter: '🔥', meaning: 'fire / hype' },
  { re: /heart|love|pyar|dil/, counter: '🫶', meaning: 'love / appreciation' },
  { re: /kek|lol|lmao|rofl|haha|laugh|wheeze|pepelaugh/, counter: '🤣', meaning: 'laughing hard' },
  { re: /skull|ded|dead|rip/, counter: '💀', meaning: 'dead laughing / savage' },
  { re: /clown|joker|bozo/, counter: '🤡', meaning: 'clown / troll reaction' },
  { re: /crown|king|queen|goat/, counter: '👑', meaning: 'crown / respect' },
  { re: /wave|hi|hey|bye|welcome/, counter: '👋', meaning: 'greeting / wave' },
  { re: /clap|gg|win|yes|tick|check|verify/, counter: '✅', meaning: 'approval / GG' },
  { re: /cry|sob|sad|pepehands/, counter: '😭', meaning: 'emotional / crying laughing' },
  { re: /angry|mad|rage|angery/, counter: '🤣', meaning: 'angry / malding' },
];

function pruneMap(map, maxAgeMs, maxSize = 400) {
  const now = Date.now();
  for (const [k, v] of map) {
    const ts = typeof v === 'number' ? v : (v?.at || 0);
    if (now - ts > maxAgeMs) map.delete(k);
  }
  while (map.size > maxSize) {
    map.delete(map.keys().next().value);
  }
}

function classifyReactionEmoji(emoji, client) {
  const rawName = String(emoji?.name || '');
  const id = emoji?.id || '';
  const emojiKey = id ? `${rawName}:${id}` : rawName;

  if (!id && UNICODE_REACTION_MAP[rawName]) {
    const spec = UNICODE_REACTION_MAP[rawName];
    return {
      emojiKey,
      reactTarget: spec.counter,
      meaning: spec.meaning,
      display: rawName,
      isTroll: rawName === '🤡' || rawName === '👎' || rawName === '💩',
    };
  }

  const lowerName = rawName.toLowerCase();
  const canMirrorCustom = Boolean(id && client?.emojis?.cache?.has?.(id));
  for (const entry of CUSTOM_NAME_MAP) {
    if (entry.re.test(lowerName)) {
      const isTroll = /clown|joker|bozo|angry|mad|rage/.test(lowerName);
      return {
        emojiKey,
        reactTarget: (!isTroll && canMirrorCustom) ? emoji : entry.counter,
        meaning: `${entry.meaning} (:${rawName}:)`,
        display: id ? `:${rawName}: (${entry.counter})` : rawName,
        isTroll,
      };
    }
  }

  return {
    emojiKey,
    reactTarget: canMirrorCustom ? emoji : (id ? '🔥' : rawName),
    meaning: rawName ? `emoji ${rawName}` : 'reaction',
    display: id ? `:${rawName}:` : rawName,
    isTroll: false,
  };
}

function isMusicControlMessage(message) {
  if (!message?.embeds?.length || !message?.components?.length) return false;
  return message.embeds.some(e =>
    /Now Playing|Studio Audio|24\/7|Auto DJ|Music Queue/i.test(`${e.title || ''} ${e.author?.name || ''} ${e.footer?.text || ''}`)
  );
}

async function handleMessageReactionAdd(reaction, user, client) {
  try {
    if (!user || user.bot || !client?.user) return;
    if (reaction.partial) {
      await reaction.fetch().catch(() => null);
    }
    const message = reaction.message?.partial
      ? await reaction.message.fetch().catch(() => null)
      : reaction.message;
    if (!message || !message.guild || message.system) return;

    // Never touch private/ticket/staff/confession channels or muted channels
    if (!checkPublicCh(message.channel, message.guild)) return;
    if (userMemory.isChannelMuted(message.channel.id)) return;

    const cleanCh = normalizeChannelLabel(message.channel.name) || '';
    if (/bot[-_]?usages?|music[-_]?vc/i.test(cleanCh)) return;
    if (isMusicControlMessage(message)) return;

    const isReactingToBot = message.author?.id === client.user.id;
    const inAiChat = isAiChatChannel(message);
    const mentionsBot = Boolean(message.mentions?.users?.has?.(client.user.id));
    if (!isReactingToBot && !inAiChat && !mentionsBot) return;

    // Check bot permissions to add reactions / send messages in channel
    const me = message.guild.members?.me || await message.guild.members.fetchMe().catch(() => null);
    const chPerms = me ? message.channel.permissionsFor?.(me) : null;
    if (chPerms && !chPerms.has(PermissionsBitField.Flags.ViewChannel)) return;

    const info = classifyReactionEmoji(reaction.emoji, client);
    if (!info.emojiKey) return;

    const now = Date.now();
    pruneMap(seenReactionEvents, 90_000);
    pruneMap(reactedMsgUserCooldown, 30_000);
    pruneMap(userReplyCooldown, 25_000);
    pruneMap(msgReplyCounts, 3 * 60_000);

    // Dedupe same user toggling the same emoji on the same message
    const eventKey = `${message.id}:${user.id}:${info.emojiKey}`;
    if (seenReactionEvents.has(eventKey)) return;
    seenReactionEvents.set(eventKey, now);

    // Ignore very old messages (> 2 hours) for live reactions/replies
    const msgAgeMs = now - (message.createdTimestamp || now);
    if (msgAgeMs > 2 * 60 * 60 * 1000) return;

    // 1. Add counter/mirror emoji reaction cleanly on the message
    const reactPairKey = `${message.id}:${user.id}`;
    if (!reactedMsgUserCooldown.has(reactPairKey) && (!chPerms || chPerms.has(PermissionsBitField.Flags.AddReactions))) {
      reactedMsgUserCooldown.set(reactPairKey, now);
      if (info.reactTarget) {
        await message.react(info.reactTarget).catch(() => {});
      }
    }

    // 2. Also reply directly to the reactor when they react to Flex AI's recent message (< 20 mins)
    if (!isReactingToBot || msgAgeMs > 20 * 60 * 1000) return;
    if (chPerms && !chPerms.has(PermissionsBitField.Flags.SendMessages)) return;

    const isLeader = user.id === FOUNDER_ID || user.id === VAULT_OWNER_ID;
    const replyGapMs = isLeader ? 8_000 : 20_000;
    const lastUserReply = userReplyCooldown.get(user.id) || 0;
    if (now - lastUserReply < replyGapMs) return;

    const countEntry = msgReplyCounts.get(message.id) || { count: 0, at: now };
    if (countEntry.count >= 2) return;

    userReplyCooldown.set(user.id, now);
    msgReplyCounts.set(message.id, { count: countEntry.count + 1, at: now });

    const reactorMember = await message.guild.members.fetch(user.id).catch(() => null);
    const memberContext = {
      id: user.id,
      username: user.username || 'user',
      displayName: reactorMember?.displayName || user.globalName || user.username || 'Member',
    };
    const msgSnippet = summarizeMsg(message) || '[your earlier message]';
    const prompt = [
      `[DISCORD REACTION TO YOUR MESSAGE]:`,
      `${memberContext.displayName} (<@${user.id}>) just reacted to your message ("${msgSnippet}") with ${info.display} (${info.meaning}).`,
      `Write ONE short, natural, punchy Hinglish/English reply (1–2 lines max!) directly acknowledging <@${user.id}>'s reaction!`,
      isLeader
        ? `User is ${user.id === FOUNDER_ID ? 'DANGERxDEV (Server Leadz)' : 'Vault_OP (Owner)'} — match their vibe with 1000+ respect & swagger.`
        : (info.isTroll
            ? `User reacted with a troll/clown emoji (${info.display}) — fire back a sharp, funny, non-abusive 1-line Hinglish comeback at <@${user.id}>!`
            : `Match the ${info.meaning} energy naturally — address <@${user.id}> warmly or playfully! Keep ZERO > quote bars and ZERO *italics*.`),
    ].join('\n');

    const { text: aiReply } = await reactionQueue(
      `react:${message.channel.id}:${user.id}`,
      () => callGemini(prompt, message.channel.id, memberContext, '', 'Member reaction', isLeader, [], false, message.guild, client)
    );

    const fallbackEmoji = typeof info.reactTarget === 'string' ? info.reactTarget : '🫡';
    let replyText = aiReply || `${fallbackEmoji} <@${user.id}>`;
    if (!new RegExp(`<@!?${user.id}>`).test(replyText)) {
      replyText = `<@${user.id}> ${replyText}`;
    }
    replyText = replyText.slice(0, 1900);

    recordChannelMessage(message.channel.id, 'Flex AI', replyText);
    await message.reply({
      content: replyText,
      allowedMentions: { users: [user.id], repliedUser: false },
    }).catch(() => {});
  } catch (err) {
    console.error('[REACTION HANDLER ERROR]:', err?.message || err);
  }
}

module.exports = {
  classifyReactionEmoji,
  isMusicControlMessage,
  handleMessageReactionAdd,
};
