require('dotenv').config();
const {
  REST,
  Routes,
  SlashCommandBuilder,
  PermissionFlagsBits,
  ChannelType,
  ApplicationIntegrationType,
  InteractionContextType,
} = require('discord.js');

const guildOnlyCommands = [
  new SlashCommandBuilder()
    .setName('play')
    .setDescription('Play a song or playlist in your voice channel')
    .addStringOption(option =>
      option.setName('search')
        .setDescription('Song name or YouTube / Spotify / SoundCloud / Apple Music / JioSaavn link/playlist')
        .setRequired(true)
        .setAutocomplete(true)
    ),
  new SlashCommandBuilder().setName('skip').setDescription('Skip the currently playing track'),
  new SlashCommandBuilder().setName('pause').setDescription('Pause the current music playback'),
  new SlashCommandBuilder().setName('resume').setDescription('Resume paused music playback'),
  new SlashCommandBuilder().setName('stop').setDescription('Stop playback and clear the queue'),
  new SlashCommandBuilder().setName('queue').setDescription('Display the list of upcoming songs in the queue'),
  new SlashCommandBuilder()
    .setName('lyrics')
    .setDescription('Display live lyrics for the playing track or any searched song')
    .addStringOption(o =>
      o.setName('song')
        .setDescription('Optional song name (defaults to currently playing track)')
        .setRequired(false)
    ),
  new SlashCommandBuilder().setName('shuffle').setDescription('Randomly shuffle all songs in the current queue'),
  new SlashCommandBuilder().setName('nowplaying').setDescription('Show details of the track currently playing'),
  new SlashCommandBuilder()
    .setName('volume')
    .setDescription('View or set Flex AI music playback volume (5–150%, default 60%)')
    .addIntegerOption(option =>
      option.setName('level')
        .setDescription('Volume percentage (recommended: 45–75, default 60)')
        .setMinValue(5)
        .setMaxValue(150)
        .setRequired(false)
    ),
  new SlashCommandBuilder()
    .setName('lock')
    .setDescription('🔒 Restrict music playback and controls to staff/VIP roles only')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
  new SlashCommandBuilder()
    .setName('unlock')
    .setDescription('🔓 Unlock music controls so all members can play songs')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
  new SlashCommandBuilder()
    .setName('join')
    .setDescription('Summon Flex AI 24/7 Music & Control Panel into a voice channel')
    .addChannelOption(option =>
      option.setName('channel')
        .setDescription('Optional voice channel (defaults to your current VC)')
        .addChannelTypes(ChannelType.GuildVoice, ChannelType.GuildStageVoice)
        .setRequired(false)
    ),
  new SlashCommandBuilder()
    .setName('leave')
    .setDescription('Disconnect Flex AI from the voice channel (Staff / Admin)')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
  new SlashCommandBuilder()
    .setName('serverstats')
    .setDescription('❄️ View live VaultOp Glacier diagnostics, members, active VCs & boosts'),
  new SlashCommandBuilder()
    .setName('leaderboard')
    .setDescription('🏆 Show top Flex AI companions ranked by chats remembered'),
  new SlashCommandBuilder()
    .setName('poll')
    .setDescription('📊 Create an interactive poll (separate options with |)')
    .addStringOption(o => o.setName('question').setDescription('Poll question').setRequired(true))
    .addStringOption(o => o.setName('options').setDescription('Options separated by | (e.g. Sword | Crystal | Mace)').setRequired(true)),
  new SlashCommandBuilder()
    .setName('purge')
    .setDescription('🧹 Delete 1–100 recent messages in this channel (Staff)')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
    .addIntegerOption(o => o.setName('amount').setDescription('Number of messages (1-100)').setMinValue(1).setMaxValue(100).setRequired(true))
    .addUserOption(o => o.setName('user').setDescription('Only delete messages from this user').setRequired(false))
    .addBooleanOption(o => o.setName('bots_only').setDescription('Only delete bot messages').setRequired(false)),
  new SlashCommandBuilder()
    .setName('mod')
    .setDescription('🛡️ Flex AI Staff Moderation & Channel Controls')
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addSubcommand(s => s.setName('timeout').setDescription('Timeout a member')
      .addUserOption(o => o.setName('user').setDescription('Member').setRequired(true))
      .addStringOption(o => o.setName('duration').setDescription('e.g. 5m, 1h, 1d').setRequired(true))
      .addStringOption(o => o.setName('reason').setDescription('Reason').setRequired(false)))
    .addSubcommand(s => s.setName('untimeout').setDescription('Remove timeout from a member')
      .addUserOption(o => o.setName('user').setDescription('Member').setRequired(true)))
    .addSubcommand(s => s.setName('warn').setDescription('Warn a member (saved to persistent mod record)')
      .addUserOption(o => o.setName('user').setDescription('Member').setRequired(true))
      .addStringOption(o => o.setName('reason').setDescription('Reason').setRequired(true)))
    .addSubcommand(s => s.setName('warnings').setDescription('View warnings for a member')
      .addUserOption(o => o.setName('user').setDescription('Member').setRequired(true)))
    .addSubcommand(s => s.setName('clearwarns').setDescription('Clear warnings for a member')
      .addUserOption(o => o.setName('user').setDescription('Member').setRequired(true)))
    .addSubcommand(s => s.setName('slowmode').setDescription('Set channel slowmode in seconds (0 = off)')
      .addIntegerOption(o => o.setName('seconds').setDescription('0 to 21600').setMinValue(0).setMaxValue(21600).setRequired(true)))
    .addSubcommand(s => s.setName('lock').setDescription('Lock current channel (@everyone cannot send messages)'))
    .addSubcommand(s => s.setName('unlock').setDescription('Unlock current channel'))
    .addSubcommand(s => s.setName('nick').setDescription('Change or reset a member nickname')
      .addUserOption(o => o.setName('user').setDescription('Member').setRequired(true))
      .addStringOption(o => o.setName('nickname').setDescription('New nickname (leave blank to reset)').setRequired(false))),
  new SlashCommandBuilder()
    .setName('tts')
    .setDescription('🎙️ Cute romantic VC TTS reader & per-user Hindi/English AI voice lock')
    .addSubcommand(s => s.setName('on').setDescription('Enable VC TTS (pauses music 1s before speaking, resumes right where it stopped)')
      .addChannelOption(o => o.setName('channel').setDescription('Optional text channel to read (defaults to current VC chat)').addChannelTypes(ChannelType.GuildText, ChannelType.GuildVoice, ChannelType.GuildStageVoice).setRequired(false)))
    .addSubcommand(s => s.setName('off').setDescription('Turn VC TTS mode OFF completely'))
    .addSubcommand(s => s.setName('say').setDescription('Make Flex AI speak custom text in VC (auto-pauses & resumes music)')
      .addStringOption(o => o.setName('text').setDescription('What should Flex AI say in VC?').setRequired(true)))
    .addSubcommand(s => s.setName('ask').setDescription('Ask Flex AI something & hear her reply in VC')
      .addStringOption(o => o.setName('question').setDescription('Your question for Flex AI').setRequired(true)))
    .addSubcommand(s => s.setName('lang').setDescription('Quick-switch TTS language: Hinglish (Default), English, or Auto')
      .addStringOption(o => o.setName('mode').setDescription('Select Hinglish (Default), English, or Auto language detection').setRequired(true).addChoices(
        { name: 'Hindi (Hinglish) • Default (Swara Cute Hinglish)', value: 'hinglish_romantic' },
        { name: 'English • Ava (Soft & Romantic)', value: 'english_romantic' },
        { name: 'Auto Detect • Dual (Hinglish + English)', value: 'auto_romantic' }
      ))
      .addStringOption(o => o.setName('scope').setDescription('Apply to just you or the entire server VC?').setRequired(false).addChoices(
        { name: 'Just Me • Personal Language (Default)', value: 'user' },
        { name: 'Server VC Default • Everyone Without Custom Pref (Staff)', value: 'server' }
      )))
    .addSubcommand(s => s.setName('voice').setDescription('Choose your preferred Hindi (Hinglish Default), English, or Auto voice')
      .addStringOption(o => o.setName('preset').setDescription('Pick your preferred language / voice preset').setRequired(true).addChoices(
        { name: 'Hindi (Hinglish) • Swara (Default • Cute & Heart-Touching)', value: 'hinglish_romantic' },
        { name: 'English • Ava (Soft, Romantic & Heart-Touching)', value: 'english_romantic' },
        { name: 'Auto Detect • Dual (Hinglish Swara + English Ava)', value: 'auto_romantic' },
        { name: 'English • Jenny (Cute Girlfriend)', value: 'jenny_cute' },
        { name: 'Hindi (Hinglish) • Neerja (Expressive Indian)', value: 'neerja_sweet' },
        { name: 'English • Emma (Warm Velvet)', value: 'emma_warm' },
        { name: 'Auto Sweetheart • Dual (Hinglish Swara + English Jenny)', value: 'auto_sweet_duo' },
        { name: 'Reset Personal Setting (Follow Server Default Hinglish)', value: 'reset_personal' }
      ))
      .addStringOption(o => o.setName('scope').setDescription('Apply to just you or the entire VC default?').setRequired(false).addChoices(
        { name: 'Just Me • My Voice & AI Language (Default)', value: 'user' },
        { name: 'Server VC Default • Everyone Without Custom Pref (Staff)', value: 'server' }
      )))
    .addSubcommand(s => s.setName('volume').setDescription('Set TTS voice volume (20–150%, default 95%)')
      .addIntegerOption(o => o.setName('level').setDescription('Speech volume % (20–150)').setMinValue(20).setMaxValue(150).setRequired(true)))
    .addSubcommand(s => s.setName('status').setDescription('Show current VC TTS status, voice & queue'))
    .addSubcommand(s => s.setName('clear').setDescription('Clear pending TTS speech queue')),
].map(cmd => cmd
  .setIntegrationTypes(ApplicationIntegrationType.GuildInstall)
  .setContexts(InteractionContextType.Guild)
);

// Universal User-App commands: work in VaultOp's Glacier AND in owner's DMs, Group DMs, & other servers via "My Apps"
const universalAppCommands = [
  new SlashCommandBuilder()
    .setName('ask')
    .setDescription('Ask Flex AI Max anything (works in server, DMs, Group DMs & User Apps)')
    .addStringOption(o => o.setName('prompt').setDescription('Your question or task').setRequired(true))
    .addAttachmentOption(o => o.setName('image').setDescription('Optional screenshot/image/file to inspect').setRequired(false)),

  new SlashCommandBuilder()
    .setName('analyze')
    .setDescription('📊 Deep-analyze any image, CSV, JSON, log, PDF, or audio file (+ auto charts!)')
    .addAttachmentOption(o => o.setName('file').setDescription('Image, CSV, JSON, log, PDF, or voice file').setRequired(false))
    .addStringOption(o => o.setName('question').setDescription('What to analyze, chart, or fix').setRequired(false))
    .addStringOption(o => o.setName('data').setDescription('Or paste CSV/JSON/log text directly').setRequired(false)),

  new SlashCommandBuilder()
    .setName('qr')
    .setDescription('📱 Generate a clean scannable QR code PNG for any link or text')
    .addStringOption(o => o.setName('text').setDescription('URL or text for the QR code').setRequired(true)),

  new SlashCommandBuilder()
    .setName('imagine')
    .setDescription('🎨 Generate custom AI artwork from any prompt')
    .addStringOption(o => o.setName('prompt').setDescription('Describe the image to generate').setRequired(true))
    .addStringOption(o =>
      o.setName('style')
        .setDescription('Optional art style')
        .addChoices(
          { name: 'Cyberpunk Neon', value: 'cyberpunk neon lighting 4k digital art' },
          { name: 'Anime Studio', value: 'anime high quality studio illustration' },
          { name: 'Minecraft Epic', value: 'minecraft epic shaders cinematic 4k render' },
          { name: 'Photorealistic', value: 'photorealistic ultra detailed 8k photography' }
        )
        .setRequired(false)
    ),

  new SlashCommandBuilder()
    .setName('pic')
    .setDescription('📸 Search HD photos, GIFs, Minecraft skins, or user/server avatars')
    .addStringOption(o => o.setName('query').setDescription('Name, character, wallpaper, MC IGN, or topic').setRequired(true))
    .addStringOption(o =>
      o.setName('type')
        .setDescription('Media type')
        .addChoices(
          { name: 'HD Photo / Wallpaper', value: 'search' },
          { name: 'Animated GIF', value: 'gif' },
          { name: 'Minecraft 3D Skin', value: 'mc_skin' },
          { name: 'AI Generated Art', value: 'generate' }
        )
        .setRequired(false)
    ),

  new SlashCommandBuilder()
    .setName('memory')
    .setDescription('🧠 View, add, or manage what Flex AI remembers')
    .addSubcommand(s => s.setName('view').setDescription('View Flex AI long-term memory card')
      .addUserOption(o => o.setName('user').setDescription('Optional user to inspect').setRequired(false)))
    .addSubcommand(s => s.setName('add').setDescription('Save a permanent note/fact in Flex AI memory')
      .addStringOption(o => o.setName('note').setDescription('e.g. My Minecraft IGN is ProtexEspada').setRequired(true)))
    .addSubcommand(s => s.setName('forget').setDescription('Remove a specific memory matching text')
      .addStringOption(o => o.setName('keyword').setDescription('Word/phrase to forget').setRequired(true)))
    .addSubcommand(s => s.setName('clear').setDescription('Clear all your stored Flex AI memory')),

  new SlashCommandBuilder()
    .setName('userinfo')
    .setDescription('👤 Show rich profile card, primary role & memory status')
    .addUserOption(o => o.setName('user').setDescription('Target member/user (defaults to you)').setRequired(false)),

  new SlashCommandBuilder()
    .setName('remind')
    .setDescription('⏰ Set a persistent reminder')
    .addStringOption(o => o.setName('time').setDescription('Duration like 10m, 2h, 1d').setRequired(true))
    .addStringOption(o => o.setName('message').setDescription('What should I remind you about?').setRequired(true)),

  new SlashCommandBuilder()
    .setName('mcserver')
    .setDescription('⛏️ Check live status, players & MOTD of any Minecraft server')
    .addStringOption(o => o.setName('address').setDescription('Server IP/domain (defaults to VaultOP Event Server as.vaultmc.in)').setRequired(false)),

  new SlashCommandBuilder()
    .setName('announce')
    .setDescription('📣 AI Announcement Studio — styles, reference image recreate, modify & custom emojis (DM & Server)')
    .addStringOption(o =>
      o.setName('target')
        .setDescription('Where should Flex AI post this announcement?')
        .addChoices(
          { name: 'Both (#announcements + #advertisement)', value: 'both' },
          { name: '#announcements (Main Announcements)', value: 'announcements' },
          { name: '#advertisement (Advertisement Channel)', value: 'advertisement' },
          { name: '#update-board (Update Board)', value: 'update_board' },
          { name: '#bulletin-board (Bulletin Board)', value: 'bulletin_board' },
          { name: '#staff-notice (Staff Notice)', value: 'staff_notice' },
          { name: 'Current Channel (Server Only)', value: 'current' }
        )
        .setRequired(true)
    )
    .addStringOption(o =>
      o.setName('style')
        .setDescription('Choose announcement layout & vibe variety')
        .addChoices(
          { name: '🔥 Event / Tournament Hype (Recommended)', value: 'auto_hype' },
          { name: '⚡ Clean Minimal Pro (Short & Sleek)', value: 'minimal_pro' },
          { name: '🎁 Giveaway / Prize Drop', value: 'giveaway_drop' },
          { name: '🚀 Server Update / Changelog', value: 'patch_update' },
          { name: '🚨 Urgent / Maintenance Notice', value: 'urgent_notice' },
          { name: '📢 Ad / Promo Hook', value: 'ad_promo' },
          { name: '✨ Recreate Fresh From Reference', value: 'recreate_ref' },
          { name: '🪄 Keep Exact Text + Upgrade Custom Emojis', value: 'format_only' }
        )
        .setRequired(false)
    )
    .addStringOption(o =>
      o.setName('message')
        .setDescription('Reference/draft text (or leave blank for multi-line popup / image reference only)')
        .setRequired(false)
    )
    .addStringOption(o =>
      o.setName('instructions')
        .setDescription('Modify/tweak instructions (e.g. "keep shorter, change prize to 500, more hype")')
        .setRequired(false)
    )
    .addAttachmentOption(o =>
      o.setName('reference_image')
        .setDescription('Reference screenshot/design image — AI reads & recreates/modifies it for you!')
        .setRequired(false)
    )
    .addAttachmentOption(o =>
      o.setName('image')
        .setDescription('Optional event banner/poster image to attach to the posted announcement')
        .setRequired(false)
    )
    .addStringOption(o =>
      o.setName('ping')
        .setDescription('Include @everyone ping?')
        .addChoices(
          { name: '||@everyone|| (Spoiler Ping — Recommended)', value: 'spoiler_everyone' },
          { name: '@everyone (Direct Ping)', value: 'everyone' },
          { name: 'No Ping', value: 'none' }
        )
        .setRequired(false)
    )
    .addBooleanOption(o =>
      o.setName('preview')
        .setDescription('Show interactive Preview with Modify/Style-Switch buttons first? (Default: true)')
        .setRequired(false)
    ),

  new SlashCommandBuilder()
    .setName('reply')
    .setDescription('💬 Draft or send a reply in Personal DMs, Group DMs, or Server on your behalf')
    .addStringOption(o =>
      o.setName('message')
        .setDescription('What they said OR what you want to reply about')
        .setRequired(true)
    )
    .addStringOption(o =>
      o.setName('tone')
        .setDescription('Vibe / tone for your reply')
        .addChoices(
          { name: '🔥 Natural Hinglish Homie (DANGER Vibe)', value: 'hinglish_homie' },
          { name: '⚡ Short & Crisp 1-Liner', value: 'short_crisp' },
          { name: '💀 Savage / Witty Comeback', value: 'savage_witty' },
          { name: '💙 Warm / Sweet / Friendly', value: 'warm_friendly' },
          { name: '🛡️ Professional / Respectful Staff', value: 'professional' },
          { name: '💬 Clean Natural English', value: 'clean_english' }
        )
        .setRequired(false)
    )
    .addStringOption(o =>
      o.setName('instruction')
        .setDescription('Exact direction (e.g. "politely decline", "say 9pm tonight", "roast playfully")')
        .setRequired(false)
    )
    .addBooleanOption(o =>
      o.setName('send_in_chat')
        .setDescription('Post reply directly into this DM/chat? (false = private draft preview for you first)')
        .setRequired(false)
    ),

  new SlashCommandBuilder()
    .setName('help')
    .setDescription('❄️ Explore Flex AI Max commands, 24/7 Music, VC TTS, AI Vision & VaultOP tools'),
].map(cmd => cmd
  .setIntegrationTypes(ApplicationIntegrationType.GuildInstall, ApplicationIntegrationType.UserInstall)
  .setContexts(InteractionContextType.Guild, InteractionContextType.BotDM, InteractionContextType.PrivateChannel)
);

module.exports = { guildOnlyCommands, universalAppCommands };

if (require.main === module) {
  const rest = new REST({ version: '10' }).setToken(process.env.DISCORD_TOKEN);
  (async () => {
    try {
      const guildId = process.env.FLEX_GUILD_ID || '1339175293578903654';
      console.log(`Registering ${guildOnlyCommands.length} Guild-Only commands for ${guildId} & ${universalAppCommands.length} User-App/DM/Group commands globally...`);
      await rest.put(
        Routes.applicationGuildCommands(process.env.CLIENT_ID, guildId),
        { body: guildOnlyCommands }
      );
      await rest.put(
        Routes.applicationCommands(process.env.CLIENT_ID),
        { body: universalAppCommands }
      );
      console.log('Successfully registered Guild + User-App (DMs & Group DMs) Flex AI Max Slash Commands!');
    } catch (error) {
      console.error('Error registering commands:', error);
      process.exitCode = 1;
    }
  })();
}
