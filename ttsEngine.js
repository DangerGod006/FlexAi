'use strict';
const fs = require('fs');
const path = require('path');
const dns = require('dns');
const { Readable, PassThrough } = require('stream');
const { spawn } = require('child_process');
const { resolveFfmpegPath } = require('./mediaBootstrap');
const { detectDiscordBotCommand } = require('./vaultopRoster');
const { emojisToTokens } = require('./emojiHelper');
const { hasLeadershipTaunt } = require('./respectRules');

const FOUNDER_ID = '1332221327959920691'; // DANGERxDEV
const VAULT_OWNER_ID = '750991421464379402'; // Vault_OP
const DEFAULT_TTS_VOICE = 'hinglish_romantic';
const USER_PREFS_FILE = path.join(__dirname, 'tts_user_prefs.json');

const TTS_VOICES = {
  auto_romantic: {
    key: 'auto_romantic',
    mode: 'auto',
    enVoiceKey: 'english_romantic',
    hinglishVoiceKey: 'hinglish_romantic',
    id: 'hi-IN-SwaraNeural + en-US-AvaMultilingualNeural',
    lang: 'dual',
    rate: '-13%',
    pitch: '+5Hz',
    label: 'Auto Dual • Swara (Hinglish) + Ava (English)',
    desc: 'Hinglish speaks in cute romantic Swara; English speaks in heart-touching Ava',
  },
  auto_sweet_duo: {
    key: 'auto_sweet_duo',
    mode: 'auto',
    enVoiceKey: 'jenny_cute',
    hinglishVoiceKey: 'hinglish_romantic',
    id: 'hi-IN-SwaraNeural + en-US-JennyNeural',
    lang: 'dual',
    rate: '-14%',
    pitch: '+5Hz',
    label: 'Auto Sweetheart • Swara (Hinglish) + Jenny (English)',
    desc: 'Hinglish speaks in romantic Swara; English speaks in extra-cute girlfriend Jenny',
  },
  hinglish_romantic: {
    key: 'hinglish_romantic',
    mode: 'single',
    id: 'hi-IN-SwaraNeural',
    lang: 'hinglish',
    rate: '-13%',
    pitch: '+6Hz',
    label: 'Hindi (Hinglish) • Swara (Cute & Heart-Touching)',
    desc: 'Soft, tender, cute & heart-touching Hinglish girl voice + Hinglish AI replies',
  },
  english_romantic: {
    key: 'english_romantic',
    mode: 'single',
    id: 'en-US-AvaMultilingualNeural',
    lang: 'en',
    rate: '-14%',
    pitch: '+4Hz',
    label: 'English • Ava (Soft, Romantic & Heart-Touching)',
    desc: 'Soft, breathy, soulful & heart-touching English girl voice + English AI replies',
  },
  jenny_cute: {
    key: 'jenny_cute',
    mode: 'single',
    id: 'en-US-JennyNeural',
    lang: 'en',
    rate: '-14%',
    pitch: '+5Hz',
    label: 'English • Jenny (Cute Girlfriend)',
    desc: 'Warm, affectionate, bubbly cute English girl voice + English AI replies',
  },
  neerja_sweet: {
    key: 'neerja_sweet',
    mode: 'single',
    id: 'en-IN-NeerjaExpressiveNeural',
    lang: 'hinglish',
    rate: '-14%',
    pitch: '+4Hz',
    label: 'Hindi (Hinglish) • Neerja (Expressive Indian)',
    desc: 'Expressive Indian girl voice for Hinglish + Hinglish AI replies',
  },
  emma_warm: {
    key: 'emma_warm',
    mode: 'single',
    id: 'en-US-EmmaMultilingualNeural',
    lang: 'en',
    rate: '-13%',
    pitch: '+3Hz',
    label: 'English • Emma (Warm Velvet)',
    desc: 'Calm, intimate, late-night velvet English voice + English AI replies',
  },
};

const VOICE_KEY_ALIASES = {
  ava_sultry: 'auto_romantic',
  auto: 'auto_romantic',
  dual: 'auto_romantic',
  swara_hindi: 'hinglish_romantic',
  hindi: 'hinglish_romantic',
  hinglish: 'hinglish_romantic',
  hi: 'hinglish_romantic',
  swara: 'hinglish_romantic',
  english: 'english_romantic',
  en: 'english_romantic',
  ava: 'english_romantic',
  jenny: 'jenny_cute',
  neerja: 'neerja_sweet',
  emma: 'emma_warm',
};

// Unambiguous Hinglish / Hindi / Indian Discord SMS words (avoids colliding English tokens)
const HINGLISH_WORDS = new Set([
  'kya', 'kyun', 'kyu', 'kaise', 'kaisi', 'kaisa', 'kahan', 'kahaan', 'kidhar', 'kab', 'kaun', 'kon', 'kisko', 'kisse', 'kiski', 'kisne', 'kispe', 'kisme', 'kissey',
  'hai', 'hain', 'hoon', 'hun', 'nhi', 'nahi', 'nah', 'nh', 'hn', 'han', 'haan', 'hanji', 'naa', 'hoga', 'hogi', 'honge', 'thha', 'thhi',
  'yaar', 'yar', 'yarr', 'ywrr', 'yrr', 'yr', 'bhai', 'bhaiya', 'bhaisahab', 'jaan', 'jaanu', 'janu', 'shona', 'sona', 'babu', 'betu',
  'mera', 'meri', 'mere', 'merko', 'mujhe', 'mujhko', 'tera', 'teri', 'tere', 'terko', 'tujhe', 'tujhko', 'tu', 'hum', 'hume', 'humein', 'humko', 'hamara', 'hamari', 'humara', 'humari',
  'tum', 'tumhe', 'tumhein', 'tumhara', 'tumhari', 'tumko', 'apna', 'apni', 'apne', 'apnaa', 'aap', 'aapko', 'aapka', 'aapki', 'apko', 'apka', 'apke',
  'unko', 'unka', 'unki', 'unhe', 'usko', 'uska', 'uski', 'isko', 'iska', 'iski', 'yeh', 'ye', 'woh', 'wo', 'yehi', 'yahi', 'wahi', 'wohi',
  'sab', 'sb', 'sbb', 'sabko', 'sabhi', 'kuch', 'kuchh', 'kch', 'koi', 'khud', 'sirf', 'bas', 'bs', 'phir', 'fir', 'lekin', 'magar', 'agar', 'toh', 'vrna', 'warna', 'kyunki', 'isliye', 'waise', 'matlab',
  'idhar', 'idhr', 'udhar', 'udhr', 'yahan', 'yha', 'wahan', 'wha', 'kha', 'kaha', 'abhi', 'phle', 'pehle', 'baad', 'aaj', 'kal', 'parso', 'raat', 'subah', 'shaam', 'waqt',
  'kar', 'karle', 'kr', 'kro', 'karo', 'krlo', 'karlo', 'krdo', 'kardo', 'karna', 'krna', 'karni', 'karta', 'krta', 'karti', 'krti', 'karenge', 'karoge', 'karogey', 'kardiya', 'krdiya', 'karunga', 'karungi', 'kkrh',
  'rha', 'rhi', 'rhe', 'raha', 'rahi', 'rahe', 'bola', 'boli', 'bolo', 'bolna', 'bolte', 'kaha', 'kaho', 'kehna',
  'sun', 'sunn', 'suun', 'suno', 'sunno', 'sunao', 'dekh', 'dekho', 'dekhna', 'dekha', 'bta', 'bata', 'btao', 'batao', 'btana', 'batana', 'bataiye',
  'aao', 'aaja', 'aajao', 'aana', 'aaya', 'aayi', 'aaye', 'gya', 'gyi', 'gye', 'gaya', 'gayi', 'gaye',
  'jao', 'jaana', 'jana', 'jaoge', 'jaogey', 'jaa', 'chalo', 'chl', 'chlo', 'chal', 'chalta', 'chalti', 'raho', 'rehna', 'reh', 'rehta', 'rehti',
  'mil', 'milna', 'milta', 'milti', 'milte', 'mila', 'mili', 'mile', 'lagta', 'lagti', 'laga', 'lagi', 'lage', 'pta', 'pata', 'puch', 'pucho',
  'bhej', 'bhejo', 'bheja', 'likh', 'likho', 'likha', 'padh', 'padho', 'padha', 'bajao', 'baja', 'bajna', 'gaana', 'gana', 'aawaz', 'awaaz', 'awaz',
  'lelo', 'dedo', 'dai', 'dega', 'degi', 'denge', 'doge', 'dogey', 'loge', 'logey', 'lega', 'legi', 'lenge', 'liya', 'diya', 'kiya', 'hua', 'hui', 'huye', 'hota', 'hoti', 'hote',
  'chahiye', 'chahie', 'sakta', 'sakti', 'sakte', 'soja', 'sone', 'soya', 'soyi', 'utho', 'ruko', 'ruk', 'baith', 'baitho', 'nikal', 'bhag', 'hatt', 'pakad', 'chhod', 'maaro',
  'khana', 'khaya', 'peena', 'piya', 'hasna', 'hansi', 'rona', 'rooth', 'mana',
  'dil', 'dhadkan', 'pyaar', 'pyar', 'pyaare', 'pyaari', 'pyara', 'pyari', 'mohabbat', 'ishq', 'sukoon', 'saath', 'sath', 'paas', 'bina', 'intezaar', 'intezar', 'waada', 'vaada',
  'khwaab', 'khwab', 'sapna', 'sapne', 'yaad', 'yaadein', 'bhool', 'muskaan', 'aansu', 'gussa', 'naraaz', 'naraz', 'khush', 'udaas', 'pagal', 'pagli', 'deewana', 'deewani',
  'neend', 'zindagi', 'duniya', 'kismat', 'khuda', 'bhagwan', 'duaa', 'dua', 'shukriya', 'dhanyawad', 'namaste', 'salam', 'alaikum', 'maaf', 'dost', 'dosti', 'yaari',
  'mast', 'maza', 'masti', 'mazaak', 'mazak', 'bakwas', 'bakchod', 'bakchodi', 'tagda', 'tagdi', 'accha', 'achha', 'acha', 'theek', 'thik', 'thk', 'sahi', 'galat', 'bura', 'buri',
  'bht', 'bahut', 'bohot', 'thoda', 'thodi', 'thora', 'itna', 'itni', 'etna', 'etni', 'utna', 'kitna', 'kitni', 'zyada', 'jyda', 'jada', 'bilkul', 'ekdam', 'ekdum', 'jldi', 'jaldi', 'dheere', 'pakka', 'zaroor', 'jarur', 'shayad', 'maloom',
  'ladka', 'ladki', 'banda', 'bandi', 'chhora', 'chhori', 'bachcha', 'bacha', 'kaala', 'kaali', 'gora', 'gori', 'gande', 'gandi', 'aur', 'bhi', 'ek', 'ji', 'mein', 'na',
  'saala', 'saalo', 'sale', 'salo', 'abe', 'abey', 'arre', 'arrey', 'arey', 'oye', 'waah', 'wah', 'chup', 'chumma', 'pappi', 'gand', 'gaand', 'lund', 'chut', 'lauda', 'lavda', 'madarchod', 'behenchod', 'bsdk', 'chutiya', 'kamina', 'kamine', 'harami', 'kutta', 'kutti', 'ullu', 'gadha', 'ghanta',
  'wala', 'wali', 'wale', 'waisa', 'waisi', 'kaisa', 'aisa', 'aisi', 'aise', 'jaise', 'jaisa', 'jaisi',
]);

// Hinglish phrase pairs & morphological cues that rarely/never appear in English
const HINGLISH_PHRASE_OR_MORPH_RE = new RegExp(
  [
    '\\b(?:kya|kaisa|kaisi|sahi|thk|theek|mast|badiya|badhiya|cute|sweet|busy|online|offline|kon|kaha|kidhar)\\s+h\\b',
    '\\b(?:main|mein|mai|tu|aap|tum|theek|thik|thk|busy|online|fine|rha|rhi)\\s+hu\\b',
    '\\b(?:aa|ja|so|bol|kar|kr|de|le|sun|dekh)\\s+(?:na|ja|le|de|re|yr)\\b',
    '\\b[a-z]{2,}(?:ogey|aogey|egey|unga|ungi|aunga|aungi|kardiya|krdiya|waala|waali|waale)\\b',
  ].join('|'),
  'i'
);

// Everyday English chat words & contractions to accurately recognize real English sentences
const ENGLISH_COMMON_WORDS = new Set([
  'the', 'a', 'an', 'i', 'you', 'your', 'yours', 'we', 'our', 'ours', 'they', 'their', 'theirs', 'them', 'he', 'him', 'his', 'she', 'her', 'hers', 'it', 'its', 'me', 'my', 'mine', 'us',
  'am', 'is', 'are', 'was', 'were', 'be', 'been', 'being', 'have', 'has', 'had', 'having', 'do', 'does', 'did', 'doing', 'will', 'would', 'can', 'could', 'should', 'shall', 'may', 'might', 'must',
  'im', "i'm", 'ive', "i've", 'ill', "i'll", 'id', "i'd", 'youre', "you're", 'youve', "you've", 'youll', "you'll", 'youd', "you'd", 'were', "we're", 'theyre', "they're", 'whats', "what's", 'thats', "that's", 'its', "it's",
  'dont', "don't", 'didnt', "didn't", 'cant', "can't", 'wont', "won't", 'isnt', "isn't", 'arent', "aren't", 'wasnt', "wasn't", 'werent', "weren't",
  'wanna', 'gonna', 'gotta', 'kinda', 'sorta', 'lemme', 'gimme', 'ain', "ain't",
  'and', 'or', 'but', 'if', 'else', 'when', 'where', 'why', 'how', 'what', 'which', 'who', 'whom', 'whose', 'that', 'this', 'these', 'those', 'there', 'here',
  'in', 'on', 'at', 'by', 'for', 'from', 'with', 'without', 'about', 'into', 'over', 'under', 'after', 'before', 'while', 'during', 'between', 'through', 'to', 'of', 'up', 'down', 'out', 'off', 'away', 'back', 'around',
  'not', 'no', 'yes', 'yeah', 'yep', 'nope', 'nah', 'okay', 'ok', 'alright', 'sure', 'fine', 'please', 'pls', 'plz', 'sorry', 'thank', 'thanks', 'welcome',
  'hi', 'hey', 'hello', 'yo', 'sup', 'bye', 'goodbye', 'goodnight', 'morning', 'afternoon', 'evening', 'night', 'tonight', 'today', 'tomorrow', 'yesterday',
  'love', 'miss', 'missed', 'missing', 'like', 'hate', 'want', 'wishing', 'need', 'feel', 'feels', 'feeling', 'think', 'know', 'understand', 'believe', 'remember', 'forget', 'hope', 'wish',
  'heart', 'soul', 'mind', 'dream', 'dreams', 'sleep', 'sleeping', 'tired', 'bored', 'happy', 'sad', 'angry', 'lonely', 'alone', 'quiet', 'calm', 'warm', 'soft',
  'sweet', 'sweetheart', 'sweetie', 'cute', 'cutie', 'pretty', 'beautiful', 'handsome', 'lovely', 'dear', 'darling', 'honey', 'babe', 'baby', 'angel', 'crush', 'kiss', 'hug', 'cuddle', 'hold', 'touch',
  'stay', 'come', 'go', 'going', 'leave', 'leaving', 'wait', 'waiting', 'stop', 'start', 'begin', 'finish', 'done', 'ready', 'join', 'play', 'playing', 'game', 'match', 'win', 'lose', 'team', 'friend', 'friends', 'bro', 'sis', 'dude', 'man', 'guy', 'guys', 'girl', 'girls', 'boy', 'boys',
  'say', 'says', 'said', 'tell', 'told', 'speak', 'speaking', 'talk', 'talking', 'ask', 'asked', 'answer', 'reply', 'hear', 'hearing', 'listen', 'listening', 'look', 'looking', 'see', 'saw', 'watch', 'watching', 'read', 'write', 'send', 'sent', 'check',
  'voice', 'mic', 'mute', 'unmute', 'muted', 'sound', 'audio', 'music', 'song', 'sing', 'singing', 'chill', 'vibing', 'vibe', 'server', 'channel', 'chat', 'message', 'bot', 'admin', 'mod', 'member',
  'always', 'forever', 'never', 'every', 'everyone', 'someone', 'anyone', 'nobody', 'everybody', 'everything', 'nothing', 'something', 'anything', 'all', 'some', 'any', 'more', 'most', 'much', 'many', 'little', 'few', 'only', 'just', 'still', 'even', 'already', 'really', 'very', 'so', 'too', 'also', 'again', 'right', 'wrong', 'true', 'real', 'fake', 'good', 'bad', 'best', 'better', 'worst', 'nice', 'cool', 'great', 'awesome', 'amazing', 'fun', 'funny', 'lol', 'lmao', 'omg', 'wtf', 'idk', 'brb', 'afk', 'rn', 'tbh', 'fr',
  'second', 'seconds', 'minute', 'minutes', 'hour', 'hours', 'day', 'days', 'time', 'moment', 'moments', 'while', 'long', 'longer', 'soon', 'late', 'early', 'fast', 'slow', 'close', 'closer',
  'suck', 'dick', 'cock', 'pussy', 'ass', 'bitch', 'fuck', 'fucking', 'shit', 'nigga', 'give', 'take', 'make', 'made', 'get', 'got', 'getting', 'keep', 'let', 'put', 'help', 'try', 'work', 'working', 'call', 'meet', 'show', 'bring', 'live', 'online', 'offline', 'home', 'room', 'sleep', 'hungry', 'busy', 'hot', 'sexy', 'blowjob',
]);

let cachedUserPrefs = null;
const ttsAudioCache = new Map();
const inflightTts = new Map();
let edgeCooldownUntil = 0;

function loadUserTtsPrefs() {
  if (cachedUserPrefs) return cachedUserPrefs;
  try {
    if (fs.existsSync(USER_PREFS_FILE)) {
      const raw = JSON.parse(fs.readFileSync(USER_PREFS_FILE, 'utf8'));
      if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
        cachedUserPrefs = raw;
        return cachedUserPrefs;
      }
    }
  } catch {}
  cachedUserPrefs = {};
  return cachedUserPrefs;
}

function saveUserTtsPrefs(map) {
  cachedUserPrefs = map || {};
  try {
    const tmp = `${USER_PREFS_FILE}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(cachedUserPrefs, null, 2), 'utf8');
    fs.renameSync(tmp, USER_PREFS_FILE);
  } catch {}
}

function normalizeVoiceKey(voiceKey) {
  const raw = String(voiceKey || '').trim().toLowerCase();
  const aliased = VOICE_KEY_ALIASES[raw] || String(voiceKey || '').trim();
  return TTS_VOICES[aliased] ? aliased : DEFAULT_TTS_VOICE;
}

function getUserTtsVoicePref(userId) {
  if (!userId) return null;
  const prefs = loadUserTtsPrefs();
  const stored = prefs[String(userId)];
  if (!stored) return null;
  const voiceKey = normalizeVoiceKey(stored);
  const voiceCfg = TTS_VOICES[voiceKey];
  const preferredLanguage = voiceCfg.lang === 'hinglish' ? 'hinglish' : voiceCfg.lang === 'en' ? 'en' : 'auto';
  return { voiceKey, voiceCfg, lang: preferredLanguage, preferredLanguage, label: voiceCfg.label };
}

function resolveEffectiveTtsPref(userId, guildVoiceKey = DEFAULT_TTS_VOICE) {
  const personal = getUserTtsVoicePref(userId);
  if (personal) return { ...personal, isPersonal: true };
  const voiceKey = normalizeVoiceKey(guildVoiceKey);
  const voiceCfg = TTS_VOICES[voiceKey] || TTS_VOICES[DEFAULT_TTS_VOICE];
  const preferredLanguage = voiceCfg.lang === 'hinglish' ? 'hinglish' : voiceCfg.lang === 'en' ? 'en' : 'auto';
  return {
    voiceKey,
    voiceCfg,
    lang: preferredLanguage,
    preferredLanguage,
    label: voiceCfg.label,
    isPersonal: false,
  };
}

function setUserTtsVoicePref(userId, presetKey) {
  const uid = String(userId || '').trim();
  if (!uid) throw Error('Missing user ID.');
  const prefs = { ...loadUserTtsPrefs() };
  const raw = String(presetKey || '').trim().toLowerCase();
  if (['reset', 'reset_personal', 'clear', 'default'].includes(raw)) {
    delete prefs[uid];
    saveUserTtsPrefs(prefs);
    return { cleared: true, voiceKey: null, voiceCfg: null, preferredLanguage: 'auto' };
  }
  const voiceKey = normalizeVoiceKey(presetKey);
  prefs[uid] = voiceKey;
  saveUserTtsPrefs(prefs);
  const voiceCfg = TTS_VOICES[voiceKey];
  const preferredLanguage = voiceCfg.lang === 'hinglish' ? 'hinglish' : voiceCfg.lang === 'en' ? 'en' : 'auto';
  return { cleared: false, voiceKey, voiceCfg, lang: preferredLanguage, preferredLanguage };
}

function getVoiceDisplayInfo(voiceKey) {
  const normalized = normalizeVoiceKey(voiceKey);
  const primary = TTS_VOICES[normalized];
  if (primary.mode === 'auto') {
    const enVoice = TTS_VOICES[primary.enVoiceKey] || TTS_VOICES.english_romantic;
    const hinglishVoice = TTS_VOICES[primary.hinglishVoiceKey] || TTS_VOICES.hinglish_romantic;
    return {
      key: normalized,
      primary,
      isDual: true,
      enVoice,
      hinglishVoice,
      summaryLine: `Hinglish: \`${hinglishVoice.label}\` • English: \`${enVoice.label}\``,
    };
  }
  return {
    key: normalized,
    primary,
    isDual: false,
    enVoice: primary,
    hinglishVoice: primary,
    summaryLine: `\`${primary.label}\``,
  };
}

function detectTtsLanguage(text) {
  const stripped = String(text || '')
    .replace(/\bDanger\s*X\s*Dev\b/gi, ' ')
    .replace(/^[A-Za-z0-9\s._-]{1,28}\s+(?:ne\s+(?:bola|kaha)|says|said)\s*(?:\.\.\.|:)?\s*/i, '')
    .trim();
  if (!stripped) return 'en';
  if (/[\u0900-\u097F]/.test(stripped)) return 'hinglish';
  if (HINGLISH_PHRASE_OR_MORPH_RE.test(stripped)) return 'hinglish';

  const rawWords = stripped
    .toLowerCase()
    .split(/[^a-z']+/i)
    .map(w => w.replace(/^'+|'+$/g, ''))
    .filter(w => w.length >= 2);

  let hinglishHits = 0;
  let englishHits = 0;
  for (const w of rawWords) {
    if (HINGLISH_WORDS.has(w)) hinglishHits++;
    if (ENGLISH_COMMON_WORDS.has(w)) englishHits++;
  }

  if (hinglishHits >= 1) return 'hinglish';
  if (rawWords.length >= 2 && englishHits === 0) return 'hinglish';
  if (rawWords.length >= 3 && englishHits / rawWords.length < 0.34) return 'hinglish';
  return 'en';
}

function resolveVoiceForText(voiceKey, text, langHint = null) {
  const normalized = normalizeVoiceKey(voiceKey);
  const cfg = TTS_VOICES[normalized];
  const detectedLang = langHint === 'hinglish' || langHint === 'en' ? langHint : detectTtsLanguage(text);
  if (cfg.mode === 'auto') {
    const subKey = detectedLang === 'hinglish' ? cfg.hinglishVoiceKey : cfg.enVoiceKey;
    return {
      voiceCfg: TTS_VOICES[subKey] || TTS_VOICES.english_romantic,
      lang: detectedLang,
      modeKey: normalized,
    };
  }
  return {
    voiceCfg: cfg,
    lang: cfg.lang === 'hinglish' ? 'hinglish' : 'en',
    modeKey: normalized,
  };
}

function sanitizePrintableName(raw, fallback = 'Someone') {
  const nfkd = String(raw || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9\u00C0-\u024F\u0900-\u097F\s._-]/g, ' ')
    .replace(/[_.-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const alphaCount = (nfkd.match(/[a-zA-Z0-9\u0900-\u097F]/g) || []).length;
  if (alphaCount >= 2) return nfkd.slice(0, 26);
  const fb = String(fallback || 'Someone').replace(/[_.-]+/g, ' ').replace(/\s+/g, ' ').trim();
  return (fb || 'Someone').slice(0, 26);
}

function resolveTtsSpeakerName(actor) {
  const userObj = actor?.user || actor;
  const id = actor?.id || userObj?.id;
  if (id === FOUNDER_ID) return 'Danger X Dev';
  const rawDisplay = actor?.displayName || actor?.nickname || userObj?.globalName || userObj?.username;
  return sanitizePrintableName(rawDisplay, userObj?.username || 'Player');
}

function cleanTtsBody(rawText, message = null, { maxLen = 4000 } = {}) {
  let text = String(rawText || '').trim();
  if (!text) return '';

  // Always force Danger's account mentions to Danger X Dev regardless of display name
  text = text.replace(new RegExp(`<@!?${FOUNDER_ID}>`, 'g'), ' Danger X Dev ');

  // Resolve other user mentions cleanly
  text = text.replace(/<@!?(\d+)>/g, (_, uid) => {
    if (uid === FOUNDER_ID) return ' Danger X Dev ';
    const member = message?.guild?.members?.cache?.get?.(uid) || message?.mentions?.members?.get?.(uid);
    const user = member || message?.mentions?.users?.get?.(uid);
    return user ? ` ${resolveTtsSpeakerName(user)} ` : ' someone ';
  });

  // Channel & role mentions
  text = text.replace(/<#(\d+)>/g, (_, cid) => {
    const ch = message?.guild?.channels?.cache?.get?.(cid);
    const cname = ch ? sanitizePrintableName(ch.name, 'channel') : 'channel';
    return ` ${cname} `;
  });
  text = text.replace(/<@&(\d+)>/g, (_, rid) => {
    const role = message?.guild?.roles?.cache?.get?.(rid);
    const rname = role ? sanitizePrintableName(role.name, 'role') : 'role';
    return ` ${rname} `;
  });

  // Strip Discord custom emoji markup <a:name:123> & :fx_...: tokens
  text = emojisToTokens(text);
  text = text.replace(/<a?:[a-zA-Z0-9_]+:\d+>/g, ' ').replace(/:fx_[a-zA-Z0-9_]+:/g, ' ');

  // Strip markdown syntax & code wrappers
  text = text
    .replace(/```[\s\S]*?```/g, ' code snippet ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\|\|/g, ' ')
    .replace(/[*_~>#]/g, ' ');

  // Handle URLs cleanly
  const onlyLinks = /^(\s*https?:\/\/\S+\s*)+$/i.test(text);
  if (onlyLinks) return 'shared a link';
  text = text.replace(/https?:\/\/\S+/gi, ' a link ');

  // Preserve line-by-line cadence with natural breathing pauses
  text = text
    .split(/\r?\n+/)
    .map(line => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join(' ... ');

  if (!text) return '';
  if (hasLeadershipTaunt(text)) return '';
  if (maxLen > 0 && text.length > maxLen) {
    text = text.slice(0, maxLen - 4).replace(/\s+\S*$/, '').trim() + '...';
  }
  return text;
}

function shouldSkipVcChatTts(message) {
  if (!message || message.author?.bot) return true;
  const raw = String(message.content || '').trim();
  if (!raw && !(message.attachments?.size > 0)) return true;
  if (/^\s*[!/$?.][a-zA-Z0-9_-]+/.test(raw)) return true;
  if (detectDiscordBotCommand(raw)) return true;
  return false;
}

function buildChatMessageTtsLine(message, guildDefaultVoice = DEFAULT_TTS_VOICE) {
  if (shouldSkipVcChatTts(message)) return null;
  const isFounder = message.author?.id === FOUNDER_ID || message.member?.id === FOUNDER_ID;
  const speaker = isFounder ? 'Danger X Dev' : resolveTtsSpeakerName(message.member || message.author);
  const raw = String(message.content || '').trim();
  let spokenBody = cleanTtsBody(raw, message, { maxLen: isFounder ? 4000 : 1200 });

  const userPref = getUserTtsVoicePref(message.author?.id);
  const effectiveVoiceKey = userPref?.voiceKey || normalizeVoiceKey(guildDefaultVoice);
  const effectiveCfg = TTS_VOICES[effectiveVoiceKey] || TTS_VOICES[DEFAULT_TTS_VOICE];

  let lang;
  if (effectiveCfg.mode !== 'auto') {
    lang = effectiveCfg.lang === 'hinglish' ? 'hinglish' : 'en';
  } else {
    lang = spokenBody ? detectTtsLanguage(spokenBody) : 'hinglish';
  }

  if (!spokenBody && message.attachments?.size > 0) {
    const firstAtt = message.attachments.first();
    const ct = firstAtt?.contentType || '';
    if (lang === 'en') {
      spokenBody = ct.startsWith('image/') ? 'sent a photo' : ct.startsWith('audio/') ? 'sent a voice note' : 'sent a file';
    } else {
      spokenBody = ct.startsWith('image/') ? 'ek cute photo bheji' : ct.startsWith('audio/') ? 'ek voice note bheja' : 'ek file bheji';
    }
  }
  if (!spokenBody) return null;

  const spokenText = lang === 'hinglish'
    ? `${speaker} ne bola... ${spokenBody}`
    : `${speaker} says... ${spokenBody}`;

  return {
    speaker,
    lang,
    voiceKey: effectiveVoiceKey,
    isFounder,
    displayLine: `${isFounder ? 'DangerXDev' : speaker}: ${spokenBody}`,
    spokenText,
  };
}

function splitLanguageAwareSegments(text, voiceKey = DEFAULT_TTS_VOICE, langHint = null, maxSegmentChars = 290) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return [];

  const normalized = normalizeVoiceKey(voiceKey);
  const modeCfg = TTS_VOICES[normalized];

  // Split across complete sentence boundaries so long roasts/answers speak completely without cutoff
  const rawSentences = clean
    .split(/(?<=[.!?])\s+|\s*\.\.\.\s+/g)
    .map(p => p.trim())
    .filter(Boolean);

  const boundedPieces = [];
  for (const part of rawSentences.length ? rawSentences : [clean]) {
    if (part.length <= maxSegmentChars) {
      boundedPieces.push(part);
    } else {
      boundedPieces.push(...splitChunks(part, maxSegmentChars));
    }
  }

  const fixedLang = modeCfg.mode !== 'auto'
    ? (modeCfg.lang === 'hinglish' ? 'hinglish' : 'en')
    : null;

  const tagged = boundedPieces.map((part, idx) => ({
    text: part,
    lang: fixedLang || (idx === 0 && langHint ? langHint : detectTtsLanguage(part)),
  }));

  // Merge adjacent short segments up to maxSegmentChars so voice switches stay natural and zero chars are lost
  const merged = [];
  for (const seg of tagged) {
    const words = seg.text.split(/\s+/).filter(Boolean).length;
    const prev = merged[merged.length - 1];
    if (prev && (prev.lang === seg.lang || words < 3) && (prev.text.length + seg.text.length + 5) <= maxSegmentChars) {
      prev.text = `${prev.text}... ${seg.text}`;
    } else {
      merged.push({ ...seg });
    }
  }
  return merged;
}

function formatAiReplyForTts(rawReply, guild = null, maxLen = 4000) {
  let text = emojisToTokens(String(rawReply || ''));
  text = text
    .replace(new RegExp(`<@!?${FOUNDER_ID}>`, 'g'), ' Danger X Dev ')
    .replace(/<@!?(\d+)>/g, (_, uid) => {
      const m = guild?.members?.cache?.get?.(uid) || guild?.client?.users?.cache?.get?.(uid);
      return m ? ` ${resolveTtsSpeakerName(m)} ` : '';
    })
    .replace(/<#(\d+)>/g, (_, cid) => {
      const ch = guild?.channels?.cache?.get?.(cid);
      return ch ? ` ${sanitizePrintableName(ch.name, 'channel')} ` : '';
    })
    .replace(/<@&(\d+)>/g, ' ')
    .replace(/<a?:[a-zA-Z0-9_]+:\d+>/g, ' ')
    .replace(/:[a-zA-Z0-9_]+:/g, ' ')
    .replace(/```[\s\S]*?```/g, '')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/^\s*(?:[-*•]+|\d+[.)])\s+/gm, '')
    .replace(/[*_~>#|]/g, ' ')
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, ' ')
    .replace(/\r?\n+/g, ' ... ')
    .replace(/\s+/g, ' ')
    .trim();

  if (maxLen > 0 && text.length > maxLen) {
    text = text.slice(0, maxLen - 4).replace(/\s+\S*$/, '').trim() + '...';
  }
  return text;
}

function shapeRomanticTtsCadence(text, maxLen = 480) {
  let out = String(text || '').replace(/\s+/g, ' ').trim();
  if (!out) return '';
  out = out
    .replace(/\s*—\s*|\s*-\s+/g, '... ')
    .replace(/\b([A-Z]{4,})\b/g, w => (w === 'DANGERXDEV' ? 'Danger X Dev' : w.toLowerCase()))
    .replace(/!{2,}/g, '!')
    .replace(/\?{2,}/g, '?')
    .replace(/\s*\.\.\.\s*/g, '... ')
    .replace(/\s+/g, ' ')
    .trim();
  return out.length > maxLen ? out.slice(0, maxLen).replace(/\s+\S*$/, '').trim() : out;
}

function splitChunks(text, maxLen = 180) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  if (clean.length <= maxLen) return [clean];
  const chunks = [];
  let rest = clean;
  while (rest.length > 0) {
    if (rest.length <= maxLen) {
      chunks.push(rest);
      break;
    }
    const minBreak = Math.floor(maxLen * 0.45);
    let idx = Math.max(
      rest.lastIndexOf(', ', maxLen),
      rest.lastIndexOf('; ', maxLen),
      rest.lastIndexOf(': ', maxLen)
    );
    if (idx < minBreak) idx = rest.lastIndexOf(' ', maxLen);
    if (idx < Math.floor(maxLen * 0.4)) idx = maxLen;
    else if (rest[idx] === ',' || rest[idx] === ';' || rest[idx] === ':') idx += 1;
    chunks.push(rest.slice(0, idx).trim());
    rest = rest.slice(idx).trim();
  }
  return chunks.filter(Boolean);
}

async function synthesizeEdgeTts(text, voiceCfg) {
  if (Date.now() < edgeCooldownUntil) {
    throw Error('Edge TTS cooldown active (429 protection)');
  }
  const { EdgeTTS } = require('@andresaya/edge-tts');
  let lastErr = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const tts = new EdgeTTS();
      await Promise.race([
        tts.synthesize(text, voiceCfg.id, {
          rate: voiceCfg.rate,
          pitch: voiceCfg.pitch,
          volume: '+5%',
        }),
        new Promise((_, rej) => setTimeout(() => rej(Error('Edge TTS timeout')), attempt === 0 ? 4200 : 4500)),
      ]);
      const buf = tts.toBuffer();
      if (buf && buf.length > 256) return buf;
      throw Error('Empty Edge TTS audio buffer');
    } catch (err) {
      lastErr = err;
      const is429 = err?.status === 429 || /429/.test(String(err?.message || ''));
      if (is429) {
        edgeCooldownUntil = Date.now() + 25000;
        break;
      }
      if (attempt === 0) await new Promise(r => setTimeout(r, 100));
    }
  }
  throw lastErr || Error('Edge TTS failed');
}

async function synthesizeGoogleFallback(text, lang) {
  const isEn = lang === 'en';
  const tl = isEn ? 'en-GB' : 'hi';
  const speed = isEn ? '0.90' : '0.88';
  const parts = splitChunks(text, 175);
  const buffers = [];
  for (const part of parts) {
    const url = `https://translate.googleapis.com/translate_tts?ie=UTF-8&client=gtx&tl=${encodeURIComponent(tl)}&ttsspeed=${speed}&q=${encodeURIComponent(part)}`;
    const res = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0' },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw Error(`Fallback TTS HTTP ${res.status}`);
    const b = Buffer.from(await res.arrayBuffer());
    if (b.length > 256) buffers.push(b);
  }
  if (!buffers.length) throw Error('Fallback TTS produced empty audio');
  return {
    buffer: Buffer.concat(buffers),
    fallbackFlavor: isEn ? 'en' : 'hi',
  };
}

function getCachedTts(cacheKey) {
  const hit = ttsAudioCache.get(cacheKey);
  if (!hit) return null;
  if (Date.now() - hit.createdAt > 5 * 60 * 1000) {
    ttsAudioCache.delete(cacheKey);
    return null;
  }
  return hit.value;
}

function setCachedTts(cacheKey, value) {
  if (ttsAudioCache.size >= 48) {
    const oldestKey = ttsAudioCache.keys().next().value;
    if (oldestKey !== undefined) ttsAudioCache.delete(oldestKey);
  }
  ttsAudioCache.set(cacheKey, { createdAt: Date.now(), value });
}

async function synthesizeTtsAudio(text, voiceKey = DEFAULT_TTS_VOICE, langHint = null) {
  const cadenceText = shapeRomanticTtsCadence(text);
  if (!cadenceText) throw Error('Nothing to speak.');

  const { voiceCfg, lang } = resolveVoiceForText(voiceKey, cadenceText, langHint);
  const cacheKey = `${voiceCfg.key}::${lang}::${cadenceText.toLowerCase()}`;
  const cached = getCachedTts(cacheKey);
  if (cached) return cached;
  if (inflightTts.has(cacheKey)) return inflightTts.get(cacheKey);

  const task = (async () => {
    try {
      const buffer = await synthesizeEdgeTts(cadenceText, voiceCfg);
      const result = { buffer, voice: voiceCfg, lang, engine: 'edge', fallbackFlavor: null };
      setCachedTts(cacheKey, result);
      return result;
    } catch (edgeErr) {
      console.warn('[TTS EDGE FALLBACK]:', edgeErr?.message || edgeErr);
      const fb = await synthesizeGoogleFallback(cadenceText, lang);
      const result = { buffer: fb.buffer, voice: voiceCfg, lang, engine: 'gtx', fallbackFlavor: fb.fallbackFlavor };
      setCachedTts(cacheKey, result);
      return result;
    }
  })().finally(() => inflightTts.delete(cacheKey));

  inflightTts.set(cacheKey, task);
  return task;
}

function prefetchTtsAudio(text, voiceKey = DEFAULT_TTS_VOICE, langHint = null) {
  return synthesizeTtsAudio(text, voiceKey, langHint).catch(() => null);
}

function warmTtsEngine() {
  // Pre-warm Edge/Google TTS DNS entries without consuming Edge WebSocket rate quota
  return Promise.all([
    new Promise(r => dns.lookup('speech.platform.bing.com', () => r(true))),
    new Promise(r => dns.lookup('translate.googleapis.com', () => r(true))),
  ]);
}

function openTtsPcmStream(audioResult) {
  const ffmpeg = resolveFfmpegPath();
  const output = new PassThrough({ highWaterMark: 262144 });
  let stopped = false;
  let error = '';

  let filterChain = 'highpass=f=85,equalizer=f=200:width_type=o:width=1.4:g=2.4,equalizer=f=3200:width_type=o:width=1.2:g=-1.2,equalizer=f=6200:width_type=o:width=1.5:g=-1.8,equalizer=f=11000:width_type=o:width=1.8:g=1.6,acompressor=threshold=-20dB:ratio=2.2:attack=15:release=140:makeup=1.5';
  if (audioResult.fallbackFlavor === 'en') {
    filterChain = 'highpass=f=90,asetrate=24000*1.06,aresample=48000,atempo=0.925,equalizer=f=210:width_type=o:width=1.4:g=2.5,equalizer=f=5800:width_type=o:width=1.8:g=-2,equalizer=f=10500:width_type=o:width=1.8:g=1.4,acompressor=threshold=-20dB:ratio=2.2:attack=15:release=140:makeup=1.4';
  } else if (audioResult.fallbackFlavor === 'hi') {
    filterChain = 'highpass=f=85,asetrate=24000*1.035,aresample=48000,atempo=0.945,equalizer=f=200:width_type=o:width=1.4:g=2.8,equalizer=f=5800:width_type=o:width=1.8:g=-2,acompressor=threshold=-20dB:ratio=2.2:attack=15:release=140:makeup=1.4';
  }

  const ff = spawn(
    ffmpeg,
    ['-hide_banner', '-loglevel', 'error', '-i', 'pipe:0', '-af', filterChain, '-vn', '-f', 's16le', '-ar', '48000', '-ac', '2', 'pipe:1'],
    { detached: process.platform !== 'win32', stdio: ['pipe', 'pipe', 'pipe'] }
  );

  const close = () => {
    if (stopped) return;
    stopped = true;
    try {
      if (process.platform !== 'win32') process.kill(-ff.pid, 'SIGKILL');
      else ff.kill('SIGKILL');
    } catch {}
    output.destroy();
  };

  ff.on('error', err => {
    if (!stopped) output.destroy(Error('TTS FFmpeg error: ' + (err?.code || err?.message || 'unavailable')));
  });
  ff.stderr.on('data', b => { error = (error + b).slice(-250); });
  ff.stdout.pipe(output);
  ff.on('close', code => {
    if (code && !stopped) output.destroy(Error('TTS decode failed: ' + error));
  });

  Readable.from([audioResult.buffer]).pipe(ff.stdin);
  ff.stdin.on('error', () => {});
  output.on('close', () => {
    if (!stopped) close();
  });

  return { stream: output, close };
}

module.exports = {
  FOUNDER_ID,
  VAULT_OWNER_ID,
  DEFAULT_TTS_VOICE,
  TTS_VOICES,
  normalizeVoiceKey,
  getUserTtsVoicePref,
  resolveEffectiveTtsPref,
  setUserTtsVoicePref,
  getVoiceDisplayInfo,
  detectTtsLanguage,
  resolveVoiceForText,
  splitLanguageAwareSegments,
  shapeRomanticTtsCadence,
  sanitizePrintableName,
  resolveTtsSpeakerName,
  cleanTtsBody,
  shouldSkipVcChatTts,
  buildChatMessageTtsLine,
  formatAiReplyForTts,
  synthesizeTtsAudio,
  prefetchTtsAudio,
  warmTtsEngine,
  openTtsPcmStream,
};
