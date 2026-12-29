'use strict';
const path = require('path');
const { atomicJson, readJson } = require('./botSafety');
const {
  isPublicCommunityChannel,
  extractRichMessageText,
  detectDiscordBotCommand,
  syncRichServerIntelligence,
  syncPublicChatPulse,
} = require('./publicIntelSync');

const ROSTER_FILE = path.join(__dirname, 'vaultop_roster.json');
const UPDATES_FILE = path.join(__dirname, 'vaultop_updates.json');
const STREAM_STATE_FILE = path.join(__dirname, 'vaultop_stream_state.json');

const ANNOUNCEMENT_CHANNELS = [
  { id: '1482035127583506685', label: 'about-vault' },
  { id: '1554760912487981086', label: 'announcements' },
  { id: '1553681058929578074', label: 'update-board' },
  { id: '1553636643112624128', label: 'bulletin-board' },
  { id: '1581596069853134962', label: 'leagues-updates' },
  { id: '1552309651058597933', label: 'challenges' },
  { id: '1573006519450992650', label: 'results' },
];

// Exclude generic mass ping/age/level/color roles from the tracked role buckets
const NOISE_ROLE_PATTERNS = /@everyone|level\s*\d+|pings?|girls|boys|18\+|-18|vc bypass|vault army|registered players|bots\.exe|robots/i;

// Marker / cosmetic / shared helper tags ignored when choosing a member's single primary Top Role
const SECONDARY_ROLE_PATTERNS = /^(?:#\d+|・\s*「?\s*(?:Staff Team|Bypass|PartnerShip Tickets|On Leave)\s*」?\s*ı?|ゞ「 Cutie 」)$/i;

// Community personality & lore registry for notable VaultOp's Glacier members
const COMMUNITY_PROFILES = [
  {
    id: '750991421464379402',
    aliases: ['vault', 'vaultop', 'vault_op', 'vaultopp', 'yashu', 'yeash'],
    traitAliases: ['owner'],
    name: 'Vault_OP',
    topRoleOverride: 'ゞ「 VaultOP | Ownz 」',
    publicBio: 'Owner of VaultOp\'s Glacier + Host, creator of YouTube (@vaultoplive Live & @Vaultopp Videos) and official Instagram (@vaultoplive — https://www.instagram.com/vaultoplive/). Very calm, sweet, chilled-out guy who runs the community with care.',
    askOnlyNote: 'PRIVATE/ASK-ONLY DETAILS (DO NOT mention real name, age, or birth month UNLESS the user explicitly asks for Vault_OP\'s real name, nickname, age, birthday, or birth month): Real Name = **Yeash** (pyaar se nicknamed **Yashu**), Age = **20**, Birth Month = **March**.',
    askOnlyRegex: /\b(?:age|saal|umar|old|birth|bday|birthday|month|mahin[ae]|janam|real\s*name|asli\s*naam|naam\s*kya|name\s*kya|yeash|yashu|who\s*is\s*yashu|who\s*is\s*yeash)\b/i,
  },
  {
    id: '1332221327959920691',
    aliases: ['danger', 'dangr', 'dangerxdev'],
    traitAliases: ['server leadz', 'founder'],
    name: 'DANGERxDEV (亗 Ꭰᴀɴɢᴇʀ ﾒ ᴳᵒᵈﾒ ✓)',
    topRoleOverride: 'ゞ「 Server Leadz 」',
    publicBio: 'Server Leadz — Leader of all VaultOps Community & Supreme Authority. Also built Flex AI (mention creator credit only lightly when asked). High 1000+ respect.',
  },
  {
    id: '1222513341746905138',
    aliases: ['draven', 'dravn', 'headz-draven', 'abid', 'abid_playz', 'gorilla'],
    traitAliases: [],
    name: 'headz-draven (@abid_playz_)',
    topRoleOverride: 'ゞ「 Creative Headz 」',
    publicBio: 'Creative Headz famous for bringing unique ideas in VaultOP Town! 14 years old ("14 saal ka bachcha") — playfully famous around the server as an annoying, mischievous kid with crazy creative ideas ("ek annoying bachcha hai jo unique ideas laata hai"). Openly shareable whenever asked about Draven!',
  },
  {
    id: '913770851072102431',
    aliases: ['endyman', 'endeyman', 'enderman', 'endyman1570', 'endey', 'endy'],
    traitAliases: ['builder', 'builders'],
    name: 'Endyman1570',
    topRoleOverride: 'ゞ「 Authority 」',
    publicBio: 'One of VaultOp\'s Glacier\'s Best Minecraft Builders (alongside Aria), famous for insane builds!',
  },
  {
    id: '1399024653317574656',
    aliases: ['aria', 'ariaa', 'arya'],
    traitAliases: ['builder', 'builders'],
    name: 'Aria',
    topRoleOverride: 'ゞ「 Management\'s 」',
    publicBio: 'One of VaultOp\'s Glacier\'s Best Minecraft Builders (alongside Endyman) and Management lead!',
  },
  {
    id: '1385524325779640431',
    aliases: ['suji', 'sujibhai', 'sujibhaiop', 'sujal'],
    traitAliases: ['funny'],
    name: 'SUJIBHAIOP',
    topRoleOverride: 'ゞ「 Authority 」',
    publicBio: 'Known in VaultOp\'s Glacier as the Funny Guy — always cracking jokes and keeping the server entertained!',
  },
  {
    id: '1142404152098562080',
    aliases: ['zyren', 'zyrn', 'zryn', 'zeren', 'izyr3n', '_izyr3n'],
    traitAliases: ['discord headz', 'community manager'],
    name: '.../𝒁𝒚𝒓𝒆𝒏? (@_izyr3n)',
    topRoleOverride: 'ゞ「 Community Manager」',
    publicBio: 'Discord Headz (Community Manager) of VaultOp\'s Glacier — manages the Discord side & community operations smoothly.',
  },
];

const CHAT_STOP_WORDS = new Set([
  'the', 'and', 'for', 'not', 'but', 'you', 'your', 'yours', 'with', 'this', 'that', 'what', 'who', 'how', 'why',
  'when', 'where', 'from', 'have', 'has', 'had', 'was', 'were', 'are', 'been', 'will', 'would', 'can', 'could',
  'did', 'does', 'just', 'like', 'good', 'bad', 'best', 'cool', 'nice', 'one', 'two', 'new', 'old', 'now', 'here',
  'there', 'all', 'tell', 'about', 'him', 'her', 'his', 'she', 'they', 'them', 'our', 'kon', 'kaun', 'hai', 'hain',
  'kya', 'kyu', 'kyun', 'kab', 'kahan', 'kaise', 'kaisa', 'kaisi', 'haa', 'haan', 'han', 'nahi', 'nai', 'mat',
  'teri', 'tera', 'tere', 'tum', 'tumhe', 'tumhara', 'mera', 'meri', 'mere', 'hum', 'aap', 'yeh', 'woh', 'uska',
  'iska', 'kar', 'karo', 'kardo', 'krdo', 'hoga', 'hogya', 'hogaya', 'gya', 'gaya', 'raha', 'rahi', 'rahe',
  'dekh', 'dekhli', 'dekha', 'dekho', 'saa', 'saara', 'sara', 'saare', 'sarey', 'poora', 'puri', 'mood', 'kharab',
  'kharaab', 'manhuus', 'manhuusn', 'manhus', 'bsdk', 'bkl', 'bro', 'bhai', 'yaar', 'arey', 'arre', 'abe', 'abey',
  'oye', 'sun', 'sunn', 'bol', 'bata', 'btao', 'acha', 'achcha', 'accha', 'achi', 'sahi', 'galat', 'thanda',
  'gussa', 'freeze', 'chill', 'shakal', 'sakal', 'face', 'pic', 'pics', 'photo', 'photos', 'picture', 'pictures',
  'photu', 'fotu', 'tasveer', 'tsveer', 'image', 'images', 'img', 'gif', 'gifs', 'pfp', 'dp', 'avatar', 'banner',
  'girl', 'boy', 'man', 'sir', 'boss', 'server', 'town', 'vault', 'flex', 'role', 'roles', 'staff', 'team',
  'member', 'bhejo', 'dikhao', 'send', 'show', 'give', 'find', 'search', 'banao', 'draw', 'imagine', 'create',
  'lol', 'lmao', 'omg', 'wtf', 'wth', 'chii', 'garib', 'ok', 'okay', 'yes', 'nah', 'yup', 'nope', 'hey', 'hello',
  'bye', 'night', 'morning', 'honey', 'bee', 'king', 'god', 'play', 'playz', 'game', 'gamer', 'dev', 'bot',
  'dark', 'red', 'blue', 'ice', 'snow', 'fire', 'dragon', 'ghost', 'tiger', 'lion', 'wolf', 'fox', 'cat', 'dog',
  'star', 'legend', 'pro', 'noob', 'baby', 'kid', 'bachcha', 'funny', 'joke', 'meme', 'memes', 'style',
  'aesthetic', 'portrait', 'headz', 'marketing', 'community', 'developer', 'forensic', 'creative', 'authority',
  'management', 'bypass', 'partner', 'music', 'song', 'live', 'stream', 'video', 'insta', 'youtube', 'event',
  'ping', 'mute', 'ban', 'kick', 'warn', 'timeout', 'purge', 'owner', 'founder', 'wallpaper', 'skin', 'discord',
  'please', 'plz', 'pls', 'zara', 'koi', 'ek', 'aur', 'bhi', 'too', 'also', 'wala', 'wali', 'wale', 'mein', 'par'
]);

function escapeRegex(s) {
  return String(s || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function aliasMatchesWordBoundary(lowerText, alias) {
  return new RegExp(`(?:^|[^a-z0-9_])${escapeRegex(alias)}(?:$|[^a-z0-9_])`, 'i').test(lowerText);
}

function extractMemberTokens(m) {
  const raw = `${m?.username || ''} ${String(m?.displayName || '').normalize('NFKC')}`.toLowerCase();
  const tokens = raw.split(/[^a-z0-9_]+/).filter(Boolean);
  const splitParts = raw.split(/[^a-z0-9]+/).filter(Boolean);
  const merged = new Set([...tokens, ...splitParts]);
  const collapsed = String(m?.username || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  if (collapsed) merged.add(collapsed);
  return Array.from(merged).filter(t => t.length >= 3);
}

function findMatchingMemberIds(userQuery, memberMap = {}, extraBaseIds = [], includeTraitAliases = false) {
  const rawQuery = String(userQuery || '');
  const lower = rawQuery.toLowerCase();
  const matchedIds = new Set(Array.isArray(extraBaseIds) ? extraBaseIds.filter(Boolean) : []);
  for (const m of rawQuery.matchAll(/<@!?(\d+)>/g)) matchedIds.add(m[1]);

  for (const prof of COMMUNITY_PROFILES) {
    if (prof.aliases.some(a => aliasMatchesWordBoundary(lower, a))) {
      matchedIds.add(prof.id);
    } else if (includeTraitAliases && prof.traitAliases?.some(a => aliasMatchesWordBoundary(lower, a))) {
      matchedIds.add(prof.id);
    }
  }

  const words = lower
    .replace(/<@!?\d+>/g, ' ')
    .replace(/[^a-z0-9_.\s]/g, ' ')
    .split(/\s+/)
    .filter(w => w.length >= 3 && !CHAT_STOP_WORDS.has(w));

  if (words.length > 0 && memberMap && typeof memberMap === 'object') {
    for (const [id, m] of Object.entries(memberMap)) {
      const memberTokens = extractMemberTokens(m);
      if (!memberTokens.length) continue;
      // Match ONLY exact tokens or >=4-char prefixes starting a member token (never arbitrary substring inside another name!)
      const matched = words.some(w =>
        memberTokens.includes(w) ||
        (w.length >= 4 && memberTokens.some(t => t.startsWith(w)))
      );
      if (matched) matchedIds.add(id);
    }
  }
  return matchedIds;
}

let cachedRoster = readJson(ROSTER_FILE, { updatedAt: null, totalMembers: 0, roles: [], members: {} });
let cachedUpdates = readJson(UPDATES_FILE, { updatedAt: null, rulesText: '', scheduledEvents: [], socialFeedItems: [], items: [] });

function pickTopRole(roleNames) {
  if (!roleNames?.length) return 'Member';
  const primary = roleNames.find(name => !SECONDARY_ROLE_PATTERNS.test(name));
  return primary || roleNames[0];
}

function buildMemberIndex(serializedRoles) {
  const map = {};
  for (const r of serializedRoles || []) {
    for (const m of r.members || []) {
      if (!map[m.id]) {
        map[m.id] = {
          id: m.id,
          username: m.username,
          displayName: m.displayName,
          avatarUrl: m.avatarUrl || null,
          allRoles: [],
          topRole: null,
        };
      } else if (!map[m.id].avatarUrl && m.avatarUrl) {
        map[m.id].avatarUrl = m.avatarUrl;
      }
      if (!map[m.id].allRoles.includes(r.name)) {
        map[m.id].allRoles.push(r.name);
      }
    }
  }
  for (const id of Object.keys(map)) {
    const profile = COMMUNITY_PROFILES.find(p => p.id === id);
    map[id].topRole = profile?.topRoleOverride || pickTopRole(map[id].allRoles);
  }
  return map;
}

async function syncGuildRoster(guild) {
  if (!guild) return cachedRoster;
  try {
    await guild.roles.fetch().catch(() => {});
    const members = await guild.members.fetch().catch(() => guild.members.cache);
    const rolesArr = Array.from(guild.roles.cache.values())
      .filter(r => r.id !== guild.id && !r.managed && !NOISE_ROLE_PATTERNS.test(r.name))
      .sort((a, b) => b.position - a.position);

    const serializedRoles = [];
    for (const r of rolesArr) {
      const holders = [];
      for (const m of members.values()) {
        if (m.user?.bot) continue;
        if (m.roles.cache.has(r.id)) {
          holders.push({
            id: m.id,
            username: m.user.username,
            displayName: m.displayName || m.user.globalName || m.user.username,
            avatarUrl: typeof m.displayAvatarURL === 'function' ? m.displayAvatarURL({ extension: 'png', size: 512 }) : null,
          });
        }
      }
      if (holders.length > 0 && holders.length <= 60) {
        serializedRoles.push({
          id: r.id,
          name: r.name,
          position: r.position,
          hoist: !!r.hoist,
          members: holders,
        });
      }
    }

    const memberIndex = buildMemberIndex(serializedRoles);
    cachedRoster = {
      guildId: guild.id,
      guildName: guild.name,
      ownerId: guild.ownerId,
      totalMembers: guild.memberCount || members.size,
      updatedAt: new Date().toISOString(),
      roles: serializedRoles,
      members: memberIndex,
    };
    atomicJson(ROSTER_FILE, cachedRoster);
    console.log(`[ROSTER SYNC] Synced ${serializedRoles.length} roles (${Object.keys(memberIndex).length} tracked members / ${cachedRoster.totalMembers} total) in ${guild.name}.`);
  } catch (err) {
    console.error('[ROSTER SYNC ERROR]:', err.message);
  }
  return cachedRoster;
}

async function syncServerUpdates(guild) {
  if (!guild) return cachedUpdates;
  try {
    const rich = await syncRichServerIntelligence(guild);
    if (rich) {
      cachedUpdates = rich;
      atomicJson(UPDATES_FILE, cachedUpdates);
      console.log(`[UPDATES SYNC] Synced rules (${rich.rulesText?.length || 0}c), ${rich.scheduledEvents?.length || 0} scheduled events, ${rich.socialFeedItems?.length || 0} social feeds, ${rich.items?.length || 0} updates/forums.`);
    }
  } catch (err) {
    console.error('[UPDATES SYNC ERROR]:', err.message);
  }
  return cachedUpdates;
}

function asksForAllRoles(text) {
  return /\b(?:all\s*roles?|saarey?\s*roles?|sarey?\s*roles?|every\s*role|sab\s*roles?|full\s*roles?|kon\s*kon\s*se\s*roles?|kitne\s*roles?|multiple\s*roles?)\b/i.test(String(text || ''));
}

function buildRosterAndServerContext(userQuery, targetUserIds = []) {
  const rawQuery = String(userQuery || '');
  const lower = rawQuery.toLowerCase();
  const lines = [];
  const wantsAllRoles = asksForAllRoles(rawQuery);
  const memberMap = (cachedRoster.members && Object.keys(cachedRoster.members).length > 0)
    ? cachedRoster.members
    : buildMemberIndex(cachedRoster.roles || []);

  // Identity-only IDs (for photo attribution) vs lore IDs (includes role/trait aliases like builder/funny/founder)
  const photoIdsSet = findMatchingMemberIds(rawQuery, memberMap, targetUserIds, false);
  const matchedIds = findMatchingMemberIds(rawQuery, memberMap, targetUserIds, true);

  // Build targeted lookup entries (Top Role by default; All Roles ONLY when asked)
  const lookupLines = [];
  for (const id of Array.from(matchedIds).slice(0, 8)) {
    const m = memberMap[id];
    const prof = COMMUNITY_PROFILES.find(p => p.id === id);
    if (!m && !prof) continue;
    const label = m ? `${m.displayName} (@${m.username}, <@${id}>)` : `${prof.name} (<@${id}>)`;
    const topRole = prof?.topRoleOverride || m?.topRole || 'Member';
    let entry = `- ${label} | Top Role: ${topRole}`;
    if (wantsAllRoles && m?.allRoles?.length) {
      entry += ` | ALL Roles: ${m.allRoles.join(', ')}`;
    }
    if (prof?.publicBio) {
      entry += ` | Known For: ${prof.publicBio}`;
    }
    if (prof?.askOnlyNote && prof.askOnlyRegex?.test(rawQuery)) {
      entry += ` | Personal Info Requested: ${prof.askOnlyNote}`;
    } else if (prof?.askOnlyNote) {
      entry += ` | Privacy Rule: Do NOT reveal Vault_OP's real name (Yeash/Yashu), age, or birth month unless asked!`;
    }
    lookupLines.push(entry);
  }
  if (lookupLines.length > 0) {
    lines.push(`[TARGET MEMBER LOOKUP — Mode: ${wantsAllRoles ? 'ALL ROLES REQUESTED' : 'TOP ROLE ONLY (do NOT list secondary roles)'}]:\n${lookupLines.join('\n')}`);
  }

  // Always include clean Primary-Role leadership & notable squad summary + optional full role buckets
  const coreSummary = COMMUNITY_PROFILES.map(p => `- ${p.name} (<@${p.id}>) => ${p.topRoleOverride}`).join('\n');
  lines.push(`[CORE SERVER LEADERSHIP & KEY MEMBERS (Primary Role)]:\n${coreSummary}`);

  const wantsRoleDirectory = wantsAllRoles || /\b(?:staff|team|role|roles|headz|marketing|community|developer|moderator|admin|authority|management|builder|forensic|creative|partner|member|kaun\s*kaun|list)\b/i.test(lower);
  if (cachedRoster.roles?.length > 0 && wantsRoleDirectory) {
    const filteredRoles = cachedRoster.roles.filter(r => wantsAllRoles || !SECONDARY_ROLE_PATTERNS.test(r.name));
    const staffLines = filteredRoles
      .slice(0, 22)
      .map(r => `- ${r.name}: ${r.members.map(m => `${m.displayName} (@${m.username})`).join(', ')}`);
    lines.push(`[LIVE SERVER ROLES — ${cachedRoster.guildName} (${cachedRoster.totalMembers} members)]:\n${staffLines.join('\n')}`);
  }

  const wantsRules = /\b(?:rule|rules|guideline|guidelines|ban|bans|mute|kick|warn|warnings|screen\s*share|ss\b|hack|cheat|conduct|allowed|policy|tier|tiers|how\s*to\s*join|join\s*kaise|town\s*join)\b/i.test(lower);
  const wantsEventsOrUpdates = /event|events|update|updates|announce|announcement|news|league|leagues|challenge|result|results|rule|guide|screen|share|apply|town|glacier|server|tournament|tourney|kya|hua|naya|live|stream|video|vid|short|shorts|reel|insta|instagram|yt|youtube|mpl|ipc|s3|stage|sunday|finale|pvp|kab|aaj|today|kal|next|upcoming|recent|pichh?la|ane\s*wala|aane\s*wala|honey\s*wala|hone\s*wala|schedule|match|prize|giveaway|winner|team|teams|roster|vault|suggestion|forum|tier/.test(lower);

  if (cachedUpdates.rulesText && wantsRules) {
    lines.push(`[OFFICIAL SERVER GUIDELINES & RULES (#guidelines)]:\n${cachedUpdates.rulesText}`);
  }

  if (wantsEventsOrUpdates) {
    const stState = readJson(STREAM_STATE_FILE, {});
    const endedStream = stState?.lastEndedStream;
    let endedStreamIst = '28 Dec 2026';
    if (endedStream?.endedAtMs) {
      try {
        endedStreamIst = new Date(endedStream.endedAtMs).toLocaleDateString('en-IN', {
          timeZone: 'Asia/Kolkata',
          day: '2-digit',
          month: 'short',
          year: 'numeric',
        });
      } catch {}
    }
    const endedStreamTitle = endedStream?.title || 'Minecraft PvP League Grand Finals (LIVE)';
    lines.push(
      `[VAULTOP EVENT CADENCE, PVP LEAGUE STATUS & UPCOMING OUTLOOK (LATEST OFFICIAL DATA)]:\n` +
      `- **Minecraft PvP League (PvP Leagues / MPL) — OFFICIALLY ENDED:** PvP Leagues officially ended on **${endedStreamIst}** (the exact day of the last live stream: "${endedStreamTitle}"). Recent Shorts highlight clips posted afterwards are post-finale match highlights ONLY — PvP Leagues is **OVER**, not currently running!\n` +
      `- **This Upcoming Sunday Status (NO PLAN):** Is waley Sunday ko **koi event/tournament plan nahi hai** (NO planned Sunday event right now). Note: Even if Discord Scheduled Events still displays a generic weekly recurring "Tournaments" placeholder (e.g. 03 Jan, 5:00 pm IST), clarify clearly that there is NO confirmed plan for this Sunday.\n` +
      `- **IPC S3 (Indian PvP Championship Season 3) — UPDATED OUTLOOK:** Possibly in **March** (**March mein hone ke chances hain — NO confirmed exact date yet**). Previously speculated for late January, now moved/expected around **March** (never say late January, and NEVER invent a fixed date!).`
    );
    if (cachedUpdates.scheduledEvents?.length > 0) {
      const evLines = cachedUpdates.scheduledEvents.map(ev =>
        `- "${ev.name}" | Starts: ${ev.startIst}${ev.endIst ? ` -> Ends: ${ev.endIst}` : ''} | Location: ${ev.location} | Interested: ${ev.userCount}${ev.description ? ` | Details: ${ev.description}` : ''}`
      );
      lines.push(`[DISCORD SCHEDULED EVENTS (UPCOMING / ACTIVE)]:\n${evLines.join('\n')}`);
    }
    if (cachedUpdates.socialFeedItems?.length > 0) {
      const sfLines = cachedUpdates.socialFeedItems.slice(0, 6).map(u => `[#social-feeds ${u.ist || u.at}] ${u.text}`);
      lines.push(`[RECENT #SOCIAL-FEEDS (YOUTUBE / SHORTS / STREAMS / TOURNEY POSTS)]:\n${sfLines.join('\n')}`);
    }
    if (cachedUpdates.items?.length > 0) {
      const updLines = cachedUpdates.items.slice(0, 22).map(u => `[#${u.channel} ${u.ist || u.at}] ${u.text}`);
      lines.push(`[RECENT VAULTOP GLACIER ANNOUNCEMENTS, LEAGUES, TEAMS, GIVEAWAYS & FORUMS]:\n${updLines.join('\n')}`);
    }
  }

  return {
    text: lines.join('\n\n'),
    hasMemberMatch: lookupLines.length > 0 || matchedIds.size > 0,
    matchedIds: Array.from(matchedIds),
    photoTargetIds: Array.from(photoIdsSet),
    memberMap,
  };
}

module.exports = {
  syncGuildRoster,
  syncServerUpdates,
  syncPublicChatPulse,
  isPublicCommunityChannel,
  extractRichMessageText,
  detectDiscordBotCommand,
  buildRosterAndServerContext,
  findMatchingMemberIds,
  COMMUNITY_PROFILES,
  getCachedRoster: () => cachedRoster,
  getCachedUpdates: () => cachedUpdates,
};
