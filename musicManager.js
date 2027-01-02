const {
  joinVoiceChannel,
  createAudioPlayer,
  createAudioResource,
  AudioPlayerStatus,
  VoiceConnectionStatus,
  entersState,
  StreamType,
  NoSubscriberBehavior,
} = require('@discordjs/voice');
const {
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  AttachmentBuilder,
} = require('discord.js');
const sources = require('./musicSources');
const ttsEngine = require('./ttsEngine');
const path = require('path');
const fs = require('fs');
const { atomicJson, readJson } = require('./botSafety');

const STATE_FILE = path.join(__dirname, 'music_state.json');
const queues = new Map();

function loadMusicState() {
  return readJson(STATE_FILE, { guilds: {} });
}

function saveGuildMusicState(guildId, patch) {
  const st = loadMusicState();
  st.guilds = st.guilds || {};
  st.guilds[guildId] = { ...(st.guilds[guildId] || {}), ...patch, updatedAt: new Date().toISOString() };
  atomicJson(STATE_FILE, st);
  return st.guilds[guildId];
}

function getGuildMusicState(guildId) {
  return loadMusicState().guilds?.[guildId] || {};
}

// Curated Popular Mega-Hits for 24/7 Smart Radio (Carbon copy of Flex Manager)
const RADIO_SEEDS = [
  'Tum Hi Aana Jubin Nautiyal Marjaavaan',
  'Pal Pal Dil Ke Paas Arijit Singh',
  'Sun Meri Shehzadi Saumya Upadhyay Rawmats',
  'Mann Mera Gajendra Verma Table No 21',
  'Kesariya Arijit Singh Brahmastra',
  'Raataan Lambiyan Jubin Nautiyal Shershaah',
  'Apna Bana Le Arijit Singh Bhediya',
  'Khairiyat Arijit Singh Chhichhore',
  'Agar Tum Saath Ho Arijit Singh Alka Yagnik',
  'Heeriye Jasleen Royal Arijit Singh',
  'Pehle Bhi Main Vishal Mishra Animal',
  'Ve Kamleya Arijit Singh Rocky Aur Rani',
  'Channa Mereya Arijit Singh Ae Dil Hai Mushkil',
  'Shayad Arijit Singh Love Aaj Kal',
  'Kaun Tujhe Palak Muchhal MS Dhoni',
  'Hasi Ban Gaye Shreya Ghoshal Ami Mishra',
  'Tera Ban Jaunga Akhil Sachdeva Kabir Singh',
  'Dil Diyan Gallan Atif Aslam Tiger Zinda Hai',
  'Jeena Jeena Atif Aslam Badlapur',
  'Main Rang Sharbaton Ka Atif Aslam',
  'Hawayein Arijit Singh Jab Harry Met Sejal',
  'Tu Jaane Na Atif Aslam Ajab Prem Ki Ghazab Kahani',
  'Phir Bhi Tumko Chaahunga Arijit Singh',
  'Zaalima Arijit Singh Raees',
  'Maan Meri Jaan King Champagne Talk',
  'Ranjha B Praak Jasleen Royal Shershaah',
  'Bekhayali Sachet Tandon Kabir Singh',
  'O Bedardeya Arijit Singh Tu Jhoothi Main Makkaar',
  'Kalank Title Track Arijit Singh',
  'Tera Fitoor Arijit Singh Genius',
  'Husn Anuv Jain',
  'Baarishein Anuv Jain',
  'Alag Aasmaan Anuv Jain',
  'Jo Tum Mere Ho Anuv Jain',
  'Tu Hai Kahan AUR',
  'Iraaday Rovalio Abdul Hannan',
  'Bikhra Abdul Hannan',
  'Faasle Aditya Rikhari',
  'Samjho Na Aditya Rikhari',
  'Kya Mujhe Pyaar Hai KK Woh Lamhe',
  'Zara Sa KK Jannat',
  'Labon Ko KK Bhool Bhulaiyaa',
  'Beete Lamhein KK The Train',
  'Pee Loon Pritam Mohit Chauhan Once Upon A Time In Mumbaai',
  'Tum Se Hi Pritam Mohit Chauhan Jab We Met',
  'Subhanallah Pritam Yeh Jawaani Hai Deewani',
  'Kabira Pritam Yeh Jawaani Hai Deewani',
  'Ilahi Pritam Yeh Jawaani Hai Deewani',
  'Galiyan Ankit Tiwari Ek Villain',
  'Sunn Raha Hai Na Tu Ankit Tiwari Aashiqui 2',
  'Tum Hi Ho Arijit Singh Aashiqui 2',
  'Chahun Main Ya Naa Arijit Singh Palak Muchhal',
  'Sun Saathiya Sachin-Jigar Priya Saraiya',
  'Namo Namo Amit Trivedi Kedarnath',
  'Qaafirana Amit Trivedi Arijit Singh Kedarnath',
  'Sweetheart Amit Trivedi Dev Negi Kedarnath',
  'Lover Diljit Dosanjh',
  'Proper Patola Diljit Dosanjh Badshah',
  'Born To Shine Diljit Dosanjh',
  'Lemonade Diljit Dosanjh',
  'Kinni Kinni Diljit Dosanjh',
  'Excuses AP Dhillon Gurinder Gill',
  'Brown Munde AP Dhillon Gurinder Gill Shinda Kahlon',
  'With You AP Dhillon',
  'Insane AP Dhillon Gurinder Gill Shinda Kahlon',
  'Starboy The Weeknd Daft Punk',
  'Blinding Lights The Weeknd',
  'Shape of You Ed Sheeran',
  'Perfect Ed Sheeran',
  'Night Changes One Direction',
  'Dandelions Ruth B',
  'Until I Found You Stephen Sanchez',
  'Golden Hour JVKE',
  'Stereo Hearts Gym Class Heroes Adam Levine',
  // --- Added Tagda Hits Pack (+76 Tracks -> 150 Total) ---
  'Tera Yaar Hoon Main Arijit Singh Sonu Ke Titu Ki Sweety',
  'Tujhe Kitna Chahne Lage Arijit Singh Kabir Singh',
  'Ghungroo Arijit Singh Shilpa Rao War',
  'Sajni Arijit Singh Laapataa Ladies',
  'Satranga Arijit Singh Animal',
  'Chaleya Arijit Singh Shilpa Rao Jawan',
  'Tere Pyaar Mein Arijit Singh Tu Jhoothi Main Makkaar',
  'Tere Hawaale Arijit Singh Shilpa Rao Laal Singh Chaddha',
  'Phir Aur Kya Chahiye Arijit Singh Sachin Jigar',
  'Hamdard Arijit Singh Ek Villain',
  'Muskurane Arijit Singh CityLights',
  'Sooraj Dooba Hain Arijit Singh Roy',
  'Ae Dil Hai Mushkil Title Track Arijit Singh',
  'Enna Sona Arijit Singh OK Jaanu',
  'Bulleya Amit Mishra Shilpa Rao Ae Dil Hai Mushkil',
  'Tera Chehra Arijit Singh Sanam Teri Kasam',
  'Sanam Teri Kasam Title Track Ankit Tiwari',
  'Channa Ve Akhil Sachdeva Mansheel Gujral',
  'Kaise Hua Vishal Mishra Kabir Singh',
  'Khoobsurat Vishal Mishra Stree 2',
  'Tera Zikr Darshan Raval',
  'Asal Mein Darshan Raval',
  'Baarish Lete Aana Darshan Raval',
  'Hawa Banke Darshan Raval',
  'Ek Tarfa Darshan Raval',
  'Kun Faya Kun A R Rahman Mohit Chauhan Rockstar',
  'Nadaan Parindey Mohit Chauhan Rockstar',
  'Tum Ho Mohit Chauhan Rockstar',
  'Tu Hi Meri Shab Hai KK Gangster',
  'Dil Ibaadat KK Tum Mile',
  'Tu Jo Mila KK Bajrangi Bhaijaan',
  'Ajab Si KK Om Shanti Om',
  'Khuda Jaane KK Shilpa Rao Bachna Ae Haseeno',
  'Tujhe Sochta Hoon KK Jannat 2',
  'Zindagi Do Pal Ki KK Kites',
  'Hale Dil Harshit Saxena Murder 2',
  'Toh Phir Aao Mustafa Zahid Awarapan',
  'Pehli Nazar Mein Atif Aslam Race',
  'Tere Sang Yaara Atif Aslam Rustom',
  'Woh Lamhe Woh Baatein Atif Aslam Zeher',
  'Tera Hone Laga Hoon Atif Aslam Alisha Chinai',
  'O Saathi Atif Aslam Baaghi 2',
  'Tere Bin Atif Aslam Bas Ek Pal',
  'Teri Mitti B Praak Kesari',
  'Filhaal B Praak',
  'Mann Bharryaa 2.0 B Praak Shershaah',
  'Lut Gaye Jubin Nautiyal',
  'Humnava Mere Jubin Nautiyal',
  'Zara Zara Bahekta Hai JalRaj',
  'Duniyaa Akhil Dhvani Bhanushali Luka Chuppi',
  'Pasoori Ali Sethi Shae Gill Coke Studio',
  'Kahani Suno 2.0 Kaifi Khalil',
  'Jhol Maanu Annural Khalid Coke Studio',
  'Maand Bayaan Hasan Raheem Rovalio',
  'Shikayat AUR',
  'Gumaan Young Stunners Talha Anjum',
  'Afsanay Young Stunners Talha Anjum',
  'Downers At Dusk Talha Anjum',
  'Akhiyaan Mitraz',
  'Kho Gaye Hum Kahan Jasleen Royal Prateek Kuhad',
  'Kasoor Prateek Kuhad',
  'Chaand Baaliyan Aditya A',
  'Ishq Faheem Abdullah',
  'Raanjhan Sachet Parampara Do Patti',
  '295 Sidhu Moose Wala',
  'So High Sidhu Moose Wala',
  'Tauba Tauba Karan Aujla Bad Newz',
  'Softly Karan Aujla Ikky',
  'Winning Speech Karan Aujla',
  'G.O.A.T Diljit Dosanjh',
  '5 Taara Diljit Dosanjh',
  'Die For You The Weeknd',
  'Save Your Tears The Weeknd',
  'Heat Waves Glass Animals',
  'Sweater Weather The Neighbourhood',
  'Another Love Tom Odell',
  'Daylight David Kushner',
  'As It Was Harry Styles',
  'Lovely Billie Eilish Khalid',
  'Summertime Sadness Lana Del Rey',
  'Closer The Chainsmokers Halsey',
  'Something Just Like This The Chainsmokers Coldplay',
  'Believer Imagine Dragons',
];

let recentRadioHistory = [];
function getRandomSeed() {
  const available = RADIO_SEEDS.filter(s => !recentRadioHistory.includes(s));
  const pool = available.length > 0 ? available : RADIO_SEEDS;
  const picked = pool[Math.floor(Math.random() * pool.length)];
  recentRadioHistory.push(picked);
  if (recentRadioHistory.length > Math.floor(RADIO_SEEDS.length * 0.75)) {
    recentRadioHistory.shift();
  }
  return picked;
}

const DEFAULT_VOLUME_PCT = 60;

function volumePctToGain(pct) {
  const raw = Number(pct);
  const clamped = Math.max(5, Math.min(150, Number.isFinite(raw) ? raw : DEFAULT_VOLUME_PCT));
  // Studio perceptual VC calibration: 30% -> ~0.028 (-31 dB chill), 60% -> ~0.133 (-17.5 dB balanced), 100% -> 0.42 (-7.5 dB max clean)
  return Math.min(1.05, Number((0.42 * Math.pow(clamped / 100, 2.25)).toFixed(4)));
}

class GuildQueue {
  constructor(guild, textChannel, voiceChannel) {
    const savedState = getGuildMusicState(guild.id);
    this.guild = guild;
    this.textChannel = textChannel;
    this.voiceChannel = voiceChannel;
    this.songs = Array.isArray(savedState.pendingQueue)
      ? savedState.pendingQueue
        .filter(t => t && t.title && t.url)
        .slice(0, 25)
        .map(t => ({ ...t, isAutoDj: false }))
      : [];
    this.previousSongs = [];
    this.currentTrack = null;
    this.loopMode = 'off';
    this.autoplay = true;
    this.volumePercent = Number.isFinite(savedState.volume)
      ? Math.max(5, Math.min(150, Math.round(savedState.volume)))
      : DEFAULT_VOLUME_PCT;
    this.playerMessage = null;
    this.isPaused = false;
    this.preparedRadio = null;
    this.preparingRadio = null;
    this.prefetchEpoch = 0;
    this.currentResource = null;
    this.trackFailed = false;
    this.skipOnce = false;
    this.pendingSkip = false;
    this.failureCount = 0;
    this.is247 = true;
    this.closed = false;
    this.isStarting = false;
    this.radioPromise = null;
    this.retryAt = 0;
    this.source = null;
    this.operation = 0;
    this.reconnecting = null;
    this.voiceNotReadySince = 0;

    // VC Chat TTS Reader (strictly OFF by default — enabled via /tts command; Hinglish default voice)
    this.ttsEnabled = false;
    this.ttsChannelId = null;
    this.ttsVoice = ttsEngine.normalizeVoiceKey(savedState.ttsVoiceExplicit ? savedState.ttsVoice : null);
    this.ttsVolumePercent = Number.isFinite(savedState.ttsVolume)
      ? Math.max(20, Math.min(150, Math.round(savedState.ttsVolume)))
      : 95;
    this.ttsQueue = [];
    this.isSpeakingTts = false;
    this.ttsPlayerPlaying = false;
    this.ttsPausedSnapshot = null;
    this.ttsResumeTimer = null;
    this.ttsGeneration = 0;

    this.trackOffsetMs = 0;
    this.lastPlaybackDuration = 0;
    this.stagnantCount = 0;
    this.bufferingCount = 0;
    this.zeroDurationTicks = 0;
    this.startingSince = 0;
    this.ttsSpeakingStartedAt = 0;
    this._selfReconnectingUntil = 0;
    this.trackStartTime = 0;
    this.isTransitioning = false;
    this.pausedAt = null;
    this.uiVersion = 0;
    this.progressInterval = null;
    this.lastManualUiAt = 0;
    this.lastProgressRenderedSec = -1;
    this._volSaveTimer = null;
    this._uiResyncTimer = null;

    this.connection = joinVoiceChannel({
      channelId: voiceChannel.id,
      guildId: guild.id,
      adapterCreator: guild.voiceAdapterCreator,
      selfDeaf: true,
    });

    this.player = createAudioPlayer({
      behaviors: {
        noSubscriber: NoSubscriberBehavior.Play,
        maxMissedFrames: 500,
      },
    });
    this.connection.subscribe(this.player);

    this.emptySince = null;
    this.networkIdle = false;
    this.lastNetworkReport = 0;
    this.idleGraceMs = Math.max(30, Math.min(900, Number(process.env.MUSIC_IDLE_GRACE_SECONDS) || 120)) * 1000;
    this._checkingHealth = false;
    this._intentionalStop = false;
    this.voiceActivity = (oldState, newState) => {
      if (newState?.guild?.id !== this.guild.id) return;
      const botId = this.guild.client?.user?.id;
      if (botId && newState?.member?.id === botId) {
        if (!newState.channelId && this.is247 && !this.closed) {
          if (this.reconnecting || Date.now() < (this._selfReconnectingUntil || 0)) {
            return;
          }
          console.log('[24/7 MUSIC] Bot removed from VC, reconnecting cleanly...');
          setTimeout(() => {
            if (this.closed || this.reconnecting) return;
            const currentBotVc = this.guild.members.me?.voice?.channelId;
            if (currentBotVc) return;
            this.reconnectVoice().catch(err => console.warn('[VOICE RECONNECT ERR]:', err?.message || err));
          }, 1200);
          return;
        }
        if (newState.channelId && newState.channelId !== this.voiceChannel?.id) {
          const movedCh = this.guild.channels.cache.get(newState.channelId);
          if (movedCh && movedCh.isVoiceBased()) {
            this.voiceChannel = movedCh;
            saveGuildMusicState(this.guild.id, { voiceChannelId: movedCh.id });
            console.log(`[24/7 MUSIC] Tracked VC move -> ${movedCh.name} (${movedCh.id})`);
            if (!this.closed && !this.isPaused && !this.isSpeakingTts && !this.networkIdle) {
              setTimeout(() => {
                if (this.closed || this.isStarting || this.isSpeakingTts || this.isPaused) return;
                this.connection?.subscribe(this.player);
                if (!this.currentTrack || this.player.state.status === AudioPlayerStatus.Idle) {
                  this.retryAt = 0;
                  this.handleTrackEnd().catch(() => {});
                }
              }, 800);
            }
          }
        }
      }
      if ([oldState?.channelId, newState?.channelId].includes(this.voiceChannel?.id)) {
        this.checkHealth().catch(error => console.warn('[MUSIC HEALTH]', error.message));
      }
    };
    this.guild.client.on?.('voiceStateUpdate', this.voiceActivity);
    this.setupListeners();
    this.attachConnectionListeners();
    this.startWatchdog();
    this.startProgressTicker();
  }

  setupListeners() {
    this.player.on(AudioPlayerStatus.Idle, async () => {
      if (this.isSpeakingTts) {
        if (this.ttsPlayerPlaying) this.finishTtsUtterance();
        return;
      }
      const wasIntentional = this._intentionalStop;
      this._intentionalStop = false;
      if (wasIntentional) return;
      if (!this.isStarting && !this.closed && !this.networkIdle) {
        await this.handleTrackEnd().catch(e => {
          if (!/aborted/i.test(e?.message || '')) console.warn('[MUSIC ADVANCE]', e.message);
        });
      }
    });

    this.player.on(AudioPlayerStatus.Playing, () => {
      this.stagnantCount = 0;
      this.bufferingCount = 0;
    });

    this.player.on('error', async (error) => {
      if (this.closed || this._intentionalStop || (error.resource && error.resource !== this.currentResource)) return;
      if (this.isSpeakingTts) {
        console.error(`[TTS AUDIO ERROR] in guild ${this.guild.id}:`, error.message);
        this.finishTtsUtterance();
        return;
      }
      if (this.networkIdle || this.isStarting) return;
      console.warn(`[AUDIO PLAYER RECOVER] in guild ${this.guild.id}:`, error.message);
      this.trackFailed = true;
      await this.handleTrackEnd().catch(e => {
        if (!/aborted/i.test(e?.message || '')) console.warn('[MUSIC ADVANCE]', e.message);
      });
    });
  }

  attachConnectionListeners() {
    if (!this.connection) return;

    this.connection.on(VoiceConnectionStatus.Disconnected, async () => {
      try {
        await Promise.race([
          entersState(this.connection, VoiceConnectionStatus.Signalling, 5000),
          entersState(this.connection, VoiceConnectionStatus.Connecting, 5000),
        ]);
      } catch {
        console.log('[24/7 MUSIC] Voice disconnected permanently, reconnecting now...');
        await this.reconnectVoice().catch(error => console.warn('[VOICE RETRY]', error.message));
      }
    });

    this.connection.on(VoiceConnectionStatus.Destroyed, async () => {
      if (this.is247 && !this.closed) {
        console.log('[24/7 MUSIC] 24/7 Mode active: Recreating voice connection...');
        await this.reconnectVoice().catch(error => console.warn('[VOICE RETRY]', error.message));
      }
    });

    this.connection.on('error', (err) => {
      console.error('[VOICE CONNECTION ERROR]:', err.message);
    });
  }

  async reconnectVoice() {
    if (this.closed) return;
    if (this.reconnecting) return this.reconnecting;
    this._selfReconnectingUntil = Date.now() + 6500;
    this.reconnecting = (async () => {
      const hadActiveTrack = Boolean(this.currentTrack && !this.isPaused && !this.isSpeakingTts && !this.networkIdle);
      const savedTrack = hadActiveTrack ? { ...this.currentTrack } : null;
      const savedElapsed = hadActiveTrack && savedTrack?.source !== 'radio' && savedTrack?.source !== 'stream'
        ? this.getCurrentTrackElapsedSec()
        : 0;

      const old = this.connection;
      if (old) {
        old.removeAllListeners();
        try { old.destroy(); } catch {}
      }
      this.connection = joinVoiceChannel({
        channelId: this.voiceChannel.id,
        guildId: this.guild.id,
        adapterCreator: this.guild.voiceAdapterCreator,
        selfDeaf: true,
      });
      this.attachConnectionListeners();
      this.connection.subscribe(this.player);
      await entersState(this.connection, VoiceConnectionStatus.Ready, 20000);
      await new Promise(r => setTimeout(r, 350));
      if (this.closed) return;

      this.failureCount = 0;
      this.retryAt = 0;
      this.voiceNotReadySince = 0;
      this.connection.subscribe(this.player);

      if (!this.isPaused && !this.isSpeakingTts && !this.networkIdle) {
        if (savedTrack && !this.isStarting) {
          this.playTrack({ ...savedTrack, seekSec: savedElapsed }).catch(err => {
            console.warn('[VOICE RESUME TRACK ERR]:', err?.message || err);
            this.handleTrackEnd().catch(() => {});
          });
        } else if ((!this.currentTrack || this.player.state.status === AudioPlayerStatus.Idle) && (this.autoplay || this.songs.length > 0)) {
          this.isStarting = false;
          this.handleTrackEnd().catch(() => {});
        }
      }
    })();
    try {
      return await this.reconnecting;
    } catch (error) {
      this.retryAt = Date.now() + Math.min(30000, 2000 * 2 ** Math.min(this.failureCount++, 4));
      throw error;
    } finally {
      this.reconnecting = null;
    }
  }

  startWatchdog() {
    if (this.watchdogInterval) clearInterval(this.watchdogInterval);
    this.watchdogInterval = setInterval(() => {
      this.checkHealth().catch(err => console.error('[WATCHDOG ERROR]:', err.message));
    }, 3000);
  }

  startProgressTicker() {
    if (this.progressInterval) clearInterval(this.progressInterval);
    this.progressInterval = setInterval(() => {
      this.refreshProgressMessage().catch(() => {});
    }, 6000);
  }

  async refreshProgressMessage() {
    if (this.closed || this.isPaused || this.isSpeakingTts || this.networkIdle || this.isStarting || this.isTransitioning) return;
    if (!this.currentTrack || !this.playerMessage || this.playerMessage.channelId !== this.textChannel.id) return;
    if (this.player.state.status !== AudioPlayerStatus.Playing) return;
    if (Date.now() - this.lastManualUiAt < 4000) return;

    const elapsedMs = (this.trackOffsetMs || 0) + (this.player.state.resource?.playbackDuration || 0);
    const curSec = Math.floor(elapsedMs / 1000);
    if (curSec < 4 || curSec === this.lastProgressRenderedSec) return;

    this.lastProgressRenderedSec = curSec;
    await this.playerMessage.edit(this.buildUpdatePayload()).catch(err => {
      if (err?.code === 10008) this.playerMessage = null;
    });
  }

  humanListeners() {
    const members = this.voiceChannel?.members;
    if (!members || typeof members.values !== 'function') return null;
    return Array.from(members.values()).filter(member => member.user && !member.user.bot).length;
  }

  reportNetworkState() {
    if (Date.now() - this.lastNetworkReport < 30000) return;
    this.lastNetworkReport = Date.now();
    try {
      const states = {};
      for (const [id, queue] of queues) {
        states[id] = {
          channel: queue.voiceChannel.id,
          humanListeners: queue.humanListeners(),
          mode: queue.networkIdle
            ? 'idle-no-listeners'
            : queue.isSpeakingTts
              ? 'tts-speaking'
              : this.ttsEnabled
                ? 'tts-auto-duck-ready'
                : queue.player.state.status,
          connection: queue.connection?.state?.status,
          autoplay: queue.autoplay,
          playedMs: queue.player.state.resource?.playbackDuration || 0,
        };
      }
      atomicJson(path.join(__dirname, 'music-network-status.json'), { updated: new Date().toISOString(), guilds: states });
    } catch {}
  }

  clearPreparedRadio() {
    ++this.prefetchEpoch;
    this.preparedRadio?.source?.close();
    this.preparedRadio = null;
    this.preparingRadio = null;
    this._warmedQueueTrack = null;
  }

  primeRadio() {
    if (this.closed || this.networkIdle || this.isPaused || !this.autoplay || this.preparedRadio || this.preparingRadio) {
      return this.preparingRadio;
    }
    const epoch = this.prefetchEpoch;
    const task = (async () => {
      let track;
      try { track = await sources.resolve(getRandomSeed()); }
      catch { track = { ...sources.RADIO }; }
      if (epoch !== this.prefetchEpoch || this.closed || this.networkIdle) return;
      await sources.warmTrackUrl(track).catch(() => null);
      if (epoch !== this.prefetchEpoch || this.closed || this.networkIdle) return;
      // Cache next track metadata + warmed direct URL (zero lingering child process/RAM)
      this.preparedRadio = { track, source: null, failed: false, created: Date.now() };
    })().catch(error => console.warn('[MUSIC PREBUFFER]', error.message)).finally(() => {
      if (this.preparingRadio === task) this.preparingRadio = null;
    });
    this.preparingRadio = task;
    return task;
  }

  primeNextMusic() {
    if (this.closed || this.networkIdle || this.isPaused) return;
    if (this.songs.length > 0) {
      const nextQueued = this.songs[0];
      if (nextQueued && this._warmedQueueTrack !== nextQueued) {
        this._warmedQueueTrack = nextQueued;
        sources.warmTrackUrl(nextQueued).catch(() => {});
      }
      return;
    }
    if (this.autoplay) this.primeRadio();
  }

  async conserveEmptyChannel() {
    // True 24/7 non-stop music mode: never shut down playback when VC is empty unless explicitly enabled via ENABLE_IDLE_MUTE=1
    if (this.is247 && process.env.ENABLE_IDLE_MUTE !== '1') {
      this.emptySince = null;
      this.networkIdle = false;
      return false;
    }
    const count = this.humanListeners();
    if (count === null) return this.networkIdle;
    if (count > 0) {
      this.emptySince = null;
      if (this.networkIdle) {
        this.networkIdle = false;
        this.retryAt = 0;
        this.lastNetworkReport = 0;
        console.log('[MUSIC NETWORK] Listener returned; audio resuming', this.guild.id);
      }
      return false;
    }
    if (this.emptySince === null) this.emptySince = Date.now();
    if (!this.networkIdle && Date.now() - this.emptySince >= this.idleGraceMs) {
      this.networkIdle = true;
      this.clearPreparedRadio();
      ++this.operation;
      ++this.ttsGeneration;
      this.isSpeakingTts = false;
      this.ttsQueue = [];
      this.ttsPlayerPlaying = false;
      this.ttsPausedSnapshot = null;
      if (this.ttsResumeTimer) {
        clearTimeout(this.ttsResumeTimer);
        this.ttsResumeTimer = null;
      }
      this.isStarting = false;
      this._intentionalStop = true;
      this.source?.close();
      this.source = null;
      if (this.currentTrack && !this.currentTrack.isAutoDj) this.songs.unshift(this.currentTrack);
      this.currentTrack = null;
      this.player.stop();
      this.lastNetworkReport = 0;
      console.log('[MUSIC NETWORK] Empty channel: voice stays connected, waiting for listeners', this.guild.id);
      await this.sendOrUpdatePlayerMessage();
    }
    return this.networkIdle;
  }

  async checkHealth() {
    if (this.closed || this._checkingHealth) return;
    this._checkingHealth = true;
    try {
      const idle = await this.conserveEmptyChannel();
      this.reportNetworkState();
      if (idle) {
        if (Date.now() >= this.retryAt && (!this.connection || [VoiceConnectionStatus.Destroyed, VoiceConnectionStatus.Disconnected].includes(this.connection.state.status))) {
          await this.reconnectVoice();
        }
        return;
      }
      if (this.isStarting && this.startingSince && Date.now() - this.startingSince > 30000) {
        console.warn('[24/7 MUSIC] Track startup hung >30s; resetting player state...');
        this.isStarting = false;
        this.startingSince = 0;
        this._intentionalStop = false;
        try { this.player.stop(true); } catch { try { this.player.stop(); } catch {} }
      }
      if (this.isSpeakingTts && this.ttsSpeakingStartedAt && Date.now() - this.ttsSpeakingStartedAt > 65000 && !this.ttsPlayerPlaying && !this.ttsQueue.length && this.player.state.status === AudioPlayerStatus.Idle) {
        console.warn('[TTS WATCHDOG] Clearing stale TTS session lock and resuming music...');
        this.isSpeakingTts = false;
        this.ttsSpeakingStartedAt = 0;
        this.ttsPausedSnapshot = null;
      }
      if (this.isStarting || this.radioPromise || this.isSpeakingTts || Date.now() < this.retryAt) return;
      if (this.isPaused) {
        if (this.autoplay && this.pausedAt && Date.now() - this.pausedAt > 3 * 60 * 1000) {
          console.log('[WATCHDOG] 24/7 safeguard: Auto-resuming after pause timeout...');
          this.resume();
        }
        return;
      }

      if (!this.connection ||
          this.connection.state.status === VoiceConnectionStatus.Destroyed ||
          this.connection.state.status === VoiceConnectionStatus.Disconnected) {
        this.voiceNotReadySince = 0;
        await this.reconnectVoice();
        return;
      }
      if (this.connection.state.status !== VoiceConnectionStatus.Ready) {
        if (!this.voiceNotReadySince) this.voiceNotReadySince = Date.now();
        if (Date.now() - this.voiceNotReadySince > 15000) {
          console.warn(`[24/7 MUSIC] Voice connection stuck in "${this.connection.state.status}" >15s; resetting voice connection...`);
          this.voiceNotReadySince = 0;
          await this.reconnectVoice();
        }
        return;
      }
      this.voiceNotReadySince = 0;
      if (!this.connection.state.subscription) {
        this.connection.subscribe(this.player);
      }

      const status = this.player.state.status;
      if (status === AudioPlayerStatus.Idle) {
        if (this.ttsEnabled && !this.autoplay && !this.songs.length && !this.currentTrack) {
          if (this.ttsQueue.length > 0 && !this.isSpeakingTts) {
            this.processNextTts().catch(e => console.warn('[TTS HEALTH]', e.message));
          }
          return;
        }
        if (!this.autoplay && !this.songs.length) return;
        if (!this.isTransitioning) {
          await this.handleTrackEnd();
        }
        return;
      }

      if (status === AudioPlayerStatus.AutoPaused) {
        try { this.player.unpause(); } catch {}
        return;
      }

      if (status === AudioPlayerStatus.Buffering) {
        this.bufferingCount = (this.bufferingCount || 0) + 1;
        if (this.bufferingCount >= 2) {
          this.bufferingCount = 0;
          this.player.stop();
        }
        return;
      }
      this.bufferingCount = 0;

      if (status === AudioPlayerStatus.Playing) {
        if (this.preparedRadio && Date.now() - this.preparedRadio.created > 15 * 60 * 1000) this.clearPreparedRadio();
        const currentDuration = this.player.state.resource?.playbackDuration || 0;
        if (currentDuration >= 3500) {
          this.primeNextMusic();
        }
        if (currentDuration >= 3000) {
          this.failureCount = 0;
          this.retryAt = 0;
          this.zeroDurationTicks = 0;
        }
        if (currentDuration === 0) {
          this.zeroDurationTicks = (this.zeroDurationTicks || 0) + 1;
          if (this.zeroDurationTicks >= 2) {
            console.warn('[24/7 MUSIC] Zero audio frames delivered for 6s; advancing to fresh track...');
            this.zeroDurationTicks = 0;
            this.trackFailed = true;
            this.player.stop(true);
            return;
          }
        } else {
          this.zeroDurationTicks = 0;
        }
        if (currentDuration > 0 && currentDuration === this.lastPlaybackDuration) {
          this.stagnantCount = (this.stagnantCount || 0) + 1;
          if (this.stagnantCount >= 2) {
            this.stagnantCount = 0;
            this.lastPlaybackDuration = 0;
            this.player.stop();
            return;
          }
        } else {
          this.lastPlaybackDuration = currentDuration;
          this.stagnantCount = 0;
        }

        const maxTrackMs = this.currentTrack?.source === 'radio' ? 45 * 1000 : 12 * 60 * 1000;
        if (this.trackStartTime && Date.now() - this.trackStartTime > maxTrackMs) {
          if (this.currentTrack?.source === 'radio') this.failureCount = 0;
          this.trackStartTime = Date.now();
          this.player.stop();
        }
      }
    } finally {
      this._checkingHealth = false;
    }
  }

  async handleTrackEnd() {
    if (this.isTransitioning || this.networkIdle || this.closed) return;
    this.isTransitioning = true;
    try {
      if (this.currentTrack) {
        if (this.currentTrack.source === 'radio') {
          this.failureCount = 0;
          this.retryAt = 0;
          this.clearPreparedRadio();
        }
        const playedTooShort = this.trackStartTime && (Date.now() - this.trackStartTime < 4000);
        if (!this.skipOnce && (this.trackFailed || playedTooShort)) {
          this.failureCount = Math.min(10, (this.failureCount || 0) + 1);
          const delayMs = this.currentTrack.isAutoDj
            ? Math.min(2500, 400 * Math.min(this.failureCount, 5))
            : Math.min(6000, 1000 * 2 ** Math.min(this.failureCount - 1, 3));
          this.retryAt = Date.now() + delayMs;
          await new Promise(r => setTimeout(r, Math.min(delayMs, 800)));
          if (this.closed || this.networkIdle) return;
        }
        if (this.loopMode === 'song' && !this.skipOnce && !this.trackFailed) {
          return await this.playTrack(this.currentTrack);
        }
        if (!this.trackFailed && this.currentTrack.source !== 'radio') this.previousSongs.push(this.currentTrack);
        if (this.previousSongs.length > 30) this.previousSongs.shift();
      }

      this.skipOnce = false;
      if (this.songs.length > 0) {
        const nextTrack = this.songs.shift();
        this.savePendingQueue();
        await this.playTrack(nextTrack);
      } else if (this.loopMode === 'queue' && this.previousSongs.length > 0) {
        this.songs = [...this.previousSongs];
        this.previousSongs = [];
        const nextTrack = this.songs.shift();
        this.savePendingQueue();
        await this.playTrack(nextTrack);
      } else if (this.autoplay) {
        await this.playNextRadioTrack();
      } else {
        this.currentTrack = null;
        await this.sendOrUpdatePlayerMessage();
      }
    } catch (e) {
      if (this.isStarting || !/aborted/i.test(e?.message || '')) {
        console.error('[HANDLE TRACK END ERROR]:', e.message);
      } else {
        console.warn('[HANDLE TRACK END RECOVER]:', e.message);
      }
      setTimeout(() => {
        if (this.player.state.status === AudioPlayerStatus.Idle && !this.closed && !this.isStarting && !this.isPaused && this.autoplay) {
          this.retryAt = 0;
          this.playNextRadioTrack().catch(() => {});
        }
      }, 1500);
    } finally {
      this.isTransitioning = false;
    }
  }

  async playNextRadioTrack() {
    if (this.closed || this.networkIdle || this.isPaused || !this.autoplay || Date.now() < this.retryAt) return;
    if (this.radioPromise) return this.radioPromise;
    const radioOperation = this.operation;
    this.radioPromise = (async () => {
      if (this.preparingRadio) await this.preparingRadio;
      const prepared = this.preparedRadio;
      this.preparedRadio = null;
      let track = prepared?.track;
      if (!track) {
        if ((this.failureCount || 0) >= 8) {
          console.warn('[24/7 MUSIC FALLBACK] Temporary SomaFM bridge after consecutive extractor failures...');
          this.failureCount = 0;
          track = { ...sources.RADIO };
        } else {
          for (let attempt = 0; attempt < 3; attempt++) {
            try {
              track = await sources.resolve(getRandomSeed());
              if (track) break;
            } catch (err) {
              console.warn(`[RADIO RESOLVE ATTEMPT ${attempt + 1}]:`, err?.message || err);
            }
          }
          if (!track) track = { ...sources.RADIO };
        }
      }
      if (this.closed || this.networkIdle || this.isPaused || !this.autoplay || this.operation !== radioOperation) {
        prepared?.source?.close();
        return;
      }
      track.isAutoDj = true;
      track.requester = (this.guild.client.user.username || 'Flex AI') + ' Auto DJ';
      await this.playTrack(track, prepared && !prepared.failed ? prepared.source : null);
    })();
    try {
      return await this.radioPromise;
    } catch (error) {
      this.retryAt = Date.now() + Math.min(30000, 2000 * 2 ** Math.min(this.failureCount++, 4));
      throw error;
    } finally {
      this.radioPromise = null;
    }
  }

  async playTrack(track, preparedSource = null) {
    if (this.closed) throw Error('Music session was closed. Join voice again.');
    if ((this.humanListeners() || 0) > 0) {
      this.networkIdle = false;
      this.emptySince = null;
    }
    const operation = ++this.operation;
    if (this.ttsResumeTimer) {
      clearTimeout(this.ttsResumeTimer);
      this.ttsResumeTimer = null;
    }
    if (this.isSpeakingTts || this.ttsQueue.length || this.ttsPausedSnapshot) {
      ++this.ttsGeneration;
      this.isSpeakingTts = false;
      this.ttsPlayerPlaying = false;
      this.ttsPausedSnapshot = null;
      this.ttsQueue = [];
    }
    this.isStarting = true;
    this.startingSince = Date.now();
    this.zeroDurationTicks = 0;
    this.trackFailed = false;
    this._intentionalStop = false;
    this.trackOffsetMs = Math.max(0, Math.floor(Number(track?.seekSec) || 0)) * 1000;
    this.currentResource = null;
    if (this.source) {
      this._intentionalStop = true;
      this.source.close();
      this.source = null;
    }
    this.isPaused = false;
    this.lastPlaybackDuration = 0;
    this.stagnantCount = 0;
    this.bufferingCount = 0;

    let stage = 'voice-ready';
    try {
      if (!this.connection || this.connection.state.status !== VoiceConnectionStatus.Ready) {
        if (!this.connection || [VoiceConnectionStatus.Destroyed, VoiceConnectionStatus.Disconnected].includes(this.connection.state.status)) {
          await this.reconnectVoice();
        } else {
          try {
            await entersState(this.connection, VoiceConnectionStatus.Ready, 18000);
          } catch {
            console.warn(`[24/7 MUSIC] Voice stuck in "${this.connection?.state?.status || 'none'}"; recreating voice connection...`);
            await this.reconnectVoice();
          }
        }
        if (this.connection?.state?.status !== VoiceConnectionStatus.Ready) {
          await entersState(this.connection, VoiceConnectionStatus.Ready, 18000);
        }
      }
      if (this.closed || operation !== this.operation) return;
      this.voiceNotReadySince = 0;
      stage = 'stream-open';
      this.connection.subscribe(this.player);
      const source = preparedSource || sources.open(track);
      this.source = source;
      source.stream.on('error', error => {
        if (!this.closed && !this._intentionalStop && operation === this.operation) {
          console.warn('[MUSIC SOURCE RECOVER]', error.message);
          this.trackFailed = true;
          this.player.stop();
        }
      });
      this._intentionalStop = false;
      const resource = createAudioResource(source.stream, { inputType: StreamType.Raw, inlineVolume: true });
      this.currentResource = resource;
      resource.volume?.setVolume(volumePctToGain(this.volumePercent));
      this.currentTrack = track;
      this.trackStartTime = Date.now();
      stage = 'player-playing';
      this.player.play(resource);
      await entersState(this.player, AudioPlayerStatus.Playing, 35000);
      if (operation !== this.operation || this.closed) return;
      this.retryAt = 0;
      if (this.pendingSkip) {
        this.pendingSkip = false;
        this.isStarting = false;
        this.skip();
        return;
      }
      console.log('[MUSIC_PLAYING]', this.guild.id, this.voiceChannel.name, track.source || 'youtube', track.title);
      this.lastProgressRenderedSec = 0;
      this.lastManualUiAt = Date.now();
      this.sendOrUpdatePlayerMessage().catch(() => {});
      return track;
    } catch (error) {
      if (operation === this.operation) {
        if (this.preparedRadio?.track && this.currentTrack && this.preparedRadio.track.url === this.currentTrack.url) {
          this.clearPreparedRadio();
        }
        this._intentionalStop = true;
        this.source?.close();
        this.source = null;
        this.currentTrack = null;
        this.currentResource = null;
        try { this.player.stop(true); } catch { try { this.player.stop(); } catch {} }
        this._intentionalStop = false;
        this.retryAt = Date.now() + Math.min(4000, 600 * Math.min(++this.failureCount, 5));
      }
      throw new Error(`${stage}: ${error?.message || error}`);
    } finally {
      if (operation === this.operation) {
        this.isStarting = false;
        this.startingSince = 0;
      }
    }
  }

  getCustomEmoji(name, fallback) {
    const appEmoji = this.guild.client.application?.emojis?.cache?.find(em => em.name === name);
    if (appEmoji) return appEmoji.animated ? `<a:${appEmoji.name}:${appEmoji.id}>` : `<:${appEmoji.name}:${appEmoji.id}>`;
    const gEmoji = this.guild.emojis.cache.find(em => em.name === name);
    if (gEmoji) return gEmoji.animated ? `<a:${gEmoji.name}:${gEmoji.id}>` : `<:${gEmoji.name}:${gEmoji.id}>`;
    return fallback;
  }

  buildPlayerComponents() {
    const ePlay = this.getCustomEmoji('flex_play', '▶️');
    const ePause = this.getCustomEmoji('flex_pause', '⏸️');
    const eSkip = this.getCustomEmoji('flex_skip', '⏭️');
    const ePrev = this.getCustomEmoji('flex_prev', '⏮️');
    const eShuffle = this.getCustomEmoji('flex_shuffle', '🔀');
    const eStop = this.getCustomEmoji('flex_stop', '⏹️');
    const eQueue = this.getCustomEmoji('flex_queue', '📑');
    const eLoop = this.getCustomEmoji('flex_loop', '🔁');
    const eRadio = this.getCustomEmoji('flex_radio', '📻');
    const eReconnect = this.getCustomEmoji('flex_reconnect', '🔄');

    const row1 = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('music_shuffle').setEmoji(eShuffle).setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('music_prev').setEmoji(ePrev).setStyle(ButtonStyle.Secondary).setDisabled(this.previousSongs.length === 0),
      new ButtonBuilder().setCustomId('music_play_pause').setEmoji(this.isPaused ? ePlay : ePause).setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId('music_skip').setEmoji(eSkip).setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('music_stop').setEmoji(eStop).setStyle(ButtonStyle.Danger)
    );

    const volPct = Math.max(5, Math.min(150, Math.round(this.volumePercent ?? DEFAULT_VOLUME_PCT)));
    const row2 = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('music_vol_down').setLabel('-10%').setStyle(ButtonStyle.Danger).setDisabled(volPct <= 5),
      new ButtonBuilder().setCustomId('music_vol_reset').setLabel(`${volPct}%`).setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('music_vol_up').setLabel('+10%').setStyle(ButtonStyle.Success).setDisabled(volPct >= 150),
      new ButtonBuilder().setCustomId('music_loop_btn').setEmoji(eLoop).setStyle(this.loopMode !== 'off' ? ButtonStyle.Success : ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('music_queue').setEmoji(eQueue).setStyle(this.songs.length > 0 ? ButtonStyle.Primary : ButtonStyle.Secondary)
    );

    const artistName = (this.currentTrack?.artist || 'Artist').slice(0, 20);
    const selectMenu = new StringSelectMenuBuilder()
      .setCustomId('music_player_options')
      .setPlaceholder('Quick Presets & Audio Tools...')
      .addOptions(
        new StringSelectMenuOptionBuilder().setLabel('Smart Shuffle').setValue('opt_shuffle').setEmoji(eShuffle).setDescription('Shuffle upcoming queue smartly'),
        new StringSelectMenuOptionBuilder().setLabel(`Start radio: ${artistName}`).setValue('opt_start_radio').setEmoji(eRadio).setDescription(`Queue non-stop tracks by ${artistName}`),
        new StringSelectMenuOptionBuilder().setLabel(this.loopMode === 'song' ? 'Loop Song (Active)' : 'Loop Song').setValue('opt_loop_song').setEmoji(eLoop).setDescription('Repeat the current song'),
        new StringSelectMenuOptionBuilder().setLabel(this.loopMode === 'queue' ? 'Loop Queue (Active)' : 'Loop Queue').setValue('opt_loop_queue').setEmoji(eLoop).setDescription('Repeat the entire queue'),
        new StringSelectMenuOptionBuilder().setLabel(this.autoplay ? 'Auto DJ: ON' : 'Auto DJ: OFF').setValue('opt_autoplay').setEmoji('♾️').setDescription('Toggle continuous 24/7 radio playback'),
        new StringSelectMenuOptionBuilder().setLabel('Volume: 30% (Soft Chill)').setValue('opt_vol_30').setEmoji('🔉').setDescription('Quiet background chill level'),
        new StringSelectMenuOptionBuilder().setLabel('Volume: 60% (Balanced • Default)').setValue('opt_vol_60').setEmoji('🔊').setDescription('Recommended crisp studio balance'),
        new StringSelectMenuOptionBuilder().setLabel('Volume: 90% (Party Boost)').setValue('opt_vol_90').setEmoji('📣').setDescription('High-energy party boost level'),
        new StringSelectMenuOptionBuilder().setLabel(this.ttsEnabled ? 'VC TTS Mode: ON (Click to Turn OFF)' : 'VC TTS Mode: OFF (Click to Enable)').setValue('opt_tts_toggle').setEmoji('🎙️').setDescription('Auto-pause music 1s before chat TTS & resume seamlessly after'),
        new StringSelectMenuOptionBuilder().setLabel('Reconnect Voice').setValue('opt_reconnect').setEmoji(eReconnect).setDescription('Refresh 24/7 voice connection')
      );

    const row3 = new ActionRowBuilder().addComponents(selectMenu);
    return [row1, row2, row3];
  }

  resolveBannerAsset() {
    for (const file of ['flex_ai_music_banner.gif', 'flex_ai_music_banner.jpg']) {
      const fullPath = path.join(__dirname, file);
      if (fs.existsSync(fullPath)) return { name: file, fullPath };
    }
    return null;
  }

  formatProgressLine(elapsedMs, durationStr) {
    const rawSec = Math.max(0, Math.floor((elapsedMs || 0) / 1000));
    const rawDur = String(durationStr || 'LIVE').trim();
    if (!/^\d{1,2}:\d{2}(?::\d{2})?$/.test(rawDur)) {
      const liveLabel = `${Math.floor(rawSec / 60)}:${String(rawSec % 60).padStart(2, '0')}`;
      return `\`${liveLabel}\`  🔴 \`LIVE • 24/7 STREAM\``;
    }
    const parts = rawDur.split(':').map(Number);
    const totalSec = parts.length === 3 ? (parts[0] * 3600 + parts[1] * 60 + parts[2]) : (parts[0] * 60 + parts[1]);
    const eSec = totalSec > 0 ? Math.min(totalSec, rawSec) : rawSec;
    const eLabel = `${Math.floor(eSec / 60)}:${String(eSec % 60).padStart(2, '0')}`;
    const barWidth = 12;
    const pos = totalSec > 0 ? Math.min(barWidth - 1, Math.max(0, Math.round((eSec / totalSec) * (barWidth - 1)))) : 0;
    const bar = '━'.repeat(pos) + '🔵' + '─'.repeat(Math.max(0, barWidth - 1 - pos));
    return `\`${eLabel}\`  ${bar}  \`${rawDur}\``;
  }

  cleanTrackTitle(raw, maxLen = 46) {
    let text = String(raw || 'Studio Audio')
      .replace(/\s*[\(\[]\s*(?:official\s*(?:music\s*)?(?:video|audio|lyric(?:al)?(?:\s*video)?|visualizer|mv)|full\s*(?:video\s*)?song|video\s*song|audio\s*song|lyrical(?:\s*video)?|hd|4k|8d\s*audio)\s*[\)\]]/gi, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (text.length > maxLen && text.includes('|')) {
      const segments = text.split(/\s*\|\s*/).map(s => s.trim()).filter(Boolean);
      if (segments.length) {
        let joined = segments[0];
        for (let i = 1; i < segments.length; i++) {
          const candidate = `${joined} • ${segments[i]}`;
          if (candidate.length <= maxLen) joined = candidate;
          else break;
        }
        text = joined;
      }
    }
    if (text.length <= maxLen) return text;
    const trimmed = text.slice(0, maxLen - 2).replace(/\s+\S*$/, '').trim();
    return `${trimmed || text.slice(0, maxLen - 3).trim()}...`;
  }

  buildPlayerEmbed() {
    const brand = this.guild.client.user.username || 'Flex AI';
    const ttsInfo = ttsEngine.getVoiceDisplayInfo(this.ttsVoice);
    const ttsVoiceInfo = ttsInfo.primary;
    if (this.isSpeakingTts || (this.ttsEnabled && !this.currentTrack && !this.songs.length && !this.autoplay)) {
      const banner = this.resolveBannerAsset();
      const ttsMonitorId = this.ttsChannelId || this.voiceChannel.id;
      const resumeTitle = this.ttsPausedSnapshot?.track?.title
        ? `Paused \`${this.cleanTrackTitle(this.ttsPausedSnapshot.track.title, 28)}\` at \`${Math.floor((this.ttsPausedSnapshot.elapsedSec || 0) / 60)}:${String((this.ttsPausedSnapshot.elapsedSec || 0) % 60).padStart(2, '0')}\``
        : 'Ready (auto-resumes music after speech)';
      const emb = new EmbedBuilder()
        .setColor(process.env.MUSIC_COLOR || '#00E5FF')
        .setAuthor({
          name: `🎙️ VC TTS Speaking • ${ttsVoiceInfo.label}`,
          iconURL: this.guild.iconURL({ dynamic: true }) || this.guild.client.user.displayAvatarURL(),
        })
        .setTitle(this.isSpeakingTts ? '🗣️ Speaking VC Chat Live...' : '🎧 Waiting for VC Chat Messages')
        .setDescription(
          `Music har message se **1s pehle** rukegi aur speech khatam hone ke **1s baad** wahi timestamp se resume hogi!\n` +
          `**Voices:** ${ttsInfo.summaryLine}\n` +
          `**Resume Point:** ${resumeTitle}`
        )
        .addFields(
          { name: '🎙️ TTS Status', value: this.isSpeakingTts ? '🟢 `Speaking`' : '✨ `Listening`', inline: true },
          { name: '🎚️ Speech Vol & Queue', value: `\`${this.ttsVolumePercent}%\` • \`${this.ttsQueue.length} queued\``, inline: true },
          { name: '🎧 Voice & Chat', value: `<#${this.voiceChannel.id}> • **Chat:** <#${ttsMonitorId}> • \`/tts off\` to disable`, inline: false }
        )
        .setImage(banner ? `attachment://${banner.name}` : null)
        .setFooter({ text: `Use /tts voice to pick Hinglish or English • ${brand} VC TTS` })
        .setTimestamp();
      return emb;
    }

    const track = this.currentTrack || {
      title: `${brand} • 24/7 Studio Audio`,
      url: 'https://youtube.com',
      artist: `${brand} Auto DJ`,
      duration: 'LIVE',
      requester: `${brand} Radio`,
      source: 'radio',
    };

    const banner = this.resolveBannerAsset();
    const plat = sources.detectPlatformLabel(track.source || track.url);
    const cleanTitle = this.cleanTrackTitle(track.title, 46);
    const cleanArtist = String(track.artist || plat).replace(/\s+/g, ' ').trim().slice(0, 36);
    const elapsedMs = (this.trackOffsetMs || 0) + (this.player.state.resource?.playbackDuration || 0);
    const statusBadge = this.networkIdle
      ? '💤 `Idle`'
      : this.isPaused
        ? '⏸️ `Paused`'
        : this.player.state.status === AudioPlayerStatus.Playing
          ? '🟢 `Playing`'
          : '⏳ `Buffering`';
    const shortLoop = this.loopMode === 'song' ? 'Song' : this.loopMode === 'queue' ? 'Queue' : 'Off';
    const upNextText = this.songs.length > 0
      ? `\`${this.cleanTrackTitle(this.songs[0].title, 20)}\`${this.songs.length > 1 ? ` (+${this.songs.length - 1})` : ''}`
      : '`Smart Radio`';
    const ttsLine = this.ttsEnabled ? `\n🎙️ \`VC TTS Auto-Duck: ON\` (<#${this.ttsChannelId || this.voiceChannel.id}>)` : '';

    const emb = new EmbedBuilder()
      .setColor(process.env.MUSIC_COLOR || '#00E5FF')
      .setAuthor({
        name: `🎧 Now Playing • ${plat}`,
        iconURL: this.guild.iconURL({ dynamic: true }) || this.guild.client.user.displayAvatarURL(),
      })
      .setTitle(`🎶 ${cleanTitle}`)
      .setURL(track.url || null)
      .setDescription(
        `**${cleanArtist}**\n` +
        `${this.formatProgressLine(elapsedMs, track.duration)}`
      )
      .addFields(
        { name: '⚡ Playback', value: statusBadge, inline: true },
        { name: '🎚️ Vol & Loop', value: `\`${this.volumePercent}%\` • \`${shortLoop}\``, inline: true },
        { name: '🎧 Voice & Queue', value: `<#${this.voiceChannel.id}>\n**Next:** ${upNextText} • \`DJ: ${this.autoplay ? 'ON' : 'OFF'}\`${ttsLine}`, inline: false }
      )
      .setImage(banner ? `attachment://${banner.name}` : null)
      .setFooter({ text: `Requested by ${track.requester || brand} • ${brand} 24/7 Studio` })
      .setTimestamp();

    if (track.thumbnail && /^https?:\/\//i.test(track.thumbnail)) {
      emb.setThumbnail(track.thumbnail);
    }
    return emb;
  }

  buildUpdatePayload() {
    return {
      embeds: [this.buildPlayerEmbed()],
      components: this.buildPlayerComponents(),
    };
  }

  schedulePlayerResync(delayMs = 180) {
    if (this.closed) return;
    if (this._uiResyncTimer) clearTimeout(this._uiResyncTimer);
    this._uiResyncTimer = setTimeout(() => {
      this._uiResyncTimer = null;
      this.sendOrUpdatePlayerMessage().catch(() => {});
    }, delayMs);
  }

  buildQueueEmbed() {
    const cur = this.currentTrack;
    const elapsedSec = this.getCurrentTrackElapsedSec();
    const elLabel = `${Math.floor(elapsedSec / 60)}:${String(elapsedSec % 60).padStart(2, '0')}`;
    const parseSec = d => {
      const m = String(d || '').trim().match(/^(?:(\d+):)?(\d{1,2}):(\d{2})$/);
      if (!m) return 0;
      return (Number(m[1] || 0) * 3600) + (Number(m[2]) * 60) + Number(m[3]);
    };
    const totalQueueSec = this.songs.reduce((acc, s) => acc + parseSec(s.duration), 0);
    const totalLabel = totalQueueSec > 0
      ? (totalQueueSec >= 3600
        ? `${Math.floor(totalQueueSec / 3600)}h ${Math.floor((totalQueueSec % 3600) / 60)}m`
        : `${Math.floor(totalQueueSec / 60)}m ${totalQueueSec % 60}s`)
      : 'Auto DJ ∞';

    const qList = this.songs.slice(0, 10).map((s, idx) =>
      `**${idx + 1}.** [${this.cleanTrackTitle(s.title, 48)}](${s.url}) \`[${s.duration || 'LIVE'}]\` *(by ${s.requester || 'Member'})*`
    ).join('\n') || '*Queue is empty (24/7 Smart Radio Active)*';

    const moreCount = this.songs.length > 10 ? `\n*...and **+${this.songs.length - 10}** more queued track(s)*` : '';
    const ttsTag = this.ttsEnabled ? ' • 🎙️ VC TTS ON' : '';
    const loopLabel = this.loopMode === 'song' ? 'Song' : this.loopMode === 'queue' ? 'Queue' : 'Off';

    return new EmbedBuilder()
      .setColor(process.env.MUSIC_COLOR || '#00E5FF')
      .setTitle('📑 Flex AI 24/7 Studio Queue')
      .setDescription(
        `**Now Playing:** ${cur ? `[${this.cleanTrackTitle(cur.title, 52)}](${cur.url}) \`[${elLabel} / ${cur.duration || 'LIVE'}]\` *(by ${cur.requester || 'Auto DJ'})*` : '`Starting 24/7 Studio Radio...`'}\n\n` +
        `**Up Next:**\n${qList}${moreCount}`
      )
      .setFooter({ text: `Queued: ${this.songs.length} • Est. Time: ${totalLabel} • Vol: ${this.volumePercent}% • Loop: ${loopLabel}${ttsTag}` });
  }

  savePendingQueue() {
    try {
      const compact = (this.songs || [])
        .filter(t => t && !t.isAutoDj && t.title && t.url)
        .slice(0, 25)
        .map(t => ({
          title: t.title,
          url: t.url,
          artist: t.artist || '',
          duration: t.duration || 'LIVE',
          thumbnail: t.thumbnail || null,
          source: t.source || 'youtube',
          requester: t.requester || 'Member',
        }));
      saveGuildMusicState(this.guild.id, { pendingQueue: compact });
    } catch {}
  }

  flushPendingVolumeSave() {
    if (this._volSaveTimer) {
      clearTimeout(this._volSaveTimer);
      this._volSaveTimer = null;
      saveGuildMusicState(this.guild.id, { volume: this.volumePercent });
    }
  }

  async sendOrUpdatePlayerMessage() {
    const embed = this.buildPlayerEmbed();
    const components = this.buildPlayerComponents();
    const banner = this.resolveBannerAsset();
    const files = banner ? [new AttachmentBuilder(banner.fullPath, { name: banner.name })] : [];

    try {
      if (this.playerMessage && this.playerMessage.channelId === this.textChannel.id) {
        const hasExistingAttachment = (this.playerMessage.attachments?.size || 0) > 0;
        await this.playerMessage.edit(
          hasExistingAttachment
            ? { embeds: [embed], components }
            : { embeds: [embed], files, components }
        );
        return;
      }
    } catch {}

    // Delete old stale control message from saved state if switching or restarting
    const prevState = getGuildMusicState(this.guild.id);
    if (prevState.playerMessageId && prevState.playerChannelId) {
      try {
        const oldCh = this.guild.channels.cache.get(prevState.playerChannelId) || await this.guild.channels.fetch(prevState.playerChannelId).catch(() => null);
        if (oldCh && typeof oldCh.messages?.fetch === 'function') {
          const oldMsg = await oldCh.messages.fetch(prevState.playerMessageId).catch(() => null);
          if (oldMsg) await oldMsg.delete().catch(() => {});
        }
      } catch {}
    }

    try {
      this.playerMessage = await this.textChannel.send({ embeds: [embed], files, components });
      saveGuildMusicState(this.guild.id, {
        voiceChannelId: this.voiceChannel.id,
        playerChannelId: this.textChannel.id,
        playerMessageId: this.playerMessage.id,
      });
    } catch (e) {
      console.error('Failed to send player message:', e.message);
    }
  }

  setVolume(percent, { skipRender = false } = {}) {
    const raw = Number(percent);
    const next = Math.max(5, Math.min(150, Math.round(Number.isFinite(raw) ? raw : DEFAULT_VOLUME_PCT)));
    this.volumePercent = next;
    // Apply gain synchronously to active PCM stream before disk/REST work for zero-lag response
    this.currentResource?.volume?.setVolume(volumePctToGain(next));
    if (this._volSaveTimer) clearTimeout(this._volSaveTimer);
    this._volSaveTimer = setTimeout(() => {
      this._volSaveTimer = null;
      saveGuildMusicState(this.guild.id, { volume: this.volumePercent });
    }, 200);
    if (!skipRender) this.sendOrUpdatePlayerMessage();
    return next;
  }

  adjustVolume(delta, opts = {}) {
    return this.setVolume((this.volumePercent ?? DEFAULT_VOLUME_PCT) + delta, opts);
  }

  pause({ skipRender = false } = {}) {
    this.isPaused = true;
    this.pausedAt = Date.now();
    this.player.pause();
    if (!skipRender) this.sendOrUpdatePlayerMessage();
    return true;
  }

  resume({ skipRender = false } = {}) {
    this.isPaused = false;
    this.pausedAt = null;
    this.player.unpause();
    if (this.player.state.status === AudioPlayerStatus.Idle) {
      this.playNextRadioTrack();
    }
    if (!skipRender) this.sendOrUpdatePlayerMessage();
    return true;
  }

  skip() {
    this.skipOnce = true;
    this.isPaused = false;
    if (this.isStarting) {
      this.pendingSkip = true;
      return;
    }
    if (this.player.state.status === AudioPlayerStatus.Idle) {
      this.handleTrackEnd().catch(e => console.warn('[MUSIC SKIP]', e.message));
      return;
    }
    this.player.stop();
  }

  previous() {
    if (this.previousSongs.length === 0) return false;
    const prev = this.previousSongs.pop();
    if (this.currentTrack) this.songs.unshift(this.currentTrack);
    this.playTrack(prev);
    return true;
  }

  shuffle({ skipRender = false } = {}) {
    for (let i = this.songs.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [this.songs[i], this.songs[j]] = [this.songs[j], this.songs[i]];
    }
    this.savePendingQueue();
    if (!skipRender) this.sendOrUpdatePlayerMessage();
  }

  async switchChannel(newVoiceChannel, newTextChannel = newVoiceChannel) {
    saveGuildMusicState(this.guild.id, { voiceChannelId: newVoiceChannel.id });
    if (this.voiceChannel && this.voiceChannel.id === newVoiceChannel.id && this.textChannel?.id === newTextChannel.id) {
      await this.sendOrUpdatePlayerMessage();
      return;
    }

    this.voiceChannel = newVoiceChannel;
    this.textChannel = newTextChannel;
    this.emptySince = Date.now();
    this.networkIdle = false;

    if (this.playerMessage) {
      await this.playerMessage.delete().catch(() => {});
      this.playerMessage = null;
    }

    await this.reconnectVoice();
    if (!this.currentTrack && !this.isStarting && this.autoplay) {
      await this.playNextRadioTrack().catch(() => {});
    } else {
      await this.sendOrUpdatePlayerMessage();
    }
  }

  leave() {
    this.guild.client.removeListener?.('voiceStateUpdate', this.voiceActivity);
    this.closed = true;
    this.clearPreparedRadio();
    this.is247 = false;
    ++this.operation;
    ++this.ttsGeneration;
    if (this.ttsResumeTimer) {
      clearTimeout(this.ttsResumeTimer);
      this.ttsResumeTimer = null;
    }
    this.ttsEnabled = false;
    this.ttsQueue = [];
    this.isSpeakingTts = false;
    this.ttsPlayerPlaying = false;
    this.ttsPausedSnapshot = null;
    this.source?.close();
    this.source = null;
    this.connection?.removeAllListeners();
    if (this.watchdogInterval) clearInterval(this.watchdogInterval);
    if (this.progressInterval) clearInterval(this.progressInterval);
    if (this._uiResyncTimer) clearTimeout(this._uiResyncTimer);
    this.flushPendingVolumeSave();
    this.songs = [];
    this.previousSongs = [];
    this.currentTrack = null;
    this.savePendingQueue();
    this.player.stop();
    try { this.connection.destroy(); } catch {}
    if (this.playerMessage) {
      this.playerMessage.delete().catch(() => {});
      this.playerMessage = null;
    }
    queues.delete(this.guild.id);
  }

  isMusicPlaying() {
    if (this.closed || this.isSpeakingTts || this.isPaused) return false;
    if (!this.currentTrack) return false;
    return [AudioPlayerStatus.Playing, AudioPlayerStatus.Buffering].includes(this.player.state.status);
  }

  setTtsVoice(voiceKey, { explicit = true } = {}) {
    const picked = ttsEngine.normalizeVoiceKey(voiceKey);
    this.ttsVoice = picked;
    saveGuildMusicState(this.guild.id, { ttsVoice: picked, ttsVoiceExplicit: Boolean(explicit) });
    if (this.ttsEnabled && !this.currentTrack && !this.songs.length) {
      this.schedulePlayerResync(100);
    }
    return ttsEngine.TTS_VOICES[picked];
  }

  setTtsVolume(percent) {
    const raw = Number(percent);
    const next = Math.max(20, Math.min(150, Math.round(Number.isFinite(raw) ? raw : 95)));
    this.ttsVolumePercent = next;
    if (this.isSpeakingTts) {
      this.currentResource?.volume?.setVolume(volumePctToGain(next));
    }
    saveGuildMusicState(this.guild.id, { ttsVolume: next });
    if (this.ttsEnabled && !this.currentTrack && !this.songs.length) {
      this.schedulePlayerResync(100);
    }
    return next;
  }

  getCurrentTrackElapsedSec() {
    return Math.max(0, Math.floor(((this.trackOffsetMs || 0) + (this.player.state.resource?.playbackDuration || 0)) / 1000));
  }

  enableTts({ channelId = null, voiceKey = null, skipRender = false } = {}) {
    this.ttsEnabled = true;
    this.ttsChannelId = channelId || this.ttsChannelId || this.voiceChannel.id;
    if (voiceKey) {
      this.ttsVoice = ttsEngine.normalizeVoiceKey(voiceKey);
      saveGuildMusicState(this.guild.id, { ttsVoice: this.ttsVoice, ttsVoiceExplicit: true });
    }
    this.networkIdle = false;
    this.emptySince = null;
    // Keep 24/7 music playing until a message actually arrives (dynamic 1s pre-pause -> speak -> 1s resume)
    if (!this.isSpeakingTts && !this.isPaused && !this.currentTrack && !this.isStarting && !this.radioPromise) {
      if (this.songs.length > 0) {
        this.playTrack(this.songs.shift()).catch(e => console.warn('[TTS START QUEUE]', e.message));
      } else if (this.autoplay) {
        this.playNextRadioTrack().catch(e => console.warn('[TTS START MUSIC]', e.message));
      }
    }
    if (!skipRender) this.sendOrUpdatePlayerMessage();
    return {
      voice: ttsEngine.TTS_VOICES[this.ttsVoice] || ttsEngine.TTS_VOICES[ttsEngine.DEFAULT_TTS_VOICE],
      channelId: this.ttsChannelId,
    };
  }

  disableTts({ resumeMusic = true, skipRender = false } = {}) {
    this.ttsEnabled = false;
    this.ttsChannelId = null;
    const hadDuck = Boolean(this.isSpeakingTts || this.ttsPausedSnapshot);
    const snap = this.ttsPausedSnapshot;
    this.clearTtsQueue({ keepSnapshot: false });
    if (resumeMusic && hadDuck && snap?.shouldResumeMusic && !this.isPaused && !this.networkIdle) {
      this.ttsPausedSnapshot = snap;
      this.isSpeakingTts = true;
      this.resumeMusicAfterTts();
      return { resumedMusic: true };
    }
    if (!skipRender) this.sendOrUpdatePlayerMessage();
    return { resumedMusic: false };
  }

  clearTtsQueue({ keepSnapshot = true } = {}) {
    ++this.ttsGeneration;
    if (this.ttsResumeTimer) {
      clearTimeout(this.ttsResumeTimer);
      this.ttsResumeTimer = null;
    }
    const dropped = this.ttsQueue.length;
    this.ttsQueue = [];
    if (this.isSpeakingTts || this.ttsPlayerPlaying) {
      this.ttsPlayerPlaying = false;
      this.source?.close();
      this.source = null;
      this.currentResource = null;
      try { this.player.stop(true); } catch { try { this.player.stop(); } catch {} }
    }
    if (keepSnapshot && this.ttsPausedSnapshot?.shouldResumeMusic) {
      this.ttsResumeTimer = setTimeout(() => this.resumeMusicAfterTts(), 300);
    } else {
      this.isSpeakingTts = false;
      this.ttsPausedSnapshot = null;
    }
    return dropped;
  }

  enqueueTtsSpeech(spokenText, { label = '', force = false, lang = null, voiceKey = null } = {}) {
    if (this.closed) return { ok: false, reason: 'closed' };
    if (!this.ttsEnabled && !force) return { ok: false, reason: 'disabled' };
    const clean = String(spokenText || '').replace(/\s+/g, ' ').trim();
    if (!clean) return { ok: false, reason: 'empty' };

    this.networkIdle = false;
    this.emptySince = null;

    if (this.ttsResumeTimer) {
      clearTimeout(this.ttsResumeTimer);
      this.ttsResumeTimer = null;
    }

    const effectiveVoice = ttsEngine.normalizeVoiceKey(voiceKey || this.ttsVoice);
    const segments = ttsEngine.splitLanguageAwareSegments(clean, effectiveVoice, lang);
    for (const seg of segments) {
      if (this.ttsQueue.length >= 80) this.ttsQueue.shift();
      this.ttsQueue.push({
        spokenText: seg.text,
        lang: seg.lang || null,
        voiceKey: effectiveVoice,
        label: label || seg.text.slice(0, 60),
      });
    }

    this.prefetchUpcomingTts(2);
    if (!this.isSpeakingTts) {
      this.beginTtsSessionAndSpeak().catch(e => console.warn('[TTS PROCESS]', e.message));
    }
    return { ok: true, position: this.ttsQueue.length, segmentsCount: segments.length };
  }

  prefetchUpcomingTts(limit = 2) {
    if (this.closed || !this.ttsQueue.length) return;
    const count = Math.min(limit, this.ttsQueue.length);
    for (let i = 0; i < count; i++) {
      const seg = this.ttsQueue[i];
      if (seg?.spokenText) {
        ttsEngine.prefetchTtsAudio(seg.spokenText, seg.voiceKey || this.ttsVoice, seg.lang || null);
      }
    }
  }

  async beginTtsSessionAndSpeak() {
    if (this.closed || this.isSpeakingTts || !this.ttsQueue.length) return;
    this.isSpeakingTts = true;
    this.ttsSpeakingStartedAt = Date.now();
    const gen = this.ttsGeneration;

    const wasActivelyPlaying = !this.isPaused && (
      this.isMusicPlaying() ||
      this.isStarting ||
      Boolean(this.currentTrack && this.player.state.status !== AudioPlayerStatus.Idle)
    );
    const hadPendingMusic = !this.isPaused && !this.networkIdle && (
      wasActivelyPlaying ||
      Boolean(this.radioPromise) ||
      this.songs.length > 0 ||
      this.autoplay
    );

    if (!this.ttsPausedSnapshot) {
      if (this.currentTrack && wasActivelyPlaying) {
        this.ttsPausedSnapshot = {
          track: { ...this.currentTrack },
          elapsedSec: this.getCurrentTrackElapsedSec(),
          shouldResumeMusic: true,
        };
      } else {
        this.ttsPausedSnapshot = {
          track: null,
          elapsedSec: 0,
          shouldResumeMusic: Boolean(hadPendingMusic),
        };
      }
    }

    let prePauseStartedAt = 0;
    if (wasActivelyPlaying || this.isStarting || this.radioPromise || this.currentTrack) {
      prePauseStartedAt = Date.now();
      ++this.operation;
      this.isStarting = false;
      this.ttsPlayerPlaying = false;
      this.preparedRadio?.source?.close();
      this.source?.close();
      this.source = null;
      this.currentResource = null;
      try { this.player.stop(true); } catch { try { this.player.stop(); } catch {} }
      this.sendOrUpdatePlayerMessage();
    }

    await this.processNextTts({ gen, prePauseStartedAt });
  }

  finishTtsUtterance() {
    this.ttsPlayerPlaying = false;
    this.source?.close();
    this.source = null;
    this.currentResource = null;
    if (this.closed) return;

    if (this.ttsQueue.length > 0) {
      this.prefetchUpcomingTts(2);
      const gen = this.ttsGeneration;
      setTimeout(() => {
        if (!this.closed && this.isSpeakingTts && !this.ttsPlayerPlaying && gen === this.ttsGeneration && this.ttsQueue.length > 0) {
          this.processNextTts({ gen }).catch(e => console.warn('[TTS NEXT]', e.message));
        }
      }, 15);
      return;
    }

    if (this.ttsResumeTimer) clearTimeout(this.ttsResumeTimer);
    if (this.ttsPausedSnapshot?.shouldResumeMusic) {
      // Pre-warm resume stream during the 1s post-TTS silence so music restarts immediately at 1000ms
      const warmTarget = this.ttsPausedSnapshot.track || this.songs[0] || null;
      if (warmTarget) {
        sources.warmTrackUrl(warmTarget).catch(() => {});
      } else if (this.autoplay) {
        this.primeRadio();
      }
      this.ttsResumeTimer = setTimeout(() => {
        this.ttsResumeTimer = null;
        this.resumeMusicAfterTts();
      }, 1000);
    } else {
      this.isSpeakingTts = false;
      this.ttsPausedSnapshot = null;
      this.sendOrUpdatePlayerMessage();
    }
  }

  resumeMusicAfterTts() {
    if (this.closed || this.ttsQueue.length > 0 || this.ttsPlayerPlaying) return;
    const snap = this.ttsPausedSnapshot;
    this.ttsPausedSnapshot = null;
    this.isSpeakingTts = false;
    this.ttsSpeakingStartedAt = 0;
    if (!snap?.shouldResumeMusic || this.isPaused || this.networkIdle) {
      this.sendOrUpdatePlayerMessage();
      return;
    }
    if (snap.track) {
      const resumeTrack = { ...snap.track, seekSec: Math.max(0, Math.floor(snap.elapsedSec || 0)) };
      console.log('[TTS RESUME MUSIC]', this.guild.id, `seek=${resumeTrack.seekSec}s`, resumeTrack.title);
      this.playTrack(resumeTrack).catch(err => {
        console.warn('[TTS RESUME TRACK FALLBACK]:', err?.message || err);
        if (!this.closed && this.autoplay && !this.isSpeakingTts) {
          this.playNextRadioTrack().catch(() => {});
        }
      });
    } else if (this.songs.length > 0) {
      this.playTrack(this.songs.shift()).catch(() => {});
    } else if (this.autoplay) {
      this.playNextRadioTrack().catch(e => console.warn('[TTS RESUME RADIO]', e.message));
    } else {
      this.sendOrUpdatePlayerMessage();
    }
  }

  async processNextTts({ gen = this.ttsGeneration, prePauseStartedAt = 0 } = {}) {
    if (this.closed || gen !== this.ttsGeneration || this.ttsPlayerPlaying) return;
    const item = this.ttsQueue.shift();
    if (!item?.spokenText) {
      if (this.ttsQueue.length > 0) return this.processNextTts({ gen, prePauseStartedAt });
      return this.finishTtsUtterance();
    }
    this.prefetchUpcomingTts(2);

    let src = null;
    try {
      const synthPromise = ttsEngine.synthesizeTtsAudio(item.spokenText, item.voiceKey || this.ttsVoice, item.lang || null);
      const voiceReadyPromise = (async () => {
        if (!this.connection || this.connection.state.status !== VoiceConnectionStatus.Ready) {
          if (!this.connection || [VoiceConnectionStatus.Destroyed, VoiceConnectionStatus.Disconnected].includes(this.connection.state.status)) {
            await this.reconnectVoice();
          } else {
            try {
              await entersState(this.connection, VoiceConnectionStatus.Ready, 15000);
            } catch {
              await this.reconnectVoice();
            }
          }
          if (this.connection?.state?.status !== VoiceConnectionStatus.Ready) {
            await entersState(this.connection, VoiceConnectionStatus.Ready, 15000);
          }
        }
      })();

      const [audioRes] = await Promise.all([synthPromise, voiceReadyPromise]);
      if (this.closed || gen !== this.ttsGeneration) return;

      // Guarantee the full 1-second silence gap after pausing music before speaking
      if (prePauseStartedAt > 0) {
        const waitLeft = 1000 - (Date.now() - prePauseStartedAt);
        if (waitLeft > 0) {
          await new Promise(r => setTimeout(r, waitLeft));
        }
        if (this.closed || gen !== this.ttsGeneration) return;
      }

      src = ttsEngine.openTtsPcmStream(audioRes);
      this.source = src;
      src.stream.on('error', err => {
        if (!this.closed && this.isSpeakingTts && this.ttsPlayerPlaying && gen === this.ttsGeneration) {
          console.error('[TTS STREAM ERROR]:', err.message);
          this.player.stop();
        }
      });

      const resource = createAudioResource(src.stream, { inputType: StreamType.Raw, inlineVolume: true });
      this.currentResource = resource;
      resource.volume?.setVolume(volumePctToGain(this.ttsVolumePercent));
      this.ttsPlayerPlaying = true;
      this.connection.subscribe(this.player);
      this.player.play(resource);
      await entersState(this.player, AudioPlayerStatus.Playing, 12000);
      console.log('[TTS_SPEAKING]', this.guild.id, audioRes.engine, audioRes.voice.key, item.spokenText.slice(0, 90));
    } catch (err) {
      console.error('[TTS ERROR]:', err?.message || err);
      this.ttsPlayerPlaying = false;
      src?.close();
      this.source = null;
      this.currentResource = null;
      if (!this.closed && gen === this.ttsGeneration) {
        this.finishTtsUtterance();
      }
    }
  }

  destroy() {
    this.songs = [];
    this.previousSongs = [];
    this.currentTrack = null;
    this.trackOffsetMs = 0;
    this.savePendingQueue();
    this.isPaused = false;
    this.pausedAt = null;
    this.skipOnce = true;
    this.retryAt = 0;
    if (this.ttsResumeTimer) {
      clearTimeout(this.ttsResumeTimer);
      this.ttsResumeTimer = null;
    }
    this.ttsPausedSnapshot = null;
    if (this.ttsEnabled) {
      this.autoplay = false;
      ++this.operation;
      this.isStarting = false;
      if (!this.isSpeakingTts) {
        this.source?.close();
        this.source = null;
        this.currentResource = null;
        this.player.stop();
      }
      this.sendOrUpdatePlayerMessage();
      return;
    }
    this.player.stop();
    this.handleTrackEnd().catch(e => console.warn('[MUSIC RESET]', e.message));
  }
}

function getQueue(guildId) {
  return queues.get(guildId);
}

function createQueue(guild, textChannel, voiceChannel) {
  let queue = queues.get(guild.id);
  if (!queue) {
    queue = new GuildQueue(guild, textChannel, voiceChannel);
    queues.set(guild.id, queue);
    saveGuildMusicState(guild.id, { voiceChannelId: voiceChannel.id });
  }
  return queue;
}

async function enqueueQueryTracks(guild, voiceChannel, user, query) {
  const resolved = await sources.resolveMany(query);
  const requester = user?.username || user?.tag || 'Member';
  const tracks = (resolved.tracks || []).map(t => ({ ...t, requester }));
  if (!tracks.length) throw Error('Koi playable song nahi mila.');

  const queue = createQueue(guild, voiceChannel, voiceChannel);
  const playEmoji = queue.getCustomEmoji('flex_play', '▶️');
  const starEmoji = queue.getCustomEmoji('flex_star', '✨');
  const queueEmoji = queue.getCustomEmoji('flex_queue', '📑');
  const skippedNote = resolved.skippedBlockedCount ? `\n-# 🚫 ${resolved.skippedBlockedCount} abusive/blocked track(s) skipped.` : '';

  const replaceIdleOrRadio = !queue.currentTrack || queue.currentTrack.isAutoDj;
  if (replaceIdleOrRadio) {
    const first = tracks[0];
    const rest = tracks.slice(1);
    if (rest.length) {
      queue.songs.push(...rest);
      sources.warmTrackUrl(rest[0]).catch(() => {});
    }
    queue.savePendingQueue();
    await queue.playTrack(first);
    if (resolved.playlistTitle || tracks.length > 1) {
      return {
        success: true,
        count: tracks.length,
        playlistTitle: resolved.playlistTitle,
        platform: resolved.platform,
        message: `${queueEmoji} **${resolved.platform}${resolved.playlistTitle ? ` • ${resolved.playlistTitle}` : ''}** se **${tracks.length} tracks** queue kiye!
${starEmoji} Now playing **${first.title}** in <#${voiceChannel.id}>!${skippedNote}`,
      };
    }
    return {
      success: true,
      count: 1,
      platform: resolved.platform,
      message: `${starEmoji} Now playing **${first.title}** (\`${resolved.platform}\`) in <#${voiceChannel.id}>!`,
    };
  }

  queue.songs.push(...tracks);
  queue.savePendingQueue();
  if (queue.songs[0]) {
    sources.warmTrackUrl(queue.songs[0]).catch(() => {});
  }
  await queue.sendOrUpdatePlayerMessage();
  if (resolved.playlistTitle || tracks.length > 1) {
    return {
      success: true,
      count: tracks.length,
      playlistTitle: resolved.playlistTitle,
      platform: resolved.platform,
      message: `${queueEmoji} Added **${tracks.length} tracks** from **${resolved.platform}${resolved.playlistTitle ? ` • ${resolved.playlistTitle}` : ''}** to queue in <#${voiceChannel.id}>! (Total queued: **${queue.songs.length}**)${skippedNote}`,
    };
  }
  return {
    success: true,
    count: 1,
    platform: resolved.platform,
    message: `${playEmoji} Added to queue: **${tracks[0].title}** (\`${resolved.platform}\` • Position: **#${queue.songs.length}**)`,
  };
}

module.exports = {
  GuildQueue,
  getQueue,
  createQueue,
  enqueueQueryTracks,
  queues,
  getRandomSeed,
  getGuildMusicState,
  saveGuildMusicState,
  DEFAULT_VOLUME_PCT,
  volumePctToGain,
};
