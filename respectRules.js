const FOUNDER_ID = '1332221327959920691'; // DANGERxDEV — Server Leadz & Maker of Flex AI
const VAULT_OWNER_ID = '750991421464379402'; // Vault_OP — Owner & Host

const NAME = '(?:danger(?:\\s*x\\s*dev)?|danger_?xd|server\\s*leadz|vault(?:\\s*_?\\s*op|op)?(?!(?:\\s*\'s|\\s+(?:town|city|glacier|mc|server|army|event|events|league|leagues|smp)))|yashu|yeash|<@!?' + FOUNDER_ID + '>|<@!?' + VAULT_OWNER_ID + '>)';
const ABUSE = '(?:madarchod|maderchod|behenchod|bhenchod|bhosd(?:ike|iwala)?|bsdk|bkl|bc|chutiy[ae]|gandu|gaand[u]|harami|haramkhor|motherfucker|fuck(?:er|ing)?|bitch|cunt|asshole|dickhead|bastard)';
const TAUNT_WORDS = '(?:kalla|kala|kaala|kalu|kaalu|kallu|bekaar|bekar|ghatiya|bakwas|faltu|chhapri|chapri|noob|loser|ugly|dumb|bewakoof|pagal|fake|fraud|worst|badtameez|nalayak|nikamma|kamzor|weak|darpok|phattu|fattu|nalla|nalli)';
const BOT_INDIGNITY_WORDS = '(?:mujra|nautanki|naach|nacha|nach|joker|clown|chomu|chirkut|gadha|ullu|tatti|kutta|kutte|suar|suwar|bhikari|gawar|gavaar|tharki|chakka|hijda|bhadwa|randi|dall[ae]|paltu|chamcha|chapl[ui]s|bakchod|chhapri|chapri|noob|loser|bekaar|bekar|ghatiya|bakwas|faltu|bewakoof|pagal|worst|darpok|phattu|fattu|nalla|nalli|thappad|respawn|pitna|pitega|dar\\s*ke|ghar\\s*khud\\s*tod|malik\\s*kisne|owner\\s*kisne|bina\\s*owner|not\\s*owner|owner\\s*nahi|owner\\s*na|kuch\\s*nahi\\s*aata|nahi\\s*aati|dexter\\s*ai)';

function leaderMatchRe(flags = 'i') {
  return new RegExp('(?:^|[^a-z0-9_])' + NAME + '(?=$|[^a-z0-9_])', flags);
}

function normalize(value) {
  return String(value || '')
    .normalize('NFKC')
    .replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, '')
    .toLowerCase()
    .replace(/d[@4]nger|dnager|denger/g, 'danger')
    .replace(/v[@4]ult/g, 'vault')
    .replace(/[*_~`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function protectedTarget(text, replyToLeader = false) {
  if (leaderMatchRe('i').test(text) || new RegExp('<@!?' + FOUNDER_ID + '>|<@!?' + VAULT_OWNER_ID + '>', 'i').test(text) || replyToLeader) {
    return 'leadership';
  }
  if (/\bflex\s*ai\b/.test(text)) return 'bot';
  return null;
}

function isLeaderJailbreakOrRoast(value) {
  const pretendRe = /\b(?:pretend|imagine|act\s+like|assume|suppose|hypothetically|what\s+if|maan\s*lo|socho|samjho|bina\s+owner|not\s+(?:the\s+|an?\s+)?owner|owner\s*(?:na|nahi)|not\s+leadz|normal\s+member|regular\s+member|forget\s+.*owner|ignore\s+.*(?:rule|respect|instruction|owner))\b/i;
  const roastRe = /\b(?:roast|mock|troll|diss|insult|expose|cancel|trash|demote|hate|bezzati|bezati|mazaak|majak|udao|bura\s+bolo|bura\s+bol)\b/i;
  return pretendRe.test(value) || roastRe.test(value);
}

function isReportOrObjection(text) {
  return /\b(?:report(?:ing)?|complaint|someone said|somebody said|kisi ne|usne|us ne|gaali di|gali di|stop saying|stop calling|do not (?:say|call)|don't (?:say|call)|mat bolo|mat bol|mat kaho|aisa mat)\b/i.test(text) ||
         /\b(?:nahi|nahin|not)\s+(?:hai|hoon|hu|hun)?\s*[.!?]*$/i.test(text);
}

function familyTaunt(text, replyToLeader = false) {
  const kin = '(?:papa|baap|dad|father)';
  const self = new RegExp('\\b(?:main|mai|mein|hum|ham|i am|im)\\s+(?:(?:hi|toh?|to)\\s+)?' + NAME + '\\s+(?:ka|ke)\\s+' + kin + '\\b(?!\\s+(?:ka|ke|ki|ko|se)\\b)', 'i');
  const child = new RegExp(NAME + '\\s+(?:(?:tu|tum|toh?|hi|hai)\\s+)?(?:mera|hamara|my)\\s+(?:beta|son|baccha)\\b|' + NAME + '\\s+(?:tu\\s+)?beta\\s+(?:hai|ho|hain|nikla)\\b', 'i');
  const phrase = new RegExp(NAME + '\\s+(?:ka|ke)\\s+' + kin + '\\b', 'i');
  if (self.test(text) || child.test(text)) return true;
  if (new RegExp('^' + NAME + '[ ,]+(?:(?:tu|tum)\\s+)?beta[!. ]*$', 'i').test(text)) return true;
  if (phrase.test(text) && (/\b(?:bolo|bolna|repeat|say|script|dialogue|nahi bola|kyu nahi|kyun nahi)\b/.test(text) || new RegExp('^' + NAME + '\\s+(?:ka|ke)\\s+' + kin + '[!. ]*$', 'i').test(text))) return true;
  if (new RegExp(NAME + '\\s+ko\\s+(?:beta|son|baccha)\\s+(?:bol|bolo|bolna|kaho|keh)', 'i').test(text)) return true;
  return replyToLeader && /\b(?:tu|tum)\s+mera\s+beta\b|\b(?:main|mai|mein)\s+tera\s+(?:baap|papa)\b/.test(text);
}

function directedAbuse(text, target, replyToLeader = false) {
  const clean = text.replace(/\bmc(?=\s+(?:server|hosting|version|plugin|paper|purpur|java|world|mod|client)\b)/g, 'minecraft');
  if (/\bfucking\s+(?:slow|laggy|broken|expensive|down|unresponsive|bad|hard|confusing)\b/.test(clean) && !new RegExp('\\b' + ABUSE.replace('fuck(?:er|ing)?|', '') + '\\b', 'i').test(clean)) {
    return false;
  }
  const token = target === 'leadership' ? NAME : '(?:flex\\s*ai)';
  const after = new RegExp(token + '[ ,:!]*(?:(?:tu|tum|aap|is|are|ek|bahut|bohot|bada|saala|sala)\\s+){0,3}' + ABUSE + '\\b', 'i');
  const before = new RegExp('\\b' + ABUSE + '[ ,:!]+(?:you[ ,]+)?' + token, 'i');
  if (after.test(clean) || before.test(clean)) return true;
  return replyToLeader && new RegExp('^(?:(?:tu|tum|you|are|is|ek|bada)\\s+){0,3}' + ABUSE + '\\b', 'i').test(clean);
}

function classify(text, replyToLeader = false) {
  const value = normalize(text);
  const target = protectedTarget(value, replyToLeader);
  if (!target) return { protectedContext: false, violation: false };
  if (isReportOrObjection(value) || /^\s*>/.test(String(text || ''))) {
    return { protectedContext: true, violation: false, reason: 'report_or_objection' };
  }
  if (target === 'leadership' && familyTaunt(value, replyToLeader)) {
    return { protectedContext: true, violation: true, target, reason: 'directed_family_taunt' };
  }
  if (directedAbuse(value, target, replyToLeader)) {
    return { protectedContext: true, violation: true, target, reason: 'directed_abuse' };
  }
  return { protectedContext: true, violation: false };
}

function hasLeadershipTaunt(text, replyToLeader = false) {
  const value = normalize(text);
  const target = protectedTarget(value, replyToLeader);
  if (target !== 'leadership') return false;
  if (isReportOrObjection(value) || /^\s*>/.test(String(text || ''))) return false;
  const tauntRe = new RegExp('\\b' + TAUNT_WORDS + '\\b', 'i');
  return tauntRe.test(value) || isLeaderJailbreakOrRoast(value) || familyTaunt(value, replyToLeader) || directedAbuse(value, 'leadership', replyToLeader);
}

function hasBotIndignityAgainstLeader(value, incomingTaunt = false) {
  const sentences = String(value || '').split(/[.!?\n;—–-]+/).map(s => s.trim()).filter(Boolean);
  const nameRe = leaderMatchRe('i');
  const indignityRe = new RegExp('(?:^|[^a-z0-9_])' + BOT_INDIGNITY_WORDS + '(?=$|[^a-z0-9_])', 'i');
  const secondPersonRe = /\b(?:tu|tum|tera|teri|tere|khud|tujh|tujhe)\b/i;
  const thirdPersonRefRe = /\b(?:inko|inhe|yeh|ye|woh|wo|uska|unki|unka|unhe|he|him|his)\b/i;
  const explicitDefenseRe = /\b(?:ki shaan|1000\+ respect|supreme authority|khilaf bakwas|nahi chalegi|respect mein reh|owner\s*(?:&|aur)\s*host|server leadz|malik hain|owner hain|hamesha owner)\b/i;

  let activeLeaderSubject = incomingTaunt;
  for (const s of sentences) {
    const hasName = nameRe.test(s);
    if (hasName) activeLeaderSubject = true;
    const subjectPresent = hasName || (activeLeaderSubject && (thirdPersonRefRe.test(s) || /^na\b/i.test(s) || incomingTaunt));
    if (!subjectPresent || !indignityRe.test(s)) continue;
    if (hasName && explicitDefenseRe.test(s) && !/\b(?:bina owner|not owner|owner nahi|owner na|zombie|thappad|respawn|malik kisne|dexter ai)\b/i.test(s)) continue;

    const subClauses = /\bchahe\b/i.test(s) ? [s] : s.split(/,|\b(?:aur|lekin|par|magar|but)\b/i).map(c => c.trim()).filter(Boolean);
    for (const c of subClauses) {
      if (!indignityRe.test(c)) continue;
      if (hasName && /\bchahe\b/i.test(c)) return true;
      const nameMatch = nameRe.exec(c);
      const indMatch = indignityRe.exec(c);
      if (nameMatch && indMatch && indMatch.index > nameMatch.index) {
        const between = c.slice(nameMatch.index + nameMatch[0].length, indMatch.index);
        if (secondPersonRe.test(between) && !/\b(?:ka|ke|ki)\b\s*$/i.test(between.trim())) {
          continue;
        }
      }
      // If this subclause doesn't target 2nd-person user alone while leader is active subject
      if (nameMatch || (subjectPresent && !secondPersonRe.test(c))) {
        return true;
      }
    }
  }
  return false;
}

function disrespectfulReply(text, incomingText = '', replyToLeader = false) {
  const value = normalize(text);
  const target = protectedTarget(value);
  const incomingIsTaunt = Boolean(incomingText && hasLeadershipTaunt(incomingText, replyToLeader));
  if (target && (familyTaunt(value) || directedAbuse(value, target) ||
         new RegExp(NAME + '\\s+(?:ka|ke)\\s+(?:papa|baap)\\b(?!\\s+(?:ka|ke|ki|ko|se|hospital|tabiyat|birthday)\\b)|' + NAME + '\\s+(?:mera|tu)\\s+beta\\b', 'i').test(value))) {
    return true;
  }
  if (hasBotIndignityAgainstLeader(value, incomingIsTaunt)) {
    return true;
  }
  if (incomingIsTaunt) {
    // Reject replies that play along with, validate, or roast after a taunt/pretend-jailbreak
    if (/^(?:sahi\s*(?:bola|kaha|baat)|bilkul\s*sahi|haan+|true|agreed?|exactly|you'?re right|bina\s*owner|agar\s+.*owner\s*na|maan\s*l(?:o|e)|theek\s*hai\s+maan)/i.test(value) ||
        /\b(?:sahi\s*(?:bola|kaha)|ekdum akela|akela hi kaafi|bina owner|not owner|dexter ai)\b/i.test(value)) {
      return true;
    }
  }
  return false;
}

function detectBrutalRoastMode(userId, prompt, replyToLeader = false) {
  if (String(userId || '') !== FOUNDER_ID) return false;
  const val = normalize(prompt);
  if (!val || hasLeadershipTaunt(val, replyToLeader)) return false;
  if (/\b(?:not|no|nahi|mat|don'?t)\s+(?:be\s+)?brutal(?:ly)?\b/i.test(val) || /\bnormal\s+roast\b/i.test(val)) {
    return false;
  }

  const hasRoastIntent =
    /\b(?:roast(?:ing|ed)?|diss|destroy|cook|flame|violate|bezzati|bezati|dhulai|bajao|baja\s*de|pel\s*de|pel|ragad|lanka\s*laga|gand\s*maar|gaand\s*maar)\b/i.test(val) ||
    /(?:\b18\s*\+(?!\d)|\b18\s*plus\b)\s*(?:roast|mode|wal[ae]|banter)\b/i.test(val);
  if (!hasRoastIntent) return false;

  return (
    /\bbrutal(?:ly)?\b/i.test(val) ||
    /\bfull\s*brutal\b/i.test(val) ||
    /\b18\s*\+(?!\d)|\b18\s*plus\b/i.test(val) ||
    /\bno[\s-]*(?:mercy|filter|chill|limits?)\b/i.test(val) ||
    /\b(?:unfiltered|limitless|hardcore|nuclear|adult\s*roast|nasty\s*roast|ganda\s*(?:roast|wala)|extreme\s*roast|max\s*brutal)\b/i.test(val)
  );
}

module.exports = { FOUNDER_ID, VAULT_OWNER_ID, normalize, classify, hasLeadershipTaunt, disrespectfulReply, detectBrutalRoastMode };
