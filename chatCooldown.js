function createLimiter({ now = Date.now, interval = 3000, max = 5000 } = {}) {
  const seen = new Map();
  return key => {
    const time = now();
    const previous = seen.get(key);
    if (previous !== undefined && time - previous < interval) return false;
    seen.delete(key);
    seen.set(key, time);
    if (seen.size > max) seen.delete(seen.keys().next().value);
    return true;
  };
}

const limit = createLimiter({ interval: Number(process.env.AI_CHAT_COOLDOWN_MS) || 3000 });

function scoped(message) {
  if (!message.guild || message.author?.bot) return false;
  const ch = message.channel;
  const aiIds = (process.env.FLEX_AI_CHAT_IDS || '1584462230651543578').split(',');
  return aiIds.includes(ch?.id) || /ai[-_ ]?chat|ᴀɪ-ᴄʜᴀᴛ/i.test(ch?.name || '');
}

function allow(message) {
  return !scoped(message) || limit(`${message.guild.id}:${message.channel.id}:${message.author.id}`);
}

module.exports = { allow, scoped, createLimiter };
