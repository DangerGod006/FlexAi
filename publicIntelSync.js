'use strict';

const SMALL_CAPS_MAP = {
  'ᴀ': 'a', 'ʙ': 'b', 'ᴄ': 'c', 'ᴅ': 'd', 'ᴇ': 'e', 'ꜰ': 'f', 'ɢ': 'g', 'ʜ': 'h',
  'ɪ': 'i', 'ᴊ': 'j', 'ᴋ': 'k', 'ʟ': 'l', 'ᴍ': 'm', 'ɴ': 'n', 'ᴏ': 'o', 'ᴘ': 'p',
  'ǫ': 'q', 'ꞯ': 'q', 'ʀ': 'r', 'ꜱ': 's', 'ᴛ': 't', 'ᴜ': 'u', 'ᴠ': 'v', 'ᴡ': 'w',
  'ʏ': 'y', 'ᴢ': 'z',
};

const SENSITIVE_NAME_RE = /\b(?:ticket|tickets|tix|transcript|transcripts|logs?|staff|mod-chat|mod-logs?|moderator|moderators|admin-chat|admins|honeypot|antinuke|anti-nuke|maintenance|application|applications|appeal|appeals|confess|confessions|backup|backups|private|audit|strikes?|forensic|internal|verified-tix|confirmed|owner-chat|leadz-chat)\b/i;
const SENSITIVE_EXACT_PREFIX_RE = /^(?:support[-_]|ticket[-_]|staff[-_]|mod[-_]|log[-_])/i;

const PRIORITY_INFO_CHANNELS = [
  { id: '1451561808149352581', label: 'guidelines', kind: 'rules', limit: 15, maxLen: 1200 },
  { id: '1482035127583506685', label: 'about-vault', kind: 'info', limit: 8, maxLen: 700 },
  { id: '1554760912487981086', label: 'announcements', kind: 'announcement', limit: 10, maxLen: 750 },
  { id: '1451562372098429030', label: 'social-feeds', kind: 'social', limit: 12, maxLen: 750 },
  { id: '1581596069853134962', label: 'leagues-updates', kind: 'event', limit: 10, maxLen: 700 },
  { id: '1553681058929578074', label: 'update-board', kind: 'announcement', limit: 8, maxLen: 650 },
  { id: '1553636643112624128', label: 'bulletin-board', kind: 'announcement', limit: 8, maxLen: 650 },
  { id: '1451562521386418196', label: 'giveaways', kind: 'event', limit: 8, maxLen: 550 },
  { id: '1581596136559349872', label: 'teams-changes', kind: 'team', limit: 10, maxLen: 550 },
  { id: '1552309651058597933', label: 'challenges', kind: 'event', limit: 8, maxLen: 550 },
  { id: '1573006519450992650', label: 'results', kind: 'result', limit: 8, maxLen: 550 },
  { id: '1580990141789638766', label: 'minecraft-tiers', kind: 'info', limit: 6, maxLen: 450 },
  { id: '1519678832624402533', label: 'support', kind: 'info', limit: 8, maxLen: 500 },
  { id: '1553650047428591707', label: 'boosters', kind: 'info', limit: 5, maxLen: 450 },
];

const EXTRA_DISCOVERY_NAME_RE = /\b(?:announce|announcements|update|updates|event|events|rule|rules|guideline|guidelines|info|league|leagues|tournament|tourney|team|teams|giveaway|giveaways|challenge|challenges|result|results|news|feed|feeds|tier|tiers|patch|changelog|schedule|winner|winners)\b/i;
const PUBLIC_CHAT_NAME_RE = /\b(?:chill|general|chat|lobby|lounge|leagues-chat|teams-changes|support|minecraft-tiers|ai-chat)\b/i;

const OWO_SHORT_MAP = {
  ob: 'OwO Bot: Battle',
  owob: 'OwO Bot: Battle',
  oz: 'OwO Bot: Zoo',
  owoz: 'OwO Bot: Zoo',
  olb: 'OwO Bot: Open Lootbox',
  owolb: 'OwO Bot: Open Lootbox',
  owc: 'OwO Bot: Open Weapon Crate',
  owowc: 'OwO Bot: Open Weapon Crate',
  owoh: 'OwO Bot: Hunt',
  ocf: 'OwO Bot: Coinflip',
  owocf: 'OwO Bot: Coinflip',
  opray: 'OwO Bot: Pray',
  odaily: 'OwO Bot: Daily',
  ocash: 'OwO Bot: Check Cash',
  oinv: 'OwO Bot: Inventory',
  oquest: 'OwO Bot: Quest',
  osell: 'OwO Bot: Sell',
  ouse: 'OwO Bot: Use Item',
  oequip: 'OwO Bot: Equip',
  oab: 'OwO Bot: Accept Battle',
  ow: 'OwO Bot: Weapons',
  owo: 'OwO Bot command',
};

function detectDiscordBotCommand(rawText) {
  const s = String(rawText || '').trim();
  if (!s || s.length > 80) return null;
  const lower = s.toLowerCase();
  const first = lower.split(/\s+/)[0];
  if (OWO_SHORT_MAP[first] && s.split(/\s+/).length <= 3) {
    return OWO_SHORT_MAP[first];
  }
  if (/^owo\s+(?:h|hunt|b|battle|z|zoo|lb|wc|cf|coinflip|s|slots|pray|curse|daily|cash|cowoncy|inv|sell|use|quest|w|weapons?|equip|level)\b/i.test(lower)) {
    return 'OwO Bot command';
  }
  if (/^pls\s+[a-z]{2,15}\b/i.test(lower)) return 'Dank Memer Bot command';
  if (/^k(?:d|g|c|lu|wi|mt)$/i.test(lower)) return 'Karuta Bot command';
  if (/^\$(?:wa|wg|ha|hg|wx|hx|tu|dk|daily|rolls?|rt)\b/i.test(lower)) return 'Mudae Bot command';
  if (/^[!/?.$][a-z][a-z0-9_-]{1,20}(?:\s+.*)?$/i.test(lower) && s.split(/\s+/).length <= 4) {
    return 'Discord Bot prefix command';
  }
  return null;
}

function normalizeChannelLabel(raw) {
  let out = '';
  for (const ch of String(raw || '').normalize('NFKD')) {
    if (/[\u0300-\u036f]/.test(ch)) continue;
    out += SMALL_CAPS_MAP[ch] || ch;
  }
  return out
    .toLowerCase()
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function isSensitiveName(rawName) {
  const norm = normalizeChannelLabel(rawName);
  if (!norm) return false;
  return SENSITIVE_NAME_RE.test(norm) || SENSITIVE_EXACT_PREFIX_RE.test(norm);
}

function isPublicCommunityChannel(channel, guild) {
  if (!channel || !guild) return false;
  // Private threads (12) are never public
  if (channel.type === 12) return false;
  if (isSensitiveName(channel.name)) return false;

  const parent = channel.parent || (channel.parentId ? guild.channels.cache.get(channel.parentId) : null);
  if (parent && isSensitiveName(parent.name)) return false;
  // If thread's grandparent is a category with sensitive name
  const grandParent = parent?.parent || (parent?.parentId ? guild.channels.cache.get(parent.parentId) : null);
  if (grandParent && isSensitiveName(grandParent.name)) return false;

  const everyoneRole = guild.roles?.everyone;
  if (!everyoneRole) return false;
  try {
    const permTarget = typeof channel.isThread === 'function' && channel.isThread() && parent ? parent : channel;
    if (typeof permTarget.permissionsFor !== 'function') return false;
    const perms = permTarget.permissionsFor(everyoneRole);
    return !!(perms && perms.has('ViewChannel'));
  } catch {
    return false;
  }
}

function resolveDiscordTimestamps(text) {
  return String(text || '').replace(/<t:(\d+)(?::[a-zA-Z])?>/g, (_, sec) => {
    try {
      const dt = new Date(Number(sec) * 1000).toLocaleString('en-IN', {
        timeZone: 'Asia/Kolkata',
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
        hour12: true,
      });
      return `${dt} IST`;
    } catch {
      return _;
    }
  });
}

function collectComponentsV2Text(node, out) {
  if (!node) return;
  if (Array.isArray(node)) {
    for (const item of node) collectComponentsV2Text(item, out);
    return;
  }
  if (typeof node !== 'object') return;
  // Support BOTH plain JSON objects and discord.js Component class instances (which use prototype getters)
  const raw = node.data && typeof node.data === 'object' ? node.data : {};
  const content = typeof node.content === 'string' ? node.content : raw.content;
  const label = typeof node.label === 'string' ? node.label : raw.label;
  const url = typeof node.url === 'string' ? node.url : raw.url;
  const description = typeof node.description === 'string' ? node.description : raw.description;
  const accessory = node.accessory ?? raw.accessory;
  const components = Array.isArray(node.components) ? node.components : raw.components;
  const items = Array.isArray(node.items) ? node.items : raw.items;

  if (typeof content === 'string' && content.trim()) {
    out.push(content.trim());
  }
  if (typeof label === 'string' && label.trim() && typeof url === 'string' && url.trim()) {
    out.push(`[${label.trim()}](${url.trim()})`);
  }
  if (typeof description === 'string' && description.trim()) {
    out.push(description.trim());
  }
  if (accessory) collectComponentsV2Text(accessory, out);
  if (Array.isArray(components)) collectComponentsV2Text(components, out);
  if (Array.isArray(items)) collectComponentsV2Text(items, out);
}

function extractRichMessageText(m) {
  if (!m) return '';
  const parts = [];
  if (typeof m.content === 'string' && m.content.trim()) {
    parts.push(m.content.trim());
  }
  if (Array.isArray(m.embeds) && m.embeds.length) {
    for (const e of m.embeds) {
      const embPieces = [];
      if (e.author?.name) embPieces.push(e.author.name);
      if (e.title) embPieces.push(e.title);
      if (e.description) embPieces.push(e.description);
      if (Array.isArray(e.fields)) {
        for (const f of e.fields) {
          if (f?.name || f?.value) embPieces.push(`${f.name || ''}: ${f.value || ''}`.trim());
        }
      }
      if (e.footer?.text && !/^(?:powered by|flex ai|today at)/i.test(e.footer.text.trim())) {
        embPieces.push(e.footer.text);
      }
      const joined = embPieces.filter(Boolean).join(' | ').trim();
      if (joined) parts.push(joined);
    }
  }
  const compParts = [];
  if (Array.isArray(m.components) && m.components.length) {
    collectComponentsV2Text(m.components, compParts);
  }
  if (compParts.length) parts.push(compParts.join(' | '));

  if (!parts.length && m.attachments) {
    const names = [];
    const iter = typeof m.attachments.values === 'function' ? m.attachments.values() : (Array.isArray(m.attachments) ? m.attachments : []);
    for (const a of iter) {
      if (a?.name) names.push(a.name);
    }
    if (names.length) parts.push(`[Attachment: ${names.join(', ')}]`);
  }

  return resolveDiscordTimestamps(parts.join(' | '))
    .replace(/<a?:([a-zA-Z0-9_]+):\d+>/g, ':$1:')
    .replace(/[─━═•·▪▫▶◀┃]{3,}/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function formatIstShort(ms) {
  if (!ms) return '';
  try {
    return new Date(ms).toLocaleString('en-IN', {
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

async function syncRichServerIntelligence(guild) {
  if (!guild) return null;
  await guild.channels.fetch().catch(() => {});

  const seenIds = new Set();
  const targets = [];

  for (const cfg of PRIORITY_INFO_CHANNELS) {
    const ch = guild.channels.cache.get(cfg.id) || await guild.channels.fetch(cfg.id).catch(() => null);
    if (!ch || !isPublicCommunityChannel(ch, guild)) continue;
    seenIds.add(ch.id);
    targets.push({ ch, label: cfg.label, kind: cfg.kind, limit: cfg.limit, maxLen: cfg.maxLen });
  }

  // Auto-discover any additional public info/announcement/event/league channels
  for (const ch of guild.channels.cache.values()) {
    if (seenIds.has(ch.id)) continue;
    if (ch.type !== 0 && ch.type !== 5) continue;
    const norm = normalizeChannelLabel(ch.name);
    if (!EXTRA_DISCOVERY_NAME_RE.test(norm)) continue;
    if (!isPublicCommunityChannel(ch, guild)) continue;
    seenIds.add(ch.id);
    const kind = /rule|guideline/.test(norm)
      ? 'rules'
      : (/result|winner/.test(norm) ? 'result' : (/team/.test(norm) ? 'team' : (/feed|social/.test(norm) ? 'social' : 'announcement')));
    targets.push({ ch, label: norm || ch.name, kind, limit: 6, maxLen: 600 });
  }

  const ruleChunks = [];
  const socialFeedItems = [];
  const items = [];

  for (const t of targets) {
    if (typeof t.ch.messages?.fetch !== 'function') continue;
    const msgs = await t.ch.messages.fetch({ limit: t.limit }).catch(() => null);
    if (!msgs) continue;
    const chronological = Array.from(msgs.values()).sort((a, b) => (a.createdTimestamp || 0) - (b.createdTimestamp || 0));

    if (t.kind === 'rules') {
      for (const m of chronological) {
        const clean = extractRichMessageText(m);
        if (clean) ruleChunks.push(clean);
      }
      continue;
    }

    for (const m of msgs.values()) {
      const clean = extractRichMessageText(m);
      if (!clean || clean.length < 4) continue;
      // Filter individual /tiers lookup bot spam inside minecraft-tiers while keeping rules/instructions
      if (t.label === 'minecraft-tiers' && (/^\/tiers\b/i.test(clean) || /'s Tiers on (?:McTiers|PvPHQ|MCPvP|PvPTiers)/i.test(clean))) {
        continue;
      }
      const entry = {
        channel: t.label,
        kind: t.kind,
        at: m.createdAt ? m.createdAt.toISOString().slice(0, 10) : '',
        ist: formatIstShort(m.createdTimestamp),
        ts: m.createdTimestamp || 0,
        author: m.member?.displayName || m.author?.globalName || m.author?.username || '',
        text: clean.slice(0, t.maxLen || 650),
      };
      if (t.kind === 'social') socialFeedItems.push(entry);
      else items.push(entry);
    }
  }

  // Scan public Forum channels (e.g. library, suggestions) active threads
  for (const ch of guild.channels.cache.values()) {
    if (ch.type !== 15) continue; // GuildForum
    if (!isPublicCommunityChannel(ch, guild)) continue;
    const forumLabel = normalizeChannelLabel(ch.name) || 'forum';
    try {
      const active = await ch.threads.fetchActive().catch(() => null);
      const threads = active?.threads ? Array.from(active.threads.values()).slice(0, 8) : [];
      for (const th of threads) {
        if (!isPublicCommunityChannel(th, guild)) continue;
        const starter = await th.fetchStarterMessage().catch(() => null);
        const starterText = extractRichMessageText(starter);
        const ts = starter?.createdTimestamp || th.createdTimestamp || 0;
        items.push({
          channel: `${forumLabel}/${th.name.slice(0, 35)}`,
          kind: 'forum',
          at: ts ? new Date(ts).toISOString().slice(0, 10) : '',
          ist: formatIstShort(ts),
          ts,
          author: starter?.author?.username || '',
          text: `Forum Topic "${th.name}": ${starterText ? starterText.slice(0, 420) : '(Open community discussion)'}`,
        });
      }
    } catch {}
  }

  // Fetch Native Discord Scheduled Events
  const scheduledEvents = [];
  try {
    const evs = await guild.scheduledEvents.fetch().catch(() => null);
    if (evs) {
      for (const ev of evs.values()) {
        scheduledEvents.push({
          id: ev.id,
          name: ev.name,
          description: resolveDiscordTimestamps(ev.description || '').replace(/\s+/g, ' ').trim().slice(0, 500),
          startMs: ev.scheduledStartTimestamp || 0,
          startIst: formatIstShort(ev.scheduledStartTimestamp),
          endIst: formatIstShort(ev.scheduledEndTimestamp),
          status: ev.status,
          location: ev.entityMetadata?.location || ev.channel?.name || 'Discord / Server',
          userCount: ev.userCount || 0,
        });
      }
      scheduledEvents.sort((a, b) => (a.startMs || 0) - (b.startMs || 0));
    }
  } catch {}

  socialFeedItems.sort((a, b) => (b.ts || 0) - (a.ts || 0));
  items.sort((a, b) => (b.ts || 0) - (a.ts || 0));

  // Guarantee top 3 newest items from every non-forum channel before filling remaining slots by timestamp
  const selected = [];
  const selectedRefs = new Set();
  const perChCount = new Map();
  for (const item of items) {
    if (item.kind === 'forum') continue;
    const c = perChCount.get(item.channel) || 0;
    if (c < 3) {
      perChCount.set(item.channel, c + 1);
      selected.push(item);
      selectedRefs.add(item);
    }
  }
  for (const item of items) {
    if (selected.length >= 55) break;
    if (!selectedRefs.has(item)) {
      selected.push(item);
      selectedRefs.add(item);
    }
  }
  selected.sort((a, b) => (b.ts || 0) - (a.ts || 0));

  return {
    updatedAt: new Date().toISOString(),
    rulesText: ruleChunks.join('\n').slice(0, 4500),
    scheduledEvents: scheduledEvents.slice(0, 10),
    socialFeedItems: socialFeedItems.slice(0, 12),
    items: selected.slice(0, 55),
  };
}

async function syncPublicChatPulse(guild, staffRoleIds = [], limitPerChannel = 12) {
  if (!guild) return [];
  await guild.channels.fetch().catch(() => {});
  const staffSet = new Set(staffRoleIds || []);
  const collected = [];

  for (const ch of guild.channels.cache.values()) {
    if (ch.type !== 0 && ch.type !== 5) continue;
    if (!isPublicCommunityChannel(ch, guild)) continue;
    const norm = normalizeChannelLabel(ch.name);
    if (!PUBLIC_CHAT_NAME_RE.test(norm)) continue;
    if (typeof ch.messages?.fetch !== 'function') continue;

    const msgs = await ch.messages.fetch({ limit: limitPerChannel }).catch(() => null);
    if (!msgs) continue;
    for (const m of msgs.values()) {
      if (!m || m.author?.bot) continue;
      const raw = extractRichMessageText(m);
      if (!raw) continue;
      const member = m.member;
      const hasModPerms = !!(member?.permissions?.has?.('ManageMessages') || member?.permissions?.has?.('Administrator') || member?.permissions?.has?.('ModerateMembers'));
      const hasStaffRole = !!(member?.roles?.cache?.some?.(r => staffSet.has(r.id) || /staff|authority|leadz|ownz|manager|headz|mod|admin/i.test(r.name)));
      collected.push({
        id: m.id,
        ts: m.createdTimestamp || Date.now(),
        ist: formatIstShort(m.createdTimestamp),
        channelId: ch.id,
        channel: norm || ch.name,
        userId: m.author.id,
        username: m.author.username || 'user',
        displayName: member?.displayName || m.author.globalName || m.author.username || 'Member',
        isStaff: hasModPerms || hasStaffRole,
        text: raw.slice(0, 260),
      });
    }
  }

  collected.sort((a, b) => (a.ts || 0) - (b.ts || 0));
  return collected;
}

module.exports = {
  normalizeChannelLabel,
  isSensitiveName,
  isPublicCommunityChannel,
  resolveDiscordTimestamps,
  extractRichMessageText,
  detectDiscordBotCommand,
  syncRichServerIntelligence,
  syncPublicChatPulse,
};
