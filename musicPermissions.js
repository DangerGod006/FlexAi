const { PermissionsBitField } = require('discord.js');

const named = new Set([
  'vaultop ownz', 'server leadz', 'founder', 'co founder', 'cofounder', 'ceo',
  'developer headz', 'developer', 'dev', 'authority', 'managements', 'management s',
  'moderator', 'moderators', 'mod', 'forensic', 'staff', 'staff team',
  'community manager', 'marketing headz', 'creative headz', 'trial staff',
  'vip', 'v i p', 'vip plus', 'dj', 'operator', 'helper', 'support', 'boosters',
  'champions', 'youtubers',
]);

const privilegedRoleIds = new Set([
  '1417019917277859931', // VaultOP | Ownz
  '1510303592098168983', // Server Leadz
  '1475607661683933327', // Developer Headz
  '1487044796253081601', // Community Manager
  '1417019911510687857', // Marketing Headz
  '1546114686431399977', // Creative Headz
  '1487044330404188231', // Authority
  '1470112757256028180', // Developer
  '1478051704321872046', // Management's
  '1487044649464889434', // Moderators
  '1528656623495680072', // Forensic
  '1417019906477527050', // Staff
  '1509405002182033439', // Staff Team
  '1417019874986819657', // V.I.P
  '1383410304121311305', // Boosters
  '1516371498179497984', // Champions
]);

function canControlMusic(member, guild) {
  if (!member) return false;
  if (member.id === '1332221327959920691' || member.id === '750991421464379402') return true;
  try {
    const p = new PermissionsBitField(member.permissions?.bitfield ?? member.permissions ?? 0n);
    if (p.has(PermissionsBitField.Flags.Administrator) || p.has(PermissionsBitField.Flags.ManageGuild)) return true;
  } catch {}
  const roles = member.roles?.cache
    ? Array.from(member.roles.cache.values())
    : Array.isArray(member.roles)
      ? member.roles.map(id => guild?.roles?.cache?.get(id)).filter(Boolean)
      : [];
  return roles.some(role =>
    privilegedRoleIds.has(role.id) ||
    named.has(String(role.name || '').normalize('NFKC').replace(/[^a-z0-9]+/gi, ' ').trim().toLowerCase())
  );
}

module.exports = { canControlMusic };
