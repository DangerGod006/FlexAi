const fs = require('fs');
const path = require('path');
const rules = require('./respectRules');
const safety = require('./botSafety');

const file = path.join(__dirname, 'respect_moderation.json');
const seen = new Map();

async function moderateProtectedAbuse(message) {
  if (!message?.guild || message.author?.bot) return null;
  if (message.author.id === rules.FOUNDER_ID || message.author.id === rules.VAULT_OWNER_ID) return false;

  let replyToLeader = false;
  if (message.reference && message.reference.type !== 1 && typeof message.fetchReference === 'function') {
    if (/beta|papa|baap|chuti|gandu|fuck|bitch|bsdk|bkl|madar|behen|bhen|bhosd|harami|asshole/i.test(message.content || '')) {
      const referenced = await message.fetchReference().catch(() => null);
      replyToLeader = referenced?.author?.id === rules.FOUNDER_ID || referenced?.author?.id === rules.VAULT_OWNER_ID;
    }
  }

  const decision = rules.classify(message.content, replyToLeader);
  if (!decision.protectedContext) return null;
  if (!decision.violation) return false;
  if (seen.has(message.id)) return true;

  seen.set(message.id, Date.now());
  for (const [id, time] of seen) if (time < Date.now() - 600000) seen.delete(id);
  if (seen.size > 2000) seen.delete(seen.keys().next().value);

  const duration = 120000;
  const member = message.member;
  let action = 'unavailable';
  let deleted = false;

  if (member?.communicationDisabledUntilTimestamp > Date.now() + duration) {
    action = 'existing_longer_timeout';
  } else if (member?.moderatable) {
    try {
      await member.timeout(duration, 'Flex AI: directed disrespect/abuse toward Server Leadz / VaultOP');
      action = 'timeout_applied';
    } catch (error) {
      console.error('[RESPECT TIMEOUT]', error.code || error.name);
      action = 'timeout_failed';
    }
  }

  if (typeof message.delete === 'function') {
    try {
      await message.delete();
      deleted = true;
    } catch {}
  }

  try {
    const data = safety.readJson(file, { events: [] });
    data.events = [
      ...(data.events || []),
      {
        at: new Date().toISOString(),
        messageId: message.id,
        userId: message.author.id,
        channelId: message.channel.id,
        target: decision.target,
        reason: decision.reason,
        action,
        deleted,
      },
    ].slice(-200);
    safety.atomicJson(file, data);
  } catch (error) {
    console.error('[RESPECT AUDIT]', error.code || error.name);
  }

  const text = action === 'timeout_applied'
    ? '⚠️ **Respect Enforcement:** Personal abuse/taunting par **2-minute timeout** apply kiya gaya hai. DANGERxDEV (Server Leadz), VaultOP aur community ke saath respectful raho.'
    : action === 'existing_longer_timeout'
      ? '⚠️ Abusive message remove kiya gaya hai.'
      : '⚠️ Please keep it respectful toward Server Leadz DANGERxDEV, VaultOP, and VaultOP Town!';

  await message.channel.send({ content: text, allowedMentions: { parse: [] } }).catch(() => {});
  return true;
}

module.exports = { moderateProtectedAbuse };
