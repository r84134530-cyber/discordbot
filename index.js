const fs = require('fs');
const path = require('path');
const {
  Client,
  GatewayIntentBits,
  Partials,
  PermissionFlagsBits,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  SlashCommandBuilder,
  REST,
  Routes
} = require('discord.js');
const {
  joinVoiceChannel,
  createAudioPlayer,
  createAudioResource,
  AudioPlayerStatus,
  VoiceConnectionStatus,
  entersState
} = require('@discordjs/voice');
const ytdl = require('@distube/ytdl-core');
const ffmpegPath = require('ffmpeg-static');
const ytSearch = require('yt-search');

process.env.FFMPEG_PATH = ffmpegPath;

const CONFIG_PATH = path.join(__dirname, 'config.json');

function loadConfig() {
  try {
    const raw = fs.readFileSync(CONFIG_PATH, 'utf8');
    return JSON.parse(raw);
  } catch (err) {
    console.error(err);
    return {
      ticketCounter: 0,
      pingRoleId: '1576718197191872683',
      staffRoleId: '1576718197191872683',
      ticketCategoryId: '',
      antiRaid: { enabled: true, joinLimit: 6, windowSeconds: 10 },
      panel: {
        title: '🎫 Centru Suport & Tickete',
        description: 'Apasă pe butonul de mai jos pentru a deschide un ticket.',
        buttonLabel: 'Deschide Ticket',
        color: '#5865F2'
      },
      game: {
        enabled: false,
        statusUrl: '',
        universeId: '',
        apiKey: '',
        fallbackPlayers: 0,
        serverName: 'Server Principal'
      },
      renewReminder: {
        userId: '1500904203025912019',
        channelId: '',
        intervalHours: 48
      }
    };
  }
}

function saveConfig(cfg) {
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2), 'utf8');
}

let config = loadConfig();
fs.watchFile(CONFIG_PATH, { interval: 2000 }, () => {
  config = loadConfig();
});

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildVoiceStates
  ],
  partials: [Partials.Channel]
});

const recentJoins = new Map();
const claimedTickets = new Map();
const musicQueues = new Map();

function getGuildMusic(guildId) {
  if (!musicQueues.has(guildId)) {
    musicQueues.set(guildId, {
      songs: [],
      player: createAudioPlayer(),
      connection: null
    });
  }
  return musicQueues.get(guildId);
}

async function resolveSpotifyOrQuery(input) {
  const spotifyTrackMatch = input.match(/open\.spotify\.com\/(?:intl-[a-z]{2}\/)?track\/([a-zA-Z0-9]+)/);
  if (spotifyTrackMatch) {
    const oembedUrl = `https://open.spotify.com/oembed?url=${encodeURIComponent(input)}`;
    const res = await fetch(oembedUrl);
    if (!res.ok) throw new Error('Nu am putut citi piesa de pe Spotify.');
    const data = await res.json();
    const cleanTitle = data.title ? data.title.replace(/\s+-\s+song and lyrics by.*$/i, '').trim() : input;
    return cleanTitle;
  }
  return input;
}

async function findSong(query) {
  const resolved = await resolveSpotifyOrQuery(query);
  if (ytdl.validateURL(resolved)) {
    const info = await ytdl.getBasicInfo(resolved);
    return {
      title: info.videoDetails.title,
      url: info.videoDetails.video_url
    };
  }
  const searchResult = await ytSearch(resolved);
  const video = searchResult?.videos?.[0];
  if (!video) return null;
  return {
    title: video.title,
    url: video.url
  };
}

async function playNextSong(guildId, textChannel) {
  const queue = getGuildMusic(guildId);

  if (!queue.songs.length) {
    queue.player.stop();
    if (queue.connection) {
      queue.connection.destroy();
      queue.connection = null;
    }
    return;
  }

  const next = queue.songs[0];

  try {
    const stream = ytdl(next.url, {
      filter: 'audioonly',
      quality: 'highestaudio',
      highWaterMark: 1 << 25
    });
    const resource = createAudioResource(stream);

    queue.player.play(resource);
    if (textChannel) {
      textChannel.send(`🎶 Acum cântă: **${next.title}**`).catch(() => {});
    }
  } catch (err) {
    console.error(err);
    queue.songs.shift();
    if (textChannel) {
      textChannel.send(`⚠️ Nu am putut reda **${next.title}**, trec mai departe...`).catch(() => {});
    }
    playNextSong(guildId, textChannel);
  }
}

const commands = [
  new SlashCommandBuilder()
    .setName('ban')
    .setDescription('Banează un membru')
    .addUserOption(opt => opt.setName('utilizator').setDescription('Utilizatorul').setRequired(true))
    .addStringOption(opt => opt.setName('motiv').setDescription('Motivul').setRequired(false))
    .setDefaultMemberPermissions(PermissionFlagsBits.BanMembers),

  new SlashCommandBuilder()
    .setName('kick')
    .setDescription('Dă kick unui membru')
    .addUserOption(opt => opt.setName('utilizator').setDescription('Utilizatorul').setRequired(true))
    .addStringOption(opt => opt.setName('motiv').setDescription('Motivul').setRequired(false))
    .setDefaultMemberPermissions(PermissionFlagsBits.KickMembers),

  new SlashCommandBuilder()
    .setName('timeout')
    .setDescription('Pune timeout unui membru (în minute)')
    .addUserOption(opt => opt.setName('utilizator').setDescription('Utilizatorul').setRequired(true))
    .addIntegerOption(opt => opt.setName('minute').setDescription('Durata în minute').setRequired(true))
    .addStringOption(opt => opt.setName('motiv').setDescription('Motivul').setRequired(false))
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers),

  new SlashCommandBuilder()
    .setName('clear')
    .setDescription('Șterge un număr de mesaje')
    .addIntegerOption(opt => opt.setName('numar').setDescription('Între 1 și 100').setRequired(true))
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages),

  new SlashCommandBuilder()
    .setName('ticket')
    .setDescription('Postează panel-ul de tickete')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels),

  new SlashCommandBuilder()
    .setName('players')
    .setDescription('Arată câți jucători sunt online pe joc'),

  new SlashCommandBuilder()
    .setName('play')
    .setDescription('Redă o piesă, nume sau link Spotify')
    .addStringOption(opt => opt.setName('piesa').setDescription('Nume, link sau link Spotify').setRequired(true)),

  new SlashCommandBuilder()
    .setName('skip')
    .setDescription('Sare la următoarea piesă'),

  new SlashCommandBuilder()
    .setName('stop')
    .setDescription('Oprește muzica și iese din voice'),

  new SlashCommandBuilder()
    .setName('queue')
    .setDescription('Arată coada de piese')
].map(cmd => cmd.toJSON());

async function registerCommands() {
  try {
    const rest = new REST({ version: '10' }).setToken(process.env.DISCORD_TOKEN);
    await rest.put(Routes.applicationCommands(client.user.id), { body: commands });
    console.log('Comenzile (inclusiv muzica) au fost înregistrate cu succes.');
  } catch (err) {
    console.error('Eroare la înregistrarea comenzilor:', err);
  }
}

async function getGamePlayerCount() {
  config = loadConfig();
  const g = config.game || {};

  if (!g.enabled) {
    return { online: false, players: g.fallbackPlayers || 0, serverName: g.serverName || 'Joc' };
  }

  if (g.statusUrl) {
    const res = await fetch(g.statusUrl);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    return {
      online: data.online ?? true,
      players: data.players ?? data.playerCount ?? 0,
      maxPlayers: data.maxPlayers ?? null,
      serverName: data.serverName || g.serverName || 'Server Joc'
    };
  }

  if (g.universeId && g.apiKey) {
    const url = `https://apis.roblox.com/universes/v1/${g.universeId}/realtime/servers?limit=100`;
    const res = await fetch(url, {
      headers: { 'x-api-key': g.apiKey }
    });
    if (!res.ok) throw new Error(`Roblox API ${res.status}`);
    const data = await res.json();
    const totalPlayers = Array.isArray(data.data)
      ? data.data.reduce((acc, srv) => acc + (srv.playing || 0), 0)
      : 0;
    return {
      online: true,
      players: totalPlayers,
      serverName: g.serverName || 'Roblox Server'
    };
  }

  return { online: true, players: g.fallbackPlayers || 0, serverName: g.serverName || 'Server Joc' };
}

client.on('guildMemberAdd', async member => {
  config = loadConfig();
  if (!config.antiRaid?.enabled) return;

  const now = Date.now();
  const windowMs = (config.antiRaid.windowSeconds || 10) * 1000;
  const limit = config.antiRaid.joinLimit || 6;

  const list = recentJoins.get(member.guild.id) || [];
  const filtered = list.filter(ts => now - ts <= windowMs);
  filtered.push(now);
  recentJoins.set(member.guild.id, filtered);

  if (filtered.length >= limit) {
    try {
      await member.kick('Anti-Raid activat: intrări suspecte în masă.');
    } catch (e) {
      console.error(e);
    }
  }
});

client.on('interactionCreate', async interaction => {
  config = loadConfig();

  if (interaction.isChatInputCommand()) {
    const { commandName } = interaction;

    if (commandName === 'ban') {
      const target = interaction.options.getUser('utilizator');
      const reason = interaction.options.getString('motiv') || 'Fără motiv specificat';
      const member = await interaction.guild.members.fetch(target.id).catch(() => null);
      if (!member) return interaction.reply({ content: 'Utilizatorul nu a fost găsit.', ephemeral: true });
      await member.ban({ reason });
      return interaction.reply({ content: `🔨 **${target.tag}** a fost banat. Motiv: *${reason}*` });
    }

    if (commandName === 'kick') {
      const target = interaction.options.getUser('utilizator');
      const reason = interaction.options.getString('motiv') || 'Fără motiv specificat';
      const member = await interaction.guild.members.fetch(target.id).catch(() => null);
      if (!member) return interaction.reply({ content: 'Utilizatorul nu a fost găsit.', ephemeral: true });
      await member.kick(reason);
      return interaction.reply({ content: `👢 **${target.tag}** a primit kick. Motiv: *${reason}*` });
    }

    if (commandName === 'timeout') {
      const target = interaction.options.getUser('utilizator');
      const minutes = interaction.options.getInteger('minute');
      const reason = interaction.options.getString('motiv') || 'Fără motiv specificat';
      const member = await interaction.guild.members.fetch(target.id).catch(() => null);
      if (!member) return interaction.reply({ content: 'Utilizatorul nu a fost găsit.', ephemeral: true });
      await member.timeout(minutes * 60 * 1000, reason);
      return interaction.reply({ content: `⏳ **${target.tag}** a primit timeout **${minutes} min**. Motiv: *${reason}*` });
    }

    if (commandName === 'clear') {
      const amount = interaction.options.getInteger('numar');
      if (amount < 1 || amount > 100) {
        return interaction.reply({ content: 'Alege un număr între 1 și 100.', ephemeral: true });
      }
      const deleted = await interaction.channel.bulkDelete(amount, true);
      return interaction.reply({ content: `🧹 Am șters **${deleted.size}** mesaje.`, ephemeral: true });
    }

    if (commandName === 'ticket') {
      const embed = new EmbedBuilder()
        .setTitle(config.panel?.title || '🎫 Centru Suport & Tickete')
        .setDescription(config.panel?.description || 'Apasă pe buton pentru a deschide un ticket.')
        .setColor(config.panel?.color || '#5865F2');

      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('open_ticket')
          .setLabel(config.panel?.buttonLabel || 'Deschide Ticket')
          .setStyle(ButtonStyle.Primary)
      );

      await interaction.channel.send({ embeds: [embed], components: [row] });
      return interaction.reply({ content: 'Panel-ul de tickete a fost trimis.', ephemeral: true });
    }

    if (commandName === 'players') {
      await interaction.deferReply();
      try {
        const info = await getGamePlayerCount();
        const embed = new EmbedBuilder()
          .setTitle(`🎮 Status Joc — ${info.serverName}`)
          .setColor(info.online ? '#2ECC71' : '#E74C3C')
          .addFields(
            { name: 'Status', value: info.online ? '🟢 Online' : '🔴 Offline', inline: true },
            {
              name: 'Jucători online',
              value: info.maxPlayers ? `**${info.players}** / ${info.maxPlayers}` : `**${info.players}**`,
              inline: true
            }
          );
        return interaction.editReply({ embeds: [embed] });
      } catch (err) {
        return interaction.editReply({ content: `❌ Nu am putut citi datele jocului: ${err.message}` });
      }
    }

    if (commandName === 'play') {
      const voiceChannel = interaction.member?.voice?.channel;
      if (!voiceChannel) {
        return interaction.reply({ content: 'Trebuie să fii într-un canal vocal!', ephemeral: true });
      }

      await interaction.deferReply();
      const rawInput = interaction.options.getString('piesa');
      const queue = getGuildMusic(interaction.guild.id);

      try {
        const song = await findSong(rawInput);
        if (!song) {
          return interaction.editReply('❌ Nu am găsit nicio piesă.');
        }

        queue.songs.push(song);

        if (!queue.connection) {
          const connection = joinVoiceChannel({
            channelId: voiceChannel.id,
            guildId: interaction.guild.id,
            adapterCreator: interaction.guild.voiceAdapterCreator
          });
          queue.connection = connection;
          connection.subscribe(queue.player);

          connection.on(VoiceConnectionStatus.Disconnected, async () => {
            try {
              await Promise.race([
                entersState(connection, VoiceConnectionStatus.Signalling, 5000),
                entersState(connection, VoiceConnectionStatus.Connecting, 5000)
              ]);
            } catch {
              queue.songs = [];
              queue.player.stop();
              connection.destroy();
              queue.connection = null;
            }
          });

          if (!queue.player.listenerCount(AudioPlayerStatus.Idle)) {
            queue.player.on(AudioPlayerStatus.Idle, () => {
              queue.songs.shift();
              playNextSong(interaction.guild.id, interaction.channel);
            });
            queue.player.on('error', err => {
              console.error(err);
              queue.songs.shift();
              playNextSong(interaction.guild.id, interaction.channel);
            });
          }

          await interaction.editReply(`➕ Adăugat în coadă: **${song.title}**`);
          playNextSong(interaction.guild.id, interaction.channel);
        } else {
          return interaction.editReply(`➕ Adăugat în coadă (#${queue.songs.length}): **${song.title}**`);
        }
      } catch (err) {
        console.error(err);
        return interaction.editReply(`❌ Eroare la muzică: ${err.message}`);
      }
    }

    if (commandName === 'skip') {
      const queue = getGuildMusic(interaction.guild.id);
      if (!queue.songs.length) {
        return interaction.reply({ content: 'Nu este nicio piesă în coadă.', ephemeral: true });
      }
      queue.player.stop();
      return interaction.reply('⏭️ Am trecut la următoarea piesă.');
    }

    if (commandName === 'stop') {
      const queue = getGuildMusic(interaction.guild.id);
      queue.songs = [];
      queue.player.stop();
      if (queue.connection) {
        queue.connection.destroy();
        queue.connection = null;
      }
      return interaction.reply('⏹️ Muzica a fost oprită.');
    }

    if (commandName === 'queue') {
      const queue = getGuildMusic(interaction.guild.id);
      if (!queue.songs.length) {
        return interaction.reply({ content: 'Coada este goală.', ephemeral: true });
      }
      const list = queue.songs
        .slice(0, 10)
        .map((s, i) => `${i === 0 ? '▶️' : `${i + 1}.`} **${s.title}**`)
        .join('\n');
      return interaction.reply(`📜 **Coada de redare:**\n${list}`);
    }
  }

  if (interaction.isButton()) {
    if (interaction.customId === 'open_ticket') {
      config.ticketCounter = (config.ticketCounter || 0) + 1;
      const num = String(config.ticketCounter).padStart(4, '0');
      saveConfig(config);

      const channelName = `ticket-${num}`;
      const overwrites = [
        {
          id: interaction.guild.roles.everyone.id,
          deny: [PermissionFlagsBits.ViewChannel]
        },
        {
          id: interaction.user.id,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.ReadMessageHistory
          ]
        },
        {
          id: client.user.id,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.ManageChannels
          ]
        }
      ];

      if (config.pingRoleId) {
        overwrites.push({
          id: config.pingRoleId,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.ReadMessageHistory
          ]
        });
      }

      if (config.staffRoleId && config.staffRoleId !== config.pingRoleId) {
        overwrites.push({
          id: config.staffRoleId,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.ReadMessageHistory
          ]
        });
      }

      const ticketChannel = await interaction.guild.channels.create({
        name: channelName,
        type: ChannelType.GuildText,
        parent: config.ticketCategoryId || null,
        permissionOverwrites: overwrites,
        topic: `creator:${interaction.user.id}|number:${config.ticketCounter}`
      });

      const controls = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(`claim_ticket_${interaction.user.id}`)
          .setLabel('Claim')
          .setStyle(ButtonStyle.Success),
        new ButtonBuilder()
          .setCustomId('close_ticket')
          .setLabel('Close')
          .setStyle(ButtonStyle.Danger)
      );

      const pingText = config.pingRoleId ? `<@&${config.pingRoleId}>` : '';
      await ticketChannel.send({
        content: `${pingText} <@${interaction.user.id}> — Ticket **#${config.ticketCounter}** deschis!`.trim(),
        components: [controls]
      });

      return interaction.reply({ content: `✅ Ticket-ul tău a fost creat: ${ticketChannel}`, ephemeral: true });
    }

    if (interaction.customId.startsWith('claim_ticket_')) {
      const creatorId = interaction.customId.replace('claim_ticket_', '');
      const channel = interaction.channel;

      if (claimedTickets.has(channel.id)) {
        return interaction.reply({ content: 'Acest ticket a fost deja preluat.', ephemeral: true });
      }

      claimedTickets.set(channel.id, interaction.user.id);

      const newOverwrites = [
        {
          id: interaction.guild.roles.everyone.id,
          deny: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages]
        },
        {
          id: creatorId,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.ReadMessageHistory
          ]
        },
        {
          id: interaction.user.id,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.ReadMessageHistory
          ]
        },
        {
          id: client.user.id,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.ManageChannels
          ]
        }
      ];

      if (config.pingRoleId) {
        newOverwrites.push({
                    id: config.pingRoleId,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.ReadMessageHistory
          ]
        });
      }

      if (config.staffRoleId && config.staffRoleId !== config.pingRoleId) {
        overwrites.push({
          id: config.staffRoleId,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.ReadMessageHistory
          ]
        });
      }

      const ticketChannel = await interaction.guild.channels.create({
        name: channelName,
        type: ChannelType.GuildText,
        parent: config.ticketCategoryId || null,
        permissionOverwrites: overwrites,
        topic: `creator:${interaction.user.id}|number:${config.ticketCounter}`
      });

      const controls = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(`claim_ticket_${interaction.user.id}`)
          .setLabel('Claim')
          .setStyle(ButtonStyle.Success),
        new ButtonBuilder()
          .setCustomId('close_ticket')
          .setLabel('Close')
          .setStyle(ButtonStyle.Danger)
      );

      const pingText = config.pingRoleId ? `<@&${config.pingRoleId}>` : '';
      await ticketChannel.send({
        content: `${pingText} <@${interaction.user.id}> — Ticket **#${config.ticketCounter}** deschis!`.trim(),
        components: [controls]
      });

      return interaction.reply({ content: `✅ Ticket-ul tău a fost creat: ${ticketChannel}`, ephemeral: true });
    }

    if (interaction.customId.startsWith('claim_ticket_')) {
      const creatorId = interaction.customId.replace('claim_ticket_', '');
      const channel = interaction.channel;

      if (claimedTickets.has(channel.id)) {
        return interaction.reply({ content: 'Acest ticket a fost deja preluat.', ephemeral: true });
      }

      claimedTickets.set(channel.id, interaction.user.id);

      const newOverwrites = [
        {
          id: interaction.guild.roles.everyone.id,
          deny: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages]
        },
        {
          id: creatorId,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.ReadMessageHistory
          ]
        },
        {
          id: interaction.user.id,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.ReadMessageHistory
          ]
        },
        {
          id: client.user.id,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.ManageChannels
          ]
        }
      ];

      if (config.pingRoleId) {
        newOverwrites.push({
          id: config.pingRoleId,
          deny: [PermissionFlagsBits.SendMessages],
          allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory]
        });
      }

      if (config.staffRoleId && config.staffRoleId !== config.pingRoleId) {
        newOverwrites.push({
          id: config.staffRoleId,
          deny: [PermissionFlagsBits.SendMessages],
          allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory]
        });
      }

      await channel.permissionOverwrites.set(newOverwrites);

      const closeOnlyRow = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId('claim_ticket_' + creatorId)
          .setLabel(`Claimed de ${interaction.user.username}`)
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(true),
        new ButtonBuilder()
          .setCustomId('close_ticket')
          .setLabel('Close')
          .setStyle(ButtonStyle.Danger)
      );

      await interaction.message.edit({ components: [closeOnlyRow] });
      return interaction.reply({
        content: `🔒 Ticket preluat de <@${interaction.user.id}>. De acum pot scrie doar <@${interaction.user.id}> și <@${creatorId}>.`
      });
    }

    if (interaction.customId === 'close_ticket') {
      claimedTickets.delete(interaction.channel.id);
      await interaction.reply({ content: '🔒 Ticket-ul se va închide în 3 secunde...' });
      setTimeout(() => {
        interaction.channel.delete().catch(() => {});
      }, 3000);
    }
  }
});

async function startRenewReminder() {
  const r = config.renewReminder || {};
  const hours = r.intervalHours || 48;
  setInterval(async () => {
    const current = loadConfig().renewReminder || {};
    const msg = '⚠️ **Reminder Bot-Hosting:** Verifică panoul și dă **Renew** ca să nu se oprească botul.';
    try {
      if (current.channelId) {
        const ch = await client.channels.fetch(current.channelId);
        if (ch) await ch.send(msg);
      } else if (current.userId) {
        const u = await client.users.fetch(current.userId);
        if (u) await u.send(msg);
      }
    } catch (e) {
      console.error(e);
    }
  }, hours * 60 * 60 * 1000);
}

client.once('ready', async () => {
  console.log(`Bot online ca ${client.user.tag}`);
  await registerCommands();
  startRenewReminder();
});

client.login(process.env.DISCORD_TOKEN);

 
