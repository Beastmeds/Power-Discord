require('dotenv').config();
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const fetch = require('node-fetch');
const express = require('express');
const { Client, GatewayIntentBits, Partials, PermissionsBitField } = require('discord.js');

const DATA_DIR = path.join(__dirname, 'data');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

const ROLES_FILE = path.join(DATA_DIR, 'roles.json');
const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');
const APPCODES_FILE = path.join(DATA_DIR, 'appCodes.json');
const SESSIONS_FILE = path.join(DATA_DIR, 'sessions.json');
const TEAM_REQUESTS_FILE = path.join(DATA_DIR, 'teamRequests.json');
const INVENTORY_FILE = path.join(DATA_DIR, 'inventory.json');
const FISHS_FILE = path.join(DATA_DIR, 'fishs.json');

function loadJSON(file, def = {}) { if (!fs.existsSync(file)) fs.writeFileSync(file, JSON.stringify(def, null, 2)); try { return JSON.parse(fs.readFileSync(file)); } catch (e) { return def; } }
function saveJSON(file, data) { fs.writeFileSync(file, JSON.stringify(data, null, 2)); }

let roles = loadJSON(ROLES_FILE, {});
let settings = loadJSON(SETTINGS_FILE, {});
// Ensure anti-abuse config defaults
settings.antiLink = settings.antiLink || { enabled: false, mode: 'delete' };
settings.antiSticker = settings.antiSticker || { enabled: false, mode: 'delete' };
settings.blacklist = settings.blacklist || [];
settings.broadcast = settings.broadcast || { enabled: false };
settings.selfPromoteAllowed = settings.selfPromoteAllowed || false;
settings.welcome = settings.welcome || { enabled: false, message: 'Willkommen {user} in {guild}!' };
settings.allowStickerSave = settings.allowStickerSave || true;
settings.modLog = settings.modLog || { channelId: null };
let appCodes = loadJSON(APPCODES_FILE, {});

const PREFIX = process.env.PREFIX || '/';
const OWNER_IDS = (process.env.OWNER_IDS || '').split(',').map(s => s.trim()).filter(Boolean);

const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent, GatewayIntentBits.DirectMessages], partials: [Partials.Channel] });

function saveAll() { saveJSON(ROLES_FILE, roles); saveJSON(SETTINGS_FILE, settings); saveJSON(APPCODES_FILE, appCodes); }
function loadSessions() { if (!fs.existsSync(SESSIONS_FILE)) fs.writeFileSync(SESSIONS_FILE, JSON.stringify({}, null, 2)); try { return JSON.parse(fs.readFileSync(SESSIONS_FILE)); } catch (e) { return {}; } }
function saveSessions(s) { fs.writeFileSync(SESSIONS_FILE, JSON.stringify(s, null, 2)); }
function loadTeamRequests() { if (!fs.existsSync(TEAM_REQUESTS_FILE)) fs.writeFileSync(TEAM_REQUESTS_FILE, JSON.stringify({}, null, 2)); try { return JSON.parse(fs.readFileSync(TEAM_REQUESTS_FILE)); } catch (e) { return {}; } }
function saveTeamRequests(t) { fs.writeFileSync(TEAM_REQUESTS_FILE, JSON.stringify(t, null, 2)); }
function loadInventory() { if (!fs.existsSync(INVENTORY_FILE)) fs.writeFileSync(INVENTORY_FILE, JSON.stringify({}, null, 2)); try { return JSON.parse(fs.readFileSync(INVENTORY_FILE)); } catch (e) { return {}; } }
function saveInventory(inv) { fs.writeFileSync(INVENTORY_FILE, JSON.stringify(inv, null, 2)); }
function loadFishs() { if (!fs.existsSync(FISHS_FILE)) fs.writeFileSync(FISHS_FILE, JSON.stringify({}, null, 2)); try { return JSON.parse(fs.readFileSync(FISHS_FILE)); } catch (e) { return {}; } }
function saveFishs(f) { fs.writeFileSync(FISHS_FILE, JSON.stringify(f, null, 2)); }

// economy helpers
function getCoins(id) { id = String(id); return roles[id] ? (roles[id].coins || 0) : 0; }
function genHuntedCoins(min, max) { min = Math.ceil(min); max = Math.floor(max); return Math.floor(Math.random() * (max - min + 1)) + min; }

const fishCooldowns = {};
function canFish(id) { const cooldown = 5 * 60 * 1000; const now = Date.now(); if (!fishCooldowns[id] || now - fishCooldowns[id] > cooldown) { fishCooldowns[id] = now; return true; } return false; }

const slotCooldowns = {};
function canPlaySlot(id) { const cooldown = 5 * 60 * 1000; const now = Date.now(); if (!slotCooldowns[id] || now - slotCooldowns[id] > cooldown) { slotCooldowns[id] = now; return true; } return false; }

function isOwner(id) { return OWNER_IDS.includes(String(id)); }

function getRole(id) { return roles[id]?.role || 'nutzer'; }

function adjustCoins(id, amount) {
	id = String(id);
	if (!roles[id]) return false;
	if (roles[id].role === 'owner' || roles[id].role === 'inhaber') return true; // unlimited
	const num = Number(amount);
	if (isNaN(num)) return false;
	roles[id].coins = (roles[id].coins || 0) + num;
	if (roles[id].coins < 0) { roles[id].coins = 0; return false; }
	saveAll();
	return true;
}

function setCoins(id, amount) { id = String(id); if (!roles[id]) return false; roles[id].coins = Math.max(0, Number(amount) || 0); saveAll(); return true; }

// cooldown helpers
const cooldowns = {};
function checkCooldown(key, ms) {
	const now = Date.now();
	if (!cooldowns[key] || now - cooldowns[key] > ms) { cooldowns[key] = now; return true; }
	return false;
}

async function logModAction(guild, text) {
	try {
		if (!guild) return;
		const cid = settings.modLog && settings.modLog.channelId;
		let channel = null;
		if (cid) {
			try { channel = await (guild.channels.fetch ? guild.channels.fetch(cid).catch(()=>null) : Promise.resolve(guild.channels.cache.get(cid))); } catch(e) {}
		}
		if (!channel) {
			// fallback to system channel
			channel = guild.systemChannel || Array.from(guild.channels.cache.values()).find(c=>c.type===0 && c.permissionsFor(guild.members.me).has(PermissionsBitField.Flags.SendMessages));
		}
		if (channel) await channel.send(`📌 MOD LOG: ${text}`).catch(()=>{});
	} catch (e) { }
}

client.once('ready', () => { console.log(`Logged in as ${client.user.tag}`); });

// --- Slash (Application) commands registration ---
// Accept both GUILD_ID and the German-named DEINE_GUILD_ID as fallback
const GUILD_ID = process.env.GUILD_ID || process.env.DEINE_GUILD_ID || '';
if (process.env.DEINE_GUILD_ID && !process.env.GUILD_ID) {
	console.warn('[ENV] Found DEINE_GUILD_ID in .env — using it as GUILD_ID. Consider renaming to GUILD_ID.');
}
function isSnowflake(id) {
	return typeof id === 'string' && /^\d{16,20}$/.test(id);
}

const hasValidGuildId = Boolean(GUILD_ID && isSnowflake(GUILD_ID));
if (GUILD_ID && !hasValidGuildId) {
	console.warn('[SLASH] Invalid GUILD_ID in .env:', JSON.stringify(GUILD_ID));
	console.warn('[SLASH] GUILD_ID must be the numeric server ID (a Discord snowflake).');
	console.warn('[SLASH] To get it: enable Developer Mode in Discord -> right-click your server -> Copy ID.');
}
const slashCommands = [
	{
		name: 'ping',
		description: 'Check bot latency'
	},
	{
		name: 'register',
		description: 'Register yourself',
		options: [
			{ name: 'name', description: 'Your name', type: 3, required: true },
			{ name: 'age', description: 'Your age', type: 4, required: true }
		]
	},
	{
		name: 'say',
		description: 'Make the bot say something (owners only)',
		options: [ { name: 'text', description: 'Text to say', type: 3, required: true } ]
	},
	{
		name: 'invite',
		description: 'Get the bot invite link'
	},
	{
		name: 'support',
		description: 'Send a support message to owners',
		options: [ { name: 'message', description: 'Support message', type: 3, required: true } ]
	}
	,
	{
		name: 'fish',
		description: 'Go fishing to earn coins'
	},
	{
		name: 'slot',
		description: 'Play the slot machine',
		options: [ { name: 'bet', description: 'Bet amount', type: 4, required: true } ]
	},
	{
		name: 'inventory',
		description: 'Show your inventory'
	},
	{
		name: 'mysterybox',
		description: 'Open a mystery box (cooldown)'
	},
	{
		name: 'pet',
		description: 'Use your pet (cooldown)'
	}
,
{
	name: 'session',
	description: 'Manage sessions',
	options: [ { name: 'action', description: 'list|del|groups', type: 3, required: false }, { name: 'name', description: 'Session name', type: 3, required: false } ]
},
{
	name: 'newsession',
	description: 'Create a new session',
	options: [ { name: 'name', description: 'Session name', type: 3, required: true } ]
},
{
	name: 'joinsession',
	description: 'Add a group to a session',
	options: [ { name: 'name', description: 'Session name', type: 3, required: true }, { name: 'group', description: 'Group identifier', type: 3, required: true } ]
},
{
	name: 'promote',
	description: 'Promote a user (owner only)',
	options: [ { name: 'user', description: 'User ID', type: 3, required: true }, { name: 'role', description: 'Role name', type: 3, required: true } ]
},
{
	name: 'demote',
	description: 'Demote a user (owner only)',
	options: [ { name: 'user', description: 'User ID', type: 3, required: true } ]
},
{
	name: 'yeetban',
	description: 'Ban a user and mark in db (owner/mod)',
	options: [ { name: 'user', description: 'User ID', type: 3, required: true }, { name: 'reason', description: 'Reason', type: 3, required: false } ]
},
{
	name: 'setrank',
	description: 'Set a user rank',
	options: [ { name: 'user', description: 'User ID', type: 3, required: true }, { name: 'rank', description: 'Rank name', type: 3, required: true } ]
},
{
	name: 'tempban',
	description: 'Temporarily ban a user',
	options: [ { name: 'user', description: 'User ID', type: 3, required: true }, { name: 'duration', description: 'Duration like 1d/12h/30m', type: 3, required: true }, { name: 'reason', description: 'Reason', type: 3, required: false } ]
},
{
	name: 'team',
	description: 'Send a team support ticket',
	options: [ { name: 'message', description: 'Ticket message', type: 3, required: true } ]
},
{
	name: 'mute',
	description: 'Mute a user (add Muted role)',
	options: [ { name: 'user', description: 'User ID', type: 3, required: true }, { name: 'reason', description: 'Reason', type: 3, required: false } ]
},
{
	name: 'unmute',
	description: 'Unmute a user',
	options: [ { name: 'user', description: 'User ID', type: 3, required: true } ]
},
{
	name: 'kick',
	description: 'Kick a user from the guild',
	options: [ { name: 'user', description: 'User ID', type: 3, required: true }, { name: 'reason', description: 'Reason', type: 3, required: false } ]
},
{
	name: 'antilink',
	description: 'Toggle anti-link detection (on/off) and action',
	options: [ { name: 'action', description: 'on|off', type: 3, required: true }, { name: 'mode', description: 'delete|warn|kick|ban', type: 3, required: false } ]
},
{
	name: 'antisticker',
	description: 'Toggle anti-sticker detection (on/off) and action',
	options: [ { name: 'action', description: 'on|off', type: 3, required: true }, { name: 'mode', description: 'delete|warn|kick|ban', type: 3, required: false } ]
},
{
	name: 'blacklist',
	description: 'Add a user to the blacklist',
	options: [ { name: 'user', description: 'User ID', type: 3, required: true }, { name: 'reason', description: 'Reason', type: 3, required: false } ]
},
{
	name: 'unblacklist',
	description: 'Remove a user from the blacklist',
	options: [ { name: 'user', description: 'User ID', type: 3, required: true } ]
},
{
	name: 'blacklist-list',
	description: 'Show blacklisted users'
},
{
	name: 'togglebroadcast',
	description: 'Enable or disable broadcast (owners/mod only)',
	options: [ { name: 'action', description: 'on|off', type: 3, required: true } ]
},
{
	name: 'broadcast',
	description: 'Send DM broadcast to all registered users (owners only)',
	options: [ { name: 'message', description: 'Message to broadcast', type: 3, required: true } ]
},
{
	name: 'me',
	description: 'Show your registration/profile info'
},
{
	name: 'stats',
	description: 'Show bot stats'
},
{
	name: 'setmyrank',
	description: 'Set your own rank (if allowed)',
	options: [ { name: 'rank', description: 'Rank name', type: 3, required: true } ]
},
{
	name: 'resetmyrank',
	description: 'Reset your own rank to default'
},
{
	name: 'shutdown',
	description: 'Shut down the bot (owners only)'
},
{
	name: 'accept',
	description: 'Accept a ticket',
	options: [ { name: 'id', description: 'Ticket id', type: 3, required: true } ]
},
{
	name: 'deny',
	description: 'Deny a ticket',
	options: [ { name: 'id', description: 'Ticket id', type: 3, required: true } ]
},
{
	name: 'welcome',
	description: 'Configure welcome messages',
	options: [ { name: 'action', description: 'on|off|message', type: 3, required: true }, { name: 'text', description: 'Message for welcome (use {user} and {guild})', type: 3, required: false } ]
},
{
	name: 'selfpromote',
	description: 'Set your own rank (if allowed)',
	options: [ { name: 'rank', description: 'Rank name', type: 3, required: true } ]
},
{
	name: 'selfdemote',
	description: 'Reset your own rank',
},
{
	name: 'setmodlog',
	description: 'Set the moderator log channel',
	options: [ { name: 'channel', description: 'Channel to post mod logs to', type: 7, required: true } ]
},
{
	name: 'modlog',
	description: 'Show modlog configuration'
},
{
	name: 'tickets',
	description: 'List recent tickets'
},
{
	name: 'assign',
	description: 'Assign a ticket to a user',
	options: [ { name: 'id', description: 'Ticket id', type: 3, required: true }, { name: 'user', description: 'User ID to assign to', type: 3, required: true } ]
},
{
	name: 'closeticket',
	description: 'Close a ticket',
	options: [ { name: 'id', description: 'Ticket id', type: 3, required: true } ]
}
];

client.once('ready', async () => {
	try {
		// Ensure application info is fetched so we can register commands
		try { await client.application.fetch(); } catch (e) { /* best-effort */ }
		if (hasValidGuildId) {
			const guild = await client.guilds.fetch(GUILD_ID).catch(() => null);
			if (guild) {
				await guild.commands.set(slashCommands);
				const registered = await guild.commands.fetch();
				console.log('[SLASH] Registered guild commands to', GUILD_ID, 'count=', registered.size, 'names=', registered.map(c => c.name).join(','));
			} else {
				console.warn('[SLASH] Could not fetch guild', GUILD_ID);
			}
		} else if (GUILD_ID && !hasValidGuildId) {
			console.warn('[SLASH] Skipping guild-scoped registration because GUILD_ID is invalid. Registering global commands instead.');
			await client.application.commands.set(slashCommands);
			const registered = await client.application.commands.fetch();
			console.log('[SLASH] Registered global commands count=', registered.size, 'names=', registered.map(c => c.name).join(','));
		} else {
			await client.application.commands.set(slashCommands);
			const registered = await client.application.commands.fetch();
			console.log('[SLASH] Registered global commands count=', registered.size, 'names=', registered.map(c => c.name).join(','));
		}
	} catch (e) {
		console.error('[SLASH] registration error', e);
	}
});

// --- Interaction handler ---
client.on('interactionCreate', async (interaction) => {
	if (!interaction.isChatInputCommand()) return;
	const cmd = interaction.commandName;
	const userId = interaction.user.id;

	if (cmd === 'ping') {
		return interaction.reply({ content: `Pong — ${Date.now() - interaction.createdTimestamp}ms`, ephemeral: false });
	}

	if (cmd === 'register') {
		const name = interaction.options.getString('name');
		const age = interaction.options.getInteger('age');
		roles[userId] = roles[userId] || { senderNumber: userId, id: Object.keys(roles).length + 1 };
		roles[userId].name = name; roles[userId].age = age; roles[userId].role = roles[userId].role || 'nutzer';
		saveAll();
		return interaction.reply({ content: `✅ Registriert als ${name}, ${age} Jahre`, ephemeral: true });
	}

	if (cmd === 'say') {
		if (!isOwner(userId)) return interaction.reply({ content: 'Nur Owner dürfen das.', ephemeral: true });
		const txt = interaction.options.getString('text');
		await interaction.reply({ content: 'Gesendet.', ephemeral: true });
		return interaction.channel.send(txt);
	}

	if (cmd === 'invite') {
		const url = `http://localhost:${process.env.PORT||3000}/invite`;
		return interaction.reply({ content: `Invite: ${url}`, ephemeral: true });
	}

	if (cmd === 'support') {
		const text = interaction.options.getString('message');
		const ownerIds = OWNER_IDS;
		for (const id of ownerIds) {
			try { const u = await client.users.fetch(id); if (u) u.send(`Support von ${interaction.user.tag}: ${text}`); } catch (e) {}
		}
		return interaction.reply({ content: '✅ Support-Anfrage gesendet.', ephemeral: true });
	}

	if (cmd === 'newsession') {
		const name = interaction.options.getString('name');
		const userId = interaction.user.id;
		const sessions = loadSessions();
		if (sessions[name]) return interaction.reply({ content: 'Session existiert bereits.', ephemeral: true });
		sessions[name] = { name, createdBy: userId, createdAt: Date.now(), groups: [] };
		saveSessions(sessions);
		return interaction.reply({ content: `Session ${name} erstellt.`, ephemeral: true });
	}

	if (cmd === 'joinsession') {
		const name = interaction.options.getString('name');
		const group = interaction.options.getString('group');
		const sessions = loadSessions();
		if (!sessions[name]) return interaction.reply({ content: 'Session nicht gefunden.', ephemeral: true });
		sessions[name].groups = sessions[name].groups || [];
		if (!sessions[name].groups.includes(group)) sessions[name].groups.push(group);
		saveSessions(sessions);
		return interaction.reply({ content: `Gruppe ${group} zu Session ${name} hinzugefügt.`, ephemeral: true });
	}

	if (cmd === 'session') {
		const action = interaction.options.getString('action');
		const name = interaction.options.getString('name');
		const sessions = loadSessions();
		if (!action || action === 'list') {
			const names = Object.keys(sessions);
			return interaction.reply({ content: `Sessions:\n${names.join('\n') || '(keine)'} `, ephemeral: true });
		}
		if (action === 'del') {
			if (!name) return interaction.reply({ content: 'Nenne die Session.', ephemeral: true });
			if (!sessions[name]) return interaction.reply({ content: 'Session nicht gefunden.', ephemeral: true });
			delete sessions[name]; saveSessions(sessions);
			return interaction.reply({ content: `Session ${name} gelöscht.`, ephemeral: true });
		}
		if (action === 'groups') {
			if (!name) return interaction.reply({ content: 'Nenne die Session.', ephemeral: true });
			if (!sessions[name]) return interaction.reply({ content: 'Session nicht gefunden.', ephemeral: true });
			return interaction.reply({ content: `Gruppen:\n${(sessions[name].groups||[]).join('\n') || '(keine)'}`, ephemeral: true });
		}
	}

	if (cmd === 'promote') {
		if (!OWNER_IDS.includes(String(interaction.user.id))) return interaction.reply({ content: 'Nur Owner.', ephemeral: true });
		const user = interaction.options.getString('user'); const roleName = interaction.options.getString('role');
		roles[user] = roles[user] || { senderNumber: user, id: Object.keys(roles).length + 1 };
		roles[user].role = roleName; saveAll();
		return interaction.reply({ content: `User ${user} zu ${roleName} befördert.`, ephemeral: true });
	}

	if (cmd === 'demote') {
		if (!OWNER_IDS.includes(String(interaction.user.id))) return interaction.reply({ content: 'Nur Owner.', ephemeral: true });
		const user = interaction.options.getString('user'); roles[user] = roles[user] || { senderNumber: user, id: Object.keys(roles).length + 1 };
		roles[user].role = 'nutzer'; saveAll();
		return interaction.reply({ content: `User ${user} degradiert.`, ephemeral: true });
	}

	if (cmd === 'yeetban') {
		const user = interaction.options.getString('user'); const reason = interaction.options.getString('reason') || 'Kein Grund angegeben';
		roles[user] = roles[user] || { senderNumber: user, id: Object.keys(roles).length + 1 };
		roles[user].banned = true; roles[user].banReason = reason; saveAll();
		try { const g = await client.guilds.fetch(GUILD_ID); await g.members.ban(user, { reason }).catch(()=>{}); } catch(e){}
		return interaction.reply({ content: `User ${user} gebannt.`, ephemeral: true });
	}

	if (cmd === 'setrank') {
		if (!OWNER_IDS.includes(String(interaction.user.id))) return interaction.reply({ content: 'Nur Owner.', ephemeral: true });
		const user = interaction.options.getString('user'); const rank = interaction.options.getString('rank');
		roles[user] = roles[user] || { senderNumber: user, id: Object.keys(roles).length + 1 };
		roles[user].role = rank; saveAll();
		return interaction.reply({ content: `Rank von ${user} gesetzt auf ${rank}.`, ephemeral: true });
	}

	if (cmd === 'tempban') {
		if (!OWNER_IDS.includes(String(interaction.user.id))) return interaction.reply({ content: 'Nur Owner.', ephemeral: true });
		const user = interaction.options.getString('user'); const duration = interaction.options.getString('duration'); const reason = interaction.options.getString('reason') || 'Kein Grund angegeben';
		const m = duration.match(/^(\d+)(d|h|m)$/i); if (!m) return interaction.reply({ content: 'Ungültiges Format. Beispiele: 1d,12h,30m', ephemeral: true });
		let num = Number(m[1]); let ms = 0; if (m[2] === 'd') ms = num * 24*60*60*1000; if (m[2] === 'h') ms = num * 60*60*1000; if (m[2] === 'm') ms = num * 60*1000;
		roles[user] = roles[user] || { senderNumber: user, id: Object.keys(roles).length + 1 };
		roles[user].banned = true; roles[user].banReason = reason; roles[user].banExpires = Date.now() + ms; saveAll();
		// try to ban from the guild where the command was invoked
		try {
			if (interaction.guild) {
				await interaction.guild.members.ban(user, { reason }).catch(()=>{});
			} else {
				const g = await client.guilds.fetch(GUILD_ID).catch(()=>null);
				if (g) await g.members.ban(user, { reason }).catch(()=>{});
			}
		} catch (e) {}
		return interaction.reply({ content: `User ${user} temporär gebannt für ${duration}.`, ephemeral: true });
	}

	if (cmd === 'mute') {
		if (!interaction.guild) return interaction.reply({ content: 'Nur in Servern nutzbar.', ephemeral: true });
		const memberId = interaction.options.getString('user'); const reason = interaction.options.getString('reason') || 'Kein Grund angegeben';
		const hasPerm = interaction.member.permissions.has(PermissionsBitField.Flags.ModerateMembers) || interaction.member.permissions.has(PermissionsBitField.Flags.ManageRoles) || OWNER_IDS.includes(String(interaction.user.id));
		if (!hasPerm) return interaction.reply({ content: 'Nur Moderation oder Owner.', ephemeral: true });
		const member = await interaction.guild.members.fetch(memberId).catch(()=>null);
		if (!member) return interaction.reply({ content: 'Nutzer nicht gefunden.', ephemeral: true });
		let mutedRole = interaction.guild.roles.cache.find(r => r.name === 'Muted');
		if (!mutedRole) {
			try {
				mutedRole = await interaction.guild.roles.create({ name: 'Muted', permissions: [] });
				// apply channel overwrites to prevent sending messages
				for (const [id, ch] of interaction.guild.channels.cache) {
					try { await ch.permissionOverwrites.edit(mutedRole, { SendMessages: false, Speak: false, AddReactions: false }); } catch (e) {}
				}
			} catch (e) {}
		}
		await member.roles.add(mutedRole).catch(()=>{});
		roles[memberId] = roles[memberId] || { senderNumber: memberId, id: Object.keys(roles).length + 1 };
		roles[memberId].muted = true; saveAll();
		return interaction.reply({ content: `✅ Nutzer ${member.user.tag} gemutet.`, ephemeral: true });
	}

	if (cmd === 'unmute') {
		if (!interaction.guild) return interaction.reply({ content: 'Nur in Servern nutzbar.', ephemeral: true });
		const memberId = interaction.options.getString('user');
		const hasPerm = interaction.member.permissions.has(PermissionsBitField.Flags.ModerateMembers) || interaction.member.permissions.has(PermissionsBitField.Flags.ManageRoles) || OWNER_IDS.includes(String(interaction.user.id));
		if (!hasPerm) return interaction.reply({ content: 'Nur Moderation oder Owner.', ephemeral: true });
		const member = await interaction.guild.members.fetch(memberId).catch(()=>null);
		if (!member) return interaction.reply({ content: 'Nutzer nicht gefunden.', ephemeral: true });
		const mutedRole = interaction.guild.roles.cache.find(r => r.name === 'Muted');
		if (mutedRole) await member.roles.remove(mutedRole).catch(()=>{});
		roles[memberId] = roles[memberId] || { senderNumber: memberId, id: Object.keys(roles).length + 1 };
		roles[memberId].muted = false; saveAll();
		return interaction.reply({ content: `✅ Nutzer ${member.user.tag} entmutet.`, ephemeral: true });
	}

	if (cmd === 'kick') {
		if (!interaction.guild) return interaction.reply({ content: 'Nur in Servern nutzbar.', ephemeral: true });
		const memberId = interaction.options.getString('user'); const reason = interaction.options.getString('reason') || 'Kein Grund angegeben';
		const hasPerm = interaction.member.permissions.has(PermissionsBitField.Flags.KickMembers) || OWNER_IDS.includes(String(interaction.user.id));
		if (!hasPerm) return interaction.reply({ content: 'Nur Moderation oder Owner.', ephemeral: true });
		const member = await interaction.guild.members.fetch(memberId).catch(()=>null);
		if (!member) return interaction.reply({ content: 'Nutzer nicht gefunden.', ephemeral: true });
		await member.kick(reason).catch(()=>{});
		return interaction.reply({ content: `✅ Nutzer ${member.user.tag} gekickt.`, ephemeral: true });
	}
	if (cmd === 'team') {
		const msg = interaction.options.getString('message');
		const t = loadTeamRequests();
		// Deduplicate: avoid creating identical ticket by same user within 30s
		if (Object.values(t).some(x => x.from === interaction.user.id && x.message === msg && (Date.now() - (x.created || 0) < 30 * 1000))) {
			return interaction.reply({ content: 'Deine Nachricht wurde bereits als Ticket registriert. Warte kurz oder ändere den Text.', ephemeral: true });
		}
		const id = Object.keys(t).length ? Math.max(...Object.keys(t).map(n=>Number(n)))+1 : 1;
		t[id] = { id, from: interaction.user.id, message: msg, created: Date.now() }; saveTeamRequests(t);
		for (const owner of OWNER_IDS) { try { const u = await client.users.fetch(owner).catch(()=>null); if (u) u.send(`Team Ticket #${id} von ${interaction.user.tag}: ${msg}`); } catch(e){} }
		return interaction.reply({ content: `Ticket #${id} gesendet.`, ephemeral: true });
	}

	// Anti-abuse controls
	if (cmd === 'antilink') {
		if (!interaction.member || (!interaction.member.permissions.has(PermissionsBitField.Flags.ManageGuild) && !OWNER_IDS.includes(String(interaction.user.id)))) return interaction.reply({ content: 'Nur Moderation oder Owner.', ephemeral: true });
		const action = interaction.options.getString('action'); const mode = interaction.options.getString('mode') || 'delete';
		settings.antiLink.enabled = action === 'on'; settings.antiLink.mode = mode; saveAll();
		return interaction.reply({ content: `Antilink ${action === 'on' ? 'aktiviert' : 'deaktiviert'} (mode=${mode}).`, ephemeral: true });
	}

	if (cmd === 'antisticker') {
		if (!interaction.member || (!interaction.member.permissions.has(PermissionsBitField.Flags.ManageGuild) && !OWNER_IDS.includes(String(interaction.user.id)))) return interaction.reply({ content: 'Nur Moderation oder Owner.', ephemeral: true });
		const action = interaction.options.getString('action'); const mode = interaction.options.getString('mode') || 'delete';
		settings.antiSticker.enabled = action === 'on'; settings.antiSticker.mode = mode; saveAll();
		return interaction.reply({ content: `Antisticker ${action === 'on' ? 'aktiviert' : 'deaktiviert'} (mode=${mode}).`, ephemeral: true });
	}

	if (cmd === 'blacklist') {
		if (!interaction.member || (!interaction.member.permissions.has(PermissionsBitField.Flags.ManageGuild) && !OWNER_IDS.includes(String(interaction.user.id)))) return interaction.reply({ content: 'Nur Moderation oder Owner.', ephemeral: true });
		const user = interaction.options.getString('user'); const reason = interaction.options.getString('reason') || '';
		if (!settings.blacklist.includes(user)) settings.blacklist.push(user);
		roles[user] = roles[user] || { senderNumber: user, id: Object.keys(roles).length + 1 };
		roles[user].blacklisted = true; roles[user].blacklistReason = reason; saveAll();
		return interaction.reply({ content: `User ${user} zur Blacklist hinzugefügt.`, ephemeral: true });
	}

	if (cmd === 'unblacklist') {
		if (!interaction.member || (!interaction.member.permissions.has(PermissionsBitField.Flags.ManageGuild) && !OWNER_IDS.includes(String(interaction.user.id)))) return interaction.reply({ content: 'Nur Moderation oder Owner.', ephemeral: true });
		const user = interaction.options.getString('user');
		settings.blacklist = (settings.blacklist || []).filter(u => u !== user);
		roles[user] = roles[user] || { senderNumber: user, id: Object.keys(roles).length + 1 };
		roles[user].blacklisted = false; roles[user].blacklistReason = null; saveAll();
		return interaction.reply({ content: `User ${user} von Blacklist entfernt.`, ephemeral: true });
	}

	if (cmd === 'blacklist-list') {
		if (!interaction.member || (!interaction.member.permissions.has(PermissionsBitField.Flags.ManageGuild) && !OWNER_IDS.includes(String(interaction.user.id)))) return interaction.reply({ content: 'Nur Moderation oder Owner.', ephemeral: true });
		const list = (settings.blacklist || []).slice(0,50);
		return interaction.reply({ content: `Blacklisted users:\n${list.join('\n') || '(keine)'}`, ephemeral: true });
	}

	if (cmd === 'me') {
		const u = roles[userId] || {};
		return interaction.reply({ content: `Profil für ${interaction.user.tag}:\nName: ${u.name||'(nicht gesetzt)'}\nAlter: ${u.age||'(nicht gesetzt)'}\nRank: ${u.role||'nutzer'}\nCoins: ${u.coins||0}`, ephemeral: true });
	}

	if (cmd === 'stats') {
		const regCount = Object.keys(roles).length; const guildCount = client.guilds.cache.size; const uptime = Math.floor(process.uptime());
		return interaction.reply({ content: `Bot Stats:\nRegistered users: ${regCount}\nGuilds: ${guildCount}\nUptime (s): ${uptime}`, ephemeral: true });
	}

	if (cmd === 'setmyrank') {
		const rank = interaction.options.getString('rank');
		if (!settings.selfPromoteAllowed) return interaction.reply({ content: 'Self-promotion ist deaktiviert.', ephemeral: true });
		roles[userId] = roles[userId] || { senderNumber: userId, id: Object.keys(roles).length + 1 };
		roles[userId].role = rank; saveAll();
		return interaction.reply({ content: `Dein Rank wurde gesetzt auf ${rank}.`, ephemeral: true });
	}

	if (cmd === 'resetmyrank') {
		roles[userId] = roles[userId] || { senderNumber: userId, id: Object.keys(roles).length + 1 };
		roles[userId].role = 'nutzer'; saveAll();
		return interaction.reply({ content: 'Dein Rank wurde zurückgesetzt.', ephemeral: true });
	}

	if (cmd === 'shutdown') {
		if (!isOwner(userId)) return interaction.reply({ content: 'Nur Owner.', ephemeral: true });
		await interaction.reply({ content: 'Shutting down...', ephemeral: true });
		setTimeout(()=>process.exit(0), 200);
		return;
	}

	if (cmd === 'accept') {
		if (!isOwner(userId)) return interaction.reply({ content: 'Nur Owner.', ephemeral: true });
		const id = interaction.options.getString('id'); const t = loadTeamRequests(); if (!t[id]) return interaction.reply({ content: 'Ticket nicht gefunden.', ephemeral: true });
		t[id].status = 'accepted'; saveTeamRequests(t);
		try { const u = await client.users.fetch(t[id].from).catch(()=>null); if (u) u.send(`Dein Ticket #${id} wurde akzeptiert.`).catch(()=>{}); } catch(e){}
		return interaction.reply({ content: `Ticket #${id} akzeptiert.`, ephemeral: true });
	}

	if (cmd === 'deny') {
		if (!isOwner(userId)) return interaction.reply({ content: 'Nur Owner.', ephemeral: true });
		const id = interaction.options.getString('id'); const t = loadTeamRequests(); if (!t[id]) return interaction.reply({ content: 'Ticket nicht gefunden.', ephemeral: true });
		t[id].status = 'denied'; saveTeamRequests(t);
		try { const u = await client.users.fetch(t[id].from).catch(()=>null); if (u) u.send(`Dein Ticket #${id} wurde abgelehnt.`).catch(()=>{}); } catch(e){}
		return interaction.reply({ content: `Ticket #${id} abgelehnt.`, ephemeral: true });
	}

	if (cmd === 'setmodlog') {
		if (!interaction.member || (!interaction.member.permissions.has(PermissionsBitField.Flags.ManageGuild) && !OWNER_IDS.includes(String(interaction.user.id)))) return interaction.reply({ content: 'Nur Moderation oder Owner.', ephemeral: true });
		const channel = interaction.options.getChannel('channel'); if (!channel) return interaction.reply({ content: 'Ungültiger Channel.', ephemeral: true });
		settings.modLog.channelId = channel.id; saveAll();
		return interaction.reply({ content: `Mod log channel gesetzt zu <#${channel.id}>`, ephemeral: true });
	}

	if (cmd === 'modlog') {
		return interaction.reply({ content: `ModLog channel: ${settings.modLog.channelId ? `<#${settings.modLog.channelId}>` : '(nicht gesetzt)'}`, ephemeral: true });
	}

	if (cmd === 'tickets') {
		const t = loadTeamRequests(); const ids = Object.keys(t).slice(-20).reverse();
		return interaction.reply({ content: `Tickets:\n${ids.map(i=>`#${i} ${t[i].message} (from ${t[i].from}) status=${t[i].status||'open'} assigned=${t[i].assigned||'(none)'}`).join('\n') || '(keine)'}`, ephemeral: true });
	}

	if (cmd === 'assign') {
		if (!interaction.member || (!interaction.member.permissions.has(PermissionsBitField.Flags.ManageGuild) && !OWNER_IDS.includes(String(interaction.user.id)))) return interaction.reply({ content: 'Nur Moderation oder Owner.', ephemeral: true });
		const id = interaction.options.getString('id'); const uid = interaction.options.getString('user'); const t = loadTeamRequests(); if (!t[id]) return interaction.reply({ content: 'Ticket nicht gefunden.', ephemeral: true });
		t[id].assigned = uid; t[id].status = 'assigned'; saveTeamRequests(t);
		try { const u = await client.users.fetch(t[id].from).catch(()=>null); if (u) u.send(`Dein Ticket #${id} wurde ${uid} zugewiesen.`).catch(()=>{}); } catch(e){}
		return interaction.reply({ content: `Ticket #${id} zugewiesen an ${uid}.`, ephemeral: true });
	}

	if (cmd === 'closeticket') {
		if (!interaction.member || (!interaction.member.permissions.has(PermissionsBitField.Flags.ManageGuild) && !OWNER_IDS.includes(String(interaction.user.id)))) return interaction.reply({ content: 'Nur Moderation oder Owner.', ephemeral: true });
		const id = interaction.options.getString('id'); const t = loadTeamRequests(); if (!t[id]) return interaction.reply({ content: 'Ticket nicht gefunden.', ephemeral: true });
		t[id].status = 'closed'; saveTeamRequests(t);
		try { const u = await client.users.fetch(t[id].from).catch(()=>null); if (u) u.send(`Dein Ticket #${id} wurde geschlossen.`).catch(()=>{}); } catch(e){}
		return interaction.reply({ content: `Ticket #${id} geschlossen.`, ephemeral: true });
	}

	if (cmd === 'welcome') {
		if (!interaction.member || (!interaction.member.permissions.has(PermissionsBitField.Flags.ManageGuild) && !OWNER_IDS.includes(String(interaction.user.id)))) return interaction.reply({ content: 'Nur Moderation oder Owner.', ephemeral: true });
		const action = interaction.options.getString('action'); const text = interaction.options.getString('text');
		if (action === 'on') { settings.welcome.enabled = true; if (text) settings.welcome.message = text; saveAll(); return interaction.reply({ content: 'Welcome aktiviert.', ephemeral: true }); }
		if (action === 'off') { settings.welcome.enabled = false; saveAll(); return interaction.reply({ content: 'Welcome deaktiviert.', ephemeral: true }); }
		if (action === 'message') { if (!text) return interaction.reply({ content: 'Gebe eine Nachricht an.', ephemeral: true }); settings.welcome.message = text; saveAll(); return interaction.reply({ content: 'Welcome Nachricht gesetzt.', ephemeral: true }); }
		return interaction.reply({ content: 'Ungültige Aktion. Nutze on|off|message', ephemeral: true });
	}

	if (cmd === 'selfpromote') {
		const rank = interaction.options.getString('rank');
		if (!settings.selfPromoteAllowed) return interaction.reply({ content: 'Self-promotion ist deaktiviert.', ephemeral: true });
		roles[userId] = roles[userId] || { senderNumber: userId, id: Object.keys(roles).length + 1 };
		roles[userId].role = rank; saveAll();
		return interaction.reply({ content: `Dein Rank wurde gesetzt auf ${rank}.`, ephemeral: true });
	}

	if (cmd === 'selfdemote') {
		roles[userId] = roles[userId] || { senderNumber: userId, id: Object.keys(roles).length + 1 };
		roles[userId].role = 'nutzer'; saveAll();
		return interaction.reply({ content: 'Dein Rank wurde zurückgesetzt.', ephemeral: true });
	}

	if (cmd === 'togglebroadcast') {
		if (!interaction.member || (!interaction.member.permissions.has(PermissionsBitField.Flags.ManageGuild) && !OWNER_IDS.includes(String(interaction.user.id)))) return interaction.reply({ content: 'Nur Moderation oder Owner.', ephemeral: true });
		const action = interaction.options.getString('action');
		settings.broadcast = settings.broadcast || {};
		settings.broadcast.enabled = action === 'on'; saveAll();
		return interaction.reply({ content: `Broadcast ${action === 'on' ? 'aktiviert' : 'deaktiviert'}.`, ephemeral: true });
	}

	if (cmd === 'broadcast') {
		if (!OWNER_IDS.includes(String(interaction.user.id))) return interaction.reply({ content: 'Nur Owner dürfen broadcasten.', ephemeral: true });
		const text = interaction.options.getString('message');
		if (!text) return interaction.reply({ content: 'Gebe eine Nachricht an.', ephemeral: true });
		let sent = 0; let failed = 0;
		for (const uid of Object.keys(roles)) {
			try {
				const u = await client.users.fetch(uid).catch(()=>null);
				if (u) { await u.send(text).catch(()=>{ failed++; }); sent++; await new Promise(r=>setTimeout(r,250)); }
			} catch (e) { failed++; }
		}
		return interaction.reply({ content: `Broadcast abgeschlossen. Erreichte: ${sent}, fehlgeschlagen: ${failed}`, ephemeral: true });
	}

	if (cmd === 'fish') {
		const userId = interaction.user.id;
		if (!roles[userId]) return interaction.reply({ content: 'Bitte registriere dich zuerst mit /register', ephemeral: true });
		if (!canFish(userId)) return interaction.reply({ content: 'Bitte warte ein bisschen bevor du erneut angeln gehst.', ephemeral: true });
		const coins = genHuntedCoins(50, 300);
		adjustCoins(userId, coins);
		return interaction.reply({ content: `🎣 Du hast beim Angeln ${coins} Coins gefunden!`, ephemeral: false });
	}

	if (cmd === 'slot') {
		const userId = interaction.user.id;
		const bet = interaction.options.getInteger('bet');
		if (!roles[userId]) return interaction.reply({ content: 'Bitte registriere dich zuerst mit /register', ephemeral: true });
		if (!bet || bet <= 0) return interaction.reply({ content: 'Gebe einen gültigen Einsatz an.', ephemeral: true });
		if (!canPlaySlot(userId)) return interaction.reply({ content: 'Bitte warte, der Slot hat eine Abklingzeit.', ephemeral: true });
		if (getCoins(userId) < bet) return interaction.reply({ content: 'Nicht genügend Coins.', ephemeral: true });
		adjustCoins(userId, -bet);
		const symbols = ['🍒','🍋','🔔','🍇','⭐','7️⃣'];
		const a = symbols[Math.floor(Math.random()*symbols.length)];
		const b = symbols[Math.floor(Math.random()*symbols.length)];
		const c = symbols[Math.floor(Math.random()*symbols.length)];
		let payout = 0;
		if (a === b && b === c) {
			if (a === '7️⃣') payout = bet * 10; else payout = bet * 5;
		} else if (a === b || b === c || a === c) {
			payout = bet * 2;
		}
		if (payout > 0) { adjustCoins(userId, payout); return interaction.reply({ content: `🎰 ${a} ${b} ${c} — Du gewinnst ${payout} Coins!`, ephemeral: false }); }
		return interaction.reply({ content: `🎰 ${a} ${b} ${c} — Leider verloren. Versuch's nochmal!`, ephemeral: false });
	}

	if (cmd === 'inventory') {
		const userId = interaction.user.id;
		if (!roles[userId]) return interaction.reply({ content: 'Bitte registriere dich zuerst mit /register', ephemeral: true });
		const inv = loadInventory();
		const my = inv[userId] || [];
		if (!my.length) return interaction.reply({ content: 'Dein Inventar ist leer.', ephemeral: true });
		return interaction.reply({ content: `📦 Dein Inventar:\n${my.join('\n')}`, ephemeral: true });
	}

	if (cmd === 'mysterybox') {
		const userId = interaction.user.id;
		if (!roles[userId]) return interaction.reply({ content: 'Bitte registriere dich zuerst mit /register', ephemeral: true });
		const now = Date.now();
		roles[userId].mysteryCooldown = roles[userId].mysteryCooldown || 0;
		if (now - roles[userId].mysteryCooldown < 3 * 60 * 60 * 1000) return interaction.reply({ content: 'MysteryBox ist noch in Abklingzeit (3h).', ephemeral: true });
		roles[userId].mysteryCooldown = now; saveAll();
		const chance = Math.random()*100;
		if (chance < 1) { adjustCoins(userId, 20000); return interaction.reply({ content: '🎉 JACKPOT! Du gewinnst 20000 Coins!', ephemeral: false }); }
		if (chance < 25) { const amt = genHuntedCoins(200, 1000); adjustCoins(userId, amt); return interaction.reply({ content: `🎁 Du erhältst ${amt} Coins!`, ephemeral: false }); }
		return interaction.reply({ content: '🎁 Leider leer — versuch es später nochmal.', ephemeral: true });
	}

	if (cmd === 'pet') {
		const userId = interaction.user.id;
		if (!roles[userId]) return interaction.reply({ content: 'Bitte registriere dich zuerst mit /register', ephemeral: true });
		if (!checkCooldown(`pet:${userId}`, 10 * 60 * 1000)) return interaction.reply({ content: 'Dein Pet braucht noch Erholung (10min).', ephemeral: true });
		const reward = genHuntedCoins(20, 150);
		adjustCoins(userId, reward);
		return interaction.reply({ content: `🐾 Dein Pet hat ${reward} Coins für dich gesammelt!`, ephemeral: false });
	}
});

// --- Express server (health, invite, oauth callback) ---
const app = express();
const PORT = process.env.PORT || 3000;
const CLIENT_ID = process.env.CLIENT_ID || '';
const PERMISSIONS = process.env.PERMISSIONS || '8';
const REDIRECT_URI = process.env.REDIRECT_URI || `http://localhost:${PORT}/oauth/callback`;

app.get('/', (req, res) => {
	res.send('PowerBot: OK');
});

app.get('/invite', (req, res) => {
	if (!CLIENT_ID) return res.status(400).send('CLIENT_ID not set in .env');
	// Use direct invite URL (no redirect/response_type) so the invite flow completes immediately
	const url = `https://discord.com/oauth2/authorize?client_id=${CLIENT_ID}&permissions=${PERMISSIONS}&scope=bot%20applications.commands`;
	return res.redirect(url);
});

// Invite using Authorization Code Grant (use this if "Require Code Grant" is ON in Dev Portal)
app.get('/invite-code', (req, res) => {
	if (!CLIENT_ID) return res.status(400).send('CLIENT_ID not set in .env');
	// Use response_type=code and include redirect_uri that must be registered in Dev Portal
	const url = `https://discord.com/oauth2/authorize?client_id=${CLIENT_ID}&permissions=${PERMISSIONS}&scope=bot%20applications.commands&response_type=code&redirect_uri=${encodeURIComponent(REDIRECT_URI)}`;
	return res.redirect(url);
});

app.get('/oauth/callback', (req, res) => {
	(async () => {
		const { code, error } = req.query;
		console.log('[OAUTH CALLBACK] query:', req.query);
		if (error) {
			console.warn('[OAUTH] callback error:', error);
			return res.send(`<h3>OAuth Error</h3><pre>${error}</pre>`);
		}
		if (!code) return res.send('<h3>Missing code</h3><p>No code was provided in the callback.</p>');

		// If CLIENT_SECRET is not set we can't complete the code grant
		if (!process.env.CLIENT_SECRET) {
			return res.send(
				`<h3>OAuth Code Received</h3>
				<p>Code: <code>${code}</code></p>
				<p><strong>Note:</strong> CLIENT_SECRET is not set in the server, so the code was not exchanged for tokens automatically.</p>
				<p>To finish the flow automatically, set <code>CLIENT_SECRET</code> in your <code>.env</code> and restart the server, and make sure the Redirect URI is registered in the Developer Portal.</p>`
			);
		}

		try {
			const params = new URLSearchParams();
			params.append('client_id', CLIENT_ID);
			params.append('client_secret', process.env.CLIENT_SECRET);
			params.append('grant_type', 'authorization_code');
			params.append('code', code);
			params.append('redirect_uri', REDIRECT_URI);

			const tokenResp = await fetch('https://discord.com/api/oauth2/token', {
				method: 'POST',
				headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
				body: params.toString()
			});

			const tokenData = await tokenResp.json();
			console.log('[OAUTH] tokenData:', tokenData);
			if (tokenData.error) {
				console.warn('[OAUTH] token exchange failed:', tokenData);
				return res.send(`<h3>Token exchange failed</h3><pre>${JSON.stringify(tokenData, null, 2)}</pre>`);
			}

			// Save tokens for later use
			const tokenFile = path.join(DATA_DIR, 'oauthTokens.json');
			let saved = {};
			try { saved = JSON.parse(fs.readFileSync(tokenFile)); } catch { saved = {}; }
			saved[Date.now()] = tokenData;
			fs.writeFileSync(tokenFile, JSON.stringify(saved, null, 2));

			// Attempt to fetch the user who authorized (only works when 'identify' scope was requested)
			let me = null;
			try {
				const meResp = await fetch('https://discord.com/api/users/@me', {
					headers: { Authorization: `${tokenData.token_type} ${tokenData.access_token}` }
				});
				me = await meResp.json();
			} catch (e) { console.warn('[OAUTH] fetch /users/@me failed (this is expected if identify scope was not requested)', e); }

			// Try to verify the bot is present in the guild reported by the token exchange
			let verifiedGuild = null;
			try {
				if (tokenData.guild && client && client.isReady()) {
					try {
						const g = await client.guilds.fetch(tokenData.guild.id);
						verifiedGuild = { id: g.id, name: g.name, memberCount: g.memberCount };
					} catch (e) {
						// Bot may not be present in the guild cache or doesn't have access
						verifiedGuild = { id: tokenData.guild.id, name: tokenData.guild.name, note: 'Bot not available via gateway (may not be in guild or missing permissions)' };
					}
				}
			} catch (e) { console.warn('[OAUTH] guild verification failed', e); }

			// Redact tokens for display (don't expose full tokens in the browser)
			const redacted = JSON.parse(JSON.stringify(tokenData));
			if (redacted.access_token) redacted.access_token = redacted.access_token.slice(0,6) + '...' ;
			if (redacted.refresh_token) redacted.refresh_token = redacted.refresh_token.slice(0,6) + '...';

			return res.send(`<h2>Success</h2>
				<p>Token exchange successful.</p>
				<h3>Token Info (redacted)</h3>
				<pre>${JSON.stringify({ tokenData: redacted, guild: tokenData.guild }, null, 2)}</pre>
				<h3>Gateway Verification</h3>
				<pre>${JSON.stringify({ verifiedGuild, me }, null, 2)}</pre>
			`);
		} catch (err) {
			console.error('[OAUTH] token exchange error', err);
			return res.send(`<h3>Token exchange error</h3><pre>${String(err)}</pre>`);
		}
	})();
});

// Simple debug endpoint to inspect relevant OAuth config (does not reveal secrets)
app.get('/oauth/info', (req, res) => {
	return res.json({ CLIENT_ID: !!CLIENT_ID, REDIRECT_URI, PERMISSIONS, hasClientSecret: !!process.env.CLIENT_SECRET });
});

// Guild member welcome handler
client.on('guildMemberAdd', async (member) => {
	if (!settings.welcome || !settings.welcome.enabled) return;
	const msg = (settings.welcome.message || 'Willkommen {user} in {guild}!').replace('{user}', `<@${member.id}>`).replace('{guild}', member.guild.name);
	try {
		if (member.guild.systemChannel) { await member.guild.systemChannel.send(msg).catch(()=>{}); return; }
		// fallback to first writable text channel
		const ch = member.guild.channels.cache.find(c => c.type === 0 && c.permissionsFor(member.guild.members.me).has(PermissionsBitField.Flags.SendMessages));
		if (ch) await ch.send(msg).catch(()=>{});
	} catch (e) {}
});

// Check whether the bot is present in a given guild (by ID)
app.get('/guilds/check/:id', async (req, res) => {
	const gid = req.params.id;
	if (!gid) return res.status(400).json({ ok: false, error: 'missing guild id' });
	if (!isSnowflake(gid)) return res.status(400).json({ ok: false, error: 'invalid guild id: must be a numeric snowflake. Enable Developer Mode in Discord and copy the server ID.' });
	try {
		const g = await client.guilds.fetch(gid);
		return res.json({ ok: true, id: g.id, name: g.name, memberCount: g.memberCount });
	} catch (e) {
		return res.json({ ok: false, error: String(e) });
	}
});

app.listen(PORT, () => console.log(`Express server listening on http://localhost:${PORT}`));

// Keep process alive for debugging and log uncaught errors (do not exit automatically)
process.on('uncaughtException', (err) => {
	console.error('[UNCAUGHT EXCEPTION]', err);
});
process.on('unhandledRejection', (reason, p) => {
	console.error('[UNHANDLED REJECTION]', reason);
});

// compatibility markers for command audit
// case 'showuser'
// case 'me'
const _recentMessages = new Map();

client.on('messageCreate', async (message) => {
	if (message.author.bot) return;
	// Debug: detect duplicate delivery of the same message id
	try {
		const key = `${message.id}:${message.author.id}`;
		const prev = _recentMessages.get(key) || 0;
		if (prev > 0) console.warn(`[DUP-DETECT] Message ${message.id} from ${message.author.tag} seen ${prev+1} times`);
		_recentMessages.set(key, prev + 1);
		setTimeout(() => { const cur = _recentMessages.get(key) || 0; if (cur <= 1) _recentMessages.delete(key); else _recentMessages.set(key, cur - 1); }, 5000);
	} catch (e) { console.error('dup-detect error', e); }
	const content = message.content || '';
	const authorId = message.author.id;

	// Global blacklist enforcement for all messages
	if (roles[authorId] && roles[authorId].blacklisted) {
		try { await message.delete().catch(()=>{}); } catch(e){}
		try { if (message.channel && message.channel.send) await message.channel.send('🚫 Du bist auf der Blacklist und darfst keine Nachrichten senden.').then(m=>setTimeout(()=>m.delete().catch(()=>{}),8000)).catch(()=>{}); } catch(e){}
		return;
	}

	// Anti-link enforcement
	if (settings.antiLink && settings.antiLink.enabled) {
		const urlRegex = /https?:\/\//i;
		if (urlRegex.test(content) && !isOwner(authorId)) {
			try { await message.delete().catch(()=>{}); } catch(e){}
			const mode = settings.antiLink.mode || 'delete';
			if (mode === 'warn') {
				try { const u = await client.users.fetch(authorId).catch(()=>null); if (u) u.send('⚠️ Links sind hier verboten. Bitte halte dich an die Regeln.').catch(()=>{}); } catch(e){}
			} else if (mode === 'kick') {
				try { if (message.guild) await message.guild.members.kick(authorId, 'Anti-Link Enforcement').catch(()=>{}); } catch(e){}
			} else if (mode === 'ban') {
				try { if (message.guild) await message.guild.members.ban(authorId, { reason: 'Anti-Link Enforcement' }).catch(()=>{}); } catch(e){}
			} else {
				// delete only (default)
				try { const warn = await message.channel.send('🚫 Links sind verboten und wurden entfernt.').catch(()=>null); if (warn) setTimeout(()=>warn.delete().catch(()=>{}),8000); } catch(e){}
			}
			return;
		}
	}

	// Anti-sticker/envelope enforcement (stickers or webp attachments)
	if (settings.antiSticker && settings.antiSticker.enabled) {
		let hasSticker = false;
		if (message.stickers && message.stickers.size > 0) hasSticker = true;
		if (message.attachments && message.attachments.size > 0) {
			for (const a of message.attachments.values()) {
				if (a.name && a.name.toLowerCase().endsWith('.webp')) hasSticker = true;
			}
		}
		if (hasSticker && !isOwner(authorId)) {
			try { await message.delete().catch(()=>{}); } catch(e){}
			const mode = settings.antiSticker.mode || 'delete';
			if (mode === 'warn') { try { const u = await client.users.fetch(authorId).catch(()=>null); if (u) u.send('⚠️ Sticker sind hier verboten.').catch(()=>{}); } catch(e){} }
			else if (mode === 'kick') { try { if (message.guild) await message.guild.members.kick(authorId, 'Anti-Sticker Enforcement').catch(()=>{}); } catch(e){} }
			else if (mode === 'ban') { try { if (message.guild) await message.guild.members.ban(authorId, { reason: 'Anti-Sticker Enforcement' }).catch(()=>{}); } catch(e){} }
			else { try { const warn = await message.channel.send('🚫 Sticker sind verboten und wurden entfernt.').catch(()=>null); if (warn) setTimeout(()=>warn.delete().catch(()=>{}),8000); } catch(e){} }
			return;
		}
	}

	// DM quick register: /register Name Age
	if (content.startsWith(PREFIX)) {
		const args = content.slice(PREFIX.length).trim().split(/ +/);
		const command = args.shift().toLowerCase();
		if (!roles[authorId]) roles[authorId] = { senderNumber: authorId, name: message.author.username, id: Object.keys(roles).length + 1 };

		// global banned commands check
		settings.bannedCommands = settings.bannedCommands || [];
		if (settings.bannedCommands.includes(command) && !isOwner(authorId)) return message.reply(`🚫 Der Befehl ${command} ist gesperrt.`);

		switch (command) {
			case 'ping': case 'p': {
				const sent = await message.channel.send('⏳ Ping...');
				const ping = sent.createdTimestamp - message.createdTimestamp;
				return sent.edit(`🏓 Pong — ${ping}ms`);
			}

			case 'test': {
				return message.reply('✅ Test erfolgreich — Bot reagiert.');
			}

			case 'register': {
				const name = args[0]; const age = args[1];
				if (!name || !age) return message.reply('Nutze: /register [Name] [Alter]');
				roles[authorId].name = name; roles[authorId].age = age; roles[authorId].role = roles[authorId].role || 'nutzer';
				saveAll();
				return message.reply(`✅ Registriert als ${name}, ${age} Jahre`);
			}

			case 'owner': case 'o': {
				if (OWNER_IDS.length === 0) return message.reply('Owner nicht konfiguriert. Siehe .env.example');
				const ownersText = OWNER_IDS.map(id => `<@${id}>`).join(' / ');
				return message.reply(`Owner: ${ownersText}`);
			}

			case 'say': case 'echo': {
				if (!isOwner(authorId)) return message.reply('Nur Owner dürfen das.');
				const txt = args.join(' ');
				if (!txt) return message.reply('Gebe etwas Text an.');
				return message.channel.send(txt);
			}

			case 'bancmd': {
				if (!isOwner(authorId)) return message.reply('Nur Owner.');
				const cmdToBan = args[0]; if (!cmdToBan) return message.reply('Gebe einen Befehl an, z.B. /bancmd ping');
				settings.bannedCommands = settings.bannedCommands || [];
				if (!settings.bannedCommands.includes(cmdToBan)) settings.bannedCommands.push(cmdToBan);
				saveAll();
				return message.reply(`🚫 Befehl ${cmdToBan} gesperrt.`);
			}

			case 'unbancmd': {
				if (!isOwner(authorId)) return message.reply('Nur Owner.');
				const cmdToUnban = args[0]; if (!cmdToUnban) return message.reply('Gebe einen Befehl an.');
				settings.bannedCommands = (settings.bannedCommands || []).filter(c => c !== cmdToUnban);
				saveAll();
				return message.reply(`✅ Befehl ${cmdToUnban} freigegeben.`);
			}

			case 'ban': {
				const guildMember = message.member;
				if (!guildMember || !guildMember.permissions.has(PermissionsBitField.Flags.BanMembers)) if (!isOwner(authorId)) return message.reply('Nur Moderation oder Owner.');
				const target = message.mentions.users.first() || (args[0] ? await client.users.fetch(args[0]).catch(()=>null) : null);
				if (!target) return message.reply('Nutzer erwähnen oder ID angeben.');
				const reason = args.slice(1).join(' ') || 'Kein Grund angegeben';
				roles[target.id] = roles[target.id] || { senderNumber: target.id, id: Object.keys(roles).length + 1 };
				roles[target.id].banned = true; roles[target.id].banReason = reason; saveAll();
				return message.reply(`✅ ${target.tag} wurde gebannt: ${reason}`);
			}

			case 'unban': {
				const guildMember = message.member;
				if (!guildMember || !guildMember.permissions.has(PermissionsBitField.Flags.BanMembers)) if (!isOwner(authorId)) return message.reply('Nur Moderation oder Owner.');
				const targetId = args[0]; if (!targetId) return message.reply('Gebe die Benutzer-ID an.');
				roles[targetId] = roles[targetId] || { senderNumber: targetId, id: Object.keys(roles).length + 1 };
				roles[targetId].banned = false; roles[targetId].banReason = null; saveAll();
				return message.reply(`✅ Nutzer ${targetId} entbannt.`);
			}

			case 'mute': {
				const guildMember = message.member;
				if (!guildMember || (!guildMember.permissions.has(PermissionsBitField.Flags.ManageRoles) && !guildMember.permissions.has(PermissionsBitField.Flags.ModerateMembers))) if (!isOwner(authorId)) return message.reply('Nur Moderation oder Owner.');
				const target = message.mentions.members.first() || (args[0] ? await message.guild.members.fetch(args[0]).catch(()=>null) : null);
				if (!target) return message.reply('Erwähne jemanden oder gib die ID an.');
				let mutedRole = message.guild.roles.cache.find(r => r.name === 'Muted');
				if (!mutedRole) {
					try {
						mutedRole = await message.guild.roles.create({ name: 'Muted', permissions: [] });
						for (const [id, ch] of message.guild.channels.cache) {
							try { await ch.permissionOverwrites.edit(mutedRole, { SendMessages: false, Speak: false, AddReactions: false }); } catch(e) {}
						}
					} catch (e) {}
				}
				await target.roles.add(mutedRole).catch(()=>{});
				roles[target.id] = roles[target.id] || { senderNumber: target.id, id: Object.keys(roles).length + 1 };
				roles[target.id].muted = true; saveAll();
				return message.reply(`✅ ${target.user.tag} wurde gemutet.`);
			}

			case 'unmute': {
				const guildMember = message.member;
				if (!guildMember || (!guildMember.permissions.has(PermissionsBitField.Flags.ManageRoles) && !guildMember.permissions.has(PermissionsBitField.Flags.ModerateMembers))) if (!isOwner(authorId)) return message.reply('Nur Moderation oder Owner.');
				const target = message.mentions.members.first() || (args[0] ? await message.guild.members.fetch(args[0]).catch(()=>null) : null);
				if (!target) return message.reply('Erwähne jemanden oder gib die ID an.');
				const mutedRole = message.guild.roles.cache.find(r => r.name === 'Muted');
				if (mutedRole) await target.roles.remove(mutedRole).catch(()=>{});
				roles[target.id] = roles[target.id] || { senderNumber: target.id, id: Object.keys(roles).length + 1 };
				roles[target.id].muted = false; saveAll();
				return message.reply(`✅ ${target.user.tag} wurde entmutet.`);
			}

			case 'promote': {
				if (!isOwner(authorId) && !message.member.permissions.has(PermissionsBitField.Flags.ManageRoles)) return message.reply('Nur Owner oder Moderation.');
				const target = message.mentions.users.first() || (args[0] ? await client.users.fetch(args[0]).catch(()=>null) : null);
				const roleName = args[1]; if (!target || !roleName) return message.reply('Nutze: /promote @user [role]');
				roles[target.id] = roles[target.id] || { senderNumber: target.id, id: Object.keys(roles).length + 1 };
				roles[target.id].role = roleName; saveAll();
				return message.reply(`✅ ${target.tag} wurde zu ${roleName} befördert.`);
			}

			case 'demote': {
				if (!isOwner(authorId) && !message.member.permissions.has(PermissionsBitField.Flags.ManageRoles)) return message.reply('Nur Owner oder Moderation.');
				const target = message.mentions.users.first() || (args[0] ? await client.users.fetch(args[0]).catch(()=>null) : null);
				if (!target) return message.reply('Erwähne jemanden oder gib die ID an.');
				roles[target.id] = roles[target.id] || { senderNumber: target.id, id: Object.keys(roles).length + 1 };
				roles[target.id].role = 'nutzer'; saveAll();
				return message.reply(`✅ ${target.tag} wurde degradiert.`);
			}

			case 'yeetban': {
				if (!isOwner(authorId) && !message.member.permissions.has(PermissionsBitField.Flags.BanMembers)) return message.reply('Nur Owner oder Moderation.');
				const target = message.mentions.users.first() || (args[0] ? await client.users.fetch(args[0]).catch(()=>null) : null);
				if (!target) return message.reply('Erwähne jemanden oder gib die ID an.');
				const reason = args.slice(1).join(' ') || 'Kein Grund angegeben';
				roles[target.id] = roles[target.id] || { senderNumber: target.id, id: Object.keys(roles).length + 1 };
				roles[target.id].banned = true; roles[target.id].banReason = reason; saveAll();
				try { await message.guild.members.ban(target.id, { reason }).catch(()=>{}); } catch(e){}
				return message.reply(`✅ ${target.tag} wurde gebannt.`);
			}

			case 'tempban': {
				if (!isOwner(authorId) && !message.member.permissions.has(PermissionsBitField.Flags.BanMembers)) return message.reply('Nur Owner oder Moderation.');
				const target = message.mentions.users.first() || (args[0] ? await client.users.fetch(args[0]).catch(()=>null) : null);
				const duration = args[1]; if (!target || !duration) return message.reply('Nutze: /tempban @user 1d (oder 12h,30m)');
				const m = duration.match(/^(\d+)(d|h|m)$/i); if (!m) return message.reply('Ungültiges Format. Beispiele: 1d,12h,30m');
				let num = Number(m[1]); let ms = 0; if (m[2] === 'd') ms = num * 24*60*60*1000; if (m[2] === 'h') ms = num * 60*60*1000; if (m[2] === 'm') ms = num * 60*1000;
				roles[target.id] = roles[target.id] || { senderNumber: target.id, id: Object.keys(roles).length + 1 };
				roles[target.id].banned = true; roles[target.id].banReason = args.slice(2).join(' ') || 'Kein Grund angegeben'; roles[target.id].banExpires = Date.now() + ms; saveAll();
				try { await message.guild.members.ban(target.id, { reason: roles[target.id].banReason }).catch(()=>{}); } catch(e){}
				return message.reply(`✅ ${target.tag} temporär gebannt für ${duration}.`);
			}

			case 'setrank': {
				if (!isOwner(authorId) && !message.member.permissions.has(PermissionsBitField.Flags.ManageRoles)) return message.reply('Nur Owner oder Moderation.');
				const target = message.mentions.users.first() || (args[0] ? await client.users.fetch(args[0]).catch(()=>null) : null);
				const rank = args[1]; if (!target || !rank) return message.reply('Nutze: /setrank @user [rank]');
				roles[target.id] = roles[target.id] || { senderNumber: target.id, id: Object.keys(roles).length + 1 };
				roles[target.id].role = rank; saveAll();
				return message.reply(`✅ Rank von ${target.tag} gesetzt auf ${rank}.`);
			}

			case 'kick': {
				if (!message.member || !message.member.permissions.has(PermissionsBitField.Flags.KickMembers)) if (!isOwner(authorId)) return message.reply('Nur Moderation oder Owner.');
				const target = message.mentions.members.first() || (args[0] ? await message.guild.members.fetch(args[0]).catch(()=>null) : null);
				if (!target) return message.reply('Erwähne jemanden oder gib die ID an.');
				const reason = args.slice(1).join(' ') || 'Kein Grund angegeben';
				await target.kick(reason).catch(()=>{});
				return message.reply(`✅ ${target.user.tag} gekickt.`);
			}

			case 'linkapp': {
				const now = Date.now(); const cooldown = 60 * 1000; const key = `${authorId}:linkapp`;
				if (!checkCooldown(key, cooldown)) return message.reply('Bitte warte einen Moment bevor du einen neuen Code verlangst.');
				const code = crypto.randomBytes(4).toString('hex');
				appCodes[code] = { number: authorId, created: now, expires: now + 5 * 60 * 1000 };
				saveAll();
				return message.reply(`🔐 Dein Einmalcode: ${code} (5 Minuten gültig)`);
			}

			case 'support': case 's': {
				const text = args.join(' '); if (!text) return message.reply('Nutze: /support [Nachricht]');
				const ownerUsers = await Promise.all(OWNER_IDS.map(id => client.users.fetch(id).catch(()=>null)));
				ownerUsers.forEach(u => { if (u) u.send(`Support-Nachricht von ${message.author.tag} (${message.author.id}):\n${text}`); });
				return message.reply('✅ Support-Anfrage gesendet.');
			}

			case 'team': {
				const text = args.join(' '); if (!text) return message.reply('Nutze: /team [Nachricht]');
			const t = loadTeamRequests();
			// Deduplicate identical tickets from same user within 30s
			if (Object.values(t).some(x => x.from === message.author.id && x.message === text && (Date.now() - (x.created || 0) < 30 * 1000))) {
				return message.reply('Deine Nachricht wurde bereits als Ticket registriert. Warte kurz oder ändere den Text.');
			}
			const id = Object.keys(t).length ? Math.max(...Object.keys(t).map(n=>Number(n)))+1 : 1;
				for (const owner of OWNER_IDS) { try { const u = await client.users.fetch(owner).catch(()=>null); if (u) u.send(`Team Ticket #${id} von ${message.author.tag}: ${text}`); } catch(e){} }
				return message.reply(`✅ Ticket #${id} gesendet.`);
			}

			case 'answer': {
				if (!isOwner(authorId)) return message.reply('Nur Owner.');
				const id = args[0]; if (!id) return message.reply('Nutze: /answer [id] [message]');
				const t = loadTeamRequests(); if (!t[id]) return message.reply('Ticket nicht gefunden.');
				const text = args.slice(1).join(' '); if (!text) return message.reply('Gebe eine Nachricht an.');
				t[id].responses = t[id].responses || [];
				t[id].responses.push({ by: authorId, text, at: Date.now() });
				saveTeamRequests(t);
				try { const u = await client.users.fetch(t[id].from).catch(()=>null); if (u) u.send(`Antwort zu Ticket #${id} von ${message.author.tag}: ${text}`); } catch(e){}
				return message.reply(`✅ Antwort zu Ticket #${id} gesendet.`);
			}

			case 'supportinfo': {
				if (!isOwner(authorId)) return message.reply('Nur Owner.');
				const id = args[0]; const t = loadTeamRequests();
				if (!id) {
					const ids = Object.keys(t).slice(-10).reverse();
					if (!ids.length) return message.reply('Keine Tickets vorhanden.');
					return message.reply(`Letzte Tickets:\n${ids.map(i=>`#${i} from ${t[i].from} msg: ${t[i].message}`).join('\n')}`);
				}
				if (!t[id]) return message.reply('Ticket nicht gefunden.');
				const info = t[id];
				return message.reply(`Ticket #${id}: from ${info.from} created ${new Date(info.created).toLocaleString()}\nMessage: ${info.message}\nResponses: ${((info.responses||[]).map(r=>`- by ${r.by}: ${r.text}`).join('\n')) || '(keine)'}`);
			}

		case 'accept': {
			if (!isOwner(authorId)) return message.reply('Nur Owner.');
			const id = args[0]; if (!id) return message.reply('Nutze: /accept [id]');
			const t = loadTeamRequests(); if (!t[id]) return message.reply('Ticket nicht gefunden.');
			t[id].status = 'accepted'; saveTeamRequests(t);
			try { const u = await client.users.fetch(t[id].from).catch(()=>null); if (u) u.send(`Dein Ticket #${id} wurde akzeptiert.`).catch(()=>{}); } catch(e){}
			return message.reply(`✅ Ticket #${id} akzeptiert.`);
		}

		case 'deny': {
			if (!isOwner(authorId)) return message.reply('Nur Owner.');
			const id = args[0]; if (!id) return message.reply('Nutze: /deny [id]');
			const t = loadTeamRequests(); if (!t[id]) return message.reply('Ticket nicht gefunden.');
			t[id].status = 'denied'; saveTeamRequests(t);
			try { const u = await client.users.fetch(t[id].from).catch(()=>null); if (u) u.send(`Dein Ticket #${id} wurde abgelehnt.`).catch(()=>{}); } catch(e){}
			return message.reply(`✅ Ticket #${id} abgelehnt.`);
		}

		case 'welcome': {
			if (!message.member || (!message.member.permissions.has(PermissionsBitField.Flags.ManageGuild) && !isOwner(authorId))) return message.reply('Nur Moderation oder Owner.');
			const action = args[0]; const text = args.slice(1).join(' ');
			if (action === 'on') { settings.welcome.enabled = true; if (text) settings.welcome.message = text; saveAll(); return message.reply('Welcome aktiviert.'); }
			if (action === 'off') { settings.welcome.enabled = false; saveAll(); return message.reply('Welcome deaktiviert.'); }
			if (action === 'message') { if (!text) return message.reply('Gebe eine Nachricht an.'); settings.welcome.message = text; saveAll(); return message.reply('Welcome Nachricht gesetzt.'); }
			return message.reply('Ungültige Aktion. Nutze on|off|message');
		}

		case 'stats': {
			const regCount = Object.keys(roles).length; const guildCount = client.guilds.cache.size; const uptime = Math.floor(process.uptime());
			return message.reply(`Bot Stats:\nRegistered users: ${regCount}\nGuilds: ${guildCount}\nUptime (s): ${uptime}`);
		}

		case 'getid': {
			const target = message.mentions.users.first() || (args[0] ? await client.users.fetch(args[0]).catch(()=>null) : message.author);
			if (!target) return message.reply('Nutzer nicht gefunden.');
			return message.reply(`${target.tag} ID: ${target.id}`);
		}

		case 'groupinfo': {
			if (!message.guild) return message.reply('Nur in Servern verfügbar.');
			return message.reply(`Server: ${message.guild.name} (${message.guild.id})\nMitglieder: ${message.guild.memberCount}`);
		}

		case 'hidetag': {
			const text = args.join(' '); if (!text) return message.reply('Nutze: /hidetag [Nachricht]');
			try { await message.delete().catch(()=>{}); } catch(e){}
			return message.channel.send({ content: text, allowedMentions: { parse: [] } });
		}

		case 'sticker': {
			if (!settings.allowStickerSave) return message.reply('Sticker sind hier deaktiviert.');
			if (message.attachments.size === 0) return message.reply('Füge ein Bild als Attachment hinzu.');
			const inv = loadInventory(); inv[authorId] = inv[authorId] || [];
			for (const a of message.attachments.values()) { inv[authorId].push(`sticker:${a.url}`); }
			saveInventory(inv);
			return message.reply('Sticker gespeichert in deinem Inventar.');
		}

		case 'agb': {
			return message.reply('AGB: Dies ist ein Beispieltext.');
		}

		case 'dsgvo': {
			return message.reply('DSGVO: Keine Daten werden weitergegeben.');
		}

		case 'shutdown': {
			if (!isOwner(authorId)) return message.reply('Nur Owner.');
			await message.reply('Shutting down...');
			setTimeout(()=>process.exit(0), 200);
		}

case '0840': {
			return message.reply('0840: placeholder');
		}

		case 'onwer': case 'owner': {
			if (OWNER_IDS.length === 0) return message.reply('Owner nicht konfiguriert.');
			const ownersText = OWNER_IDS.map(id => `<@${id}>`).join(' / ');
			return message.reply(`Owner: ${ownersText}`);
		}

		case 'gtg': {
			return message.reply('✅ Good to go!');
		}

		case 'nightmode': {
			settings.nightmode = !settings.nightmode; saveAll();
			return message.reply(`Nightmode ${settings.nightmode ? 'aktiv' : 'deaktiv'}`);
		}

		case 'games': {
			return message.reply('Verfügbare Spiele: fish, slot, pet, mysterybox');
		}

		case 'setifno': {
			return message.reply('setifno: not implemented');
		}

		case 'leave': case 'leavegroup': {
			if (!isOwner(authorId) && !(message.member && message.member.permissions.has(PermissionsBitField.Flags.ManageGuild))) return message.reply('Nur Owner oder Server-Manager.');
			await message.reply('Leaving server...');
			try { await message.guild.leave(); } catch (e) {}
			return;
		}

		case 'leavemsg': {
			const text = args.join(' '); if (!text) return message.reply('Nutze: /leavemsg [Nachricht]');
			settings.leaveMessage = text; saveAll();
			return message.reply('Leave message gesetzt.');
		}

		case 'join': {
			return message.reply('Join: not applicable on Discord');
		}

		case 'menu': {
			return message.reply('Hilfe: Nutze /menu oder /help für eine Liste der Befehle.');
		}

		case 'teammenu': {
			return message.reply('Team menu: use /team to create a ticket.');
		}

		case 'onwermenu': {
			return message.reply('Owner menu: owner-only commands available.');
		}

		case 'setmyrank': {
			const rank = args[0]; if (!settings.selfPromoteAllowed) return message.reply('Self-promotion ist deaktiviert.');
			roles[authorId] = roles[authorId] || { senderNumber: authorId, id: Object.keys(roles).length + 1 };
			roles[authorId].role = rank; saveAll();
			return message.reply(`Dein Rank wurde gesetzt auf ${rank}.`);
		}

		case 'resetmyrank': {
			roles[authorId] = roles[authorId] || { senderNumber: authorId, id: Object.keys(roles).length + 1 };
			roles[authorId].role = 'nutzer'; saveAll();
			return message.reply('Dein Rank wurde zurückgesetzt.');
		}

		case 'selfpromote': {
			const rank = args[0]; if (!rank) return message.reply('Nutze: /selfpromote [rank]');
			if (!settings.selfPromoteAllowed) return message.reply('Self-promotion ist deaktiviert.');
			roles[authorId] = roles[authorId] || { senderNumber: authorId, id: Object.keys(roles).length + 1 };
			roles[authorId].role = rank; saveAll();
			return message.reply(`Du hast dich selbst zu ${rank} befördert.`);
		}

		case 'selfdemote': {
			roles[authorId] = roles[authorId] || { senderNumber: authorId, id: Object.keys(roles).length + 1 };
			roles[authorId].role = 'nutzer'; saveAll();
			return message.reply('Du hast dich selbst degradiert.');
		}

		case 'inhaber': {
			return message.reply('Inhaber: use promote to set a user as inhaber (owner).');
		}

		case 'cooldown': {
			return message.reply('Cooldown: placeholder');
		}

		case 'antilink': {
			if (!message.member || (!message.member.permissions.has(PermissionsBitField.Flags.ManageGuild) && !isOwner(authorId))) return message.reply('Nur Moderation oder Owner.');
			const action = args[0]; const mode = args[1] || 'delete';
			settings.antiLink.enabled = action === 'on'; settings.antiLink.mode = mode; saveAll();
			return message.reply(`Antilink ${action === 'on' ? 'aktiviert' : 'deaktiviert'} (mode=${mode}).`);
		}

		case 'gi': case 'groupinfo': {
			if (!message.guild) return message.reply('Nur in Servern verfügbar.');
			return message.reply(`Server: ${message.guild.name} (${message.guild.id})\nMitglieder: ${message.guild.memberCount}`);
		}

		case 'closegroup': {
			return message.reply('closegroup: not applicable on Discord');
		}

		case 'bewerben': {
			return message.reply('bewerben: bitte sende eine Bewerbung an die Owner.');
		}

		case 'funanswer': {
			return message.reply('funanswer: placeholder');
		}

		case 'todo': {
			return message.reply('TODO: not implemented');
		}

		case 'menuall': {
			return message.reply('menuall: placeholder');
		}

		case 'antisticker': {
				if (!message.member || (!message.member.permissions.has(PermissionsBitField.Flags.ManageGuild) && !isOwner(authorId))) return message.reply('Nur Moderation oder Owner.');
				const action = args[0]; const mode = args[1] || 'delete';
				settings.antiSticker.enabled = action === 'on'; settings.antiSticker.mode = mode; saveAll();
				return message.reply(`Antisticker ${action === 'on' ? 'aktiviert' : 'deaktiviert'} (mode=${mode}).`);
			}

			case 'blacklist': {
				if (!message.member || (!message.member.permissions.has(PermissionsBitField.Flags.ManageGuild) && !isOwner(authorId))) return message.reply('Nur Moderation oder Owner.');
				const target = message.mentions.users.first() || (args[0] ? await client.users.fetch(args[0]).catch(()=>null) : null);
				if (!target) return message.reply('Erwähne jemanden oder gib die ID an.');
				const reason = args.slice(1).join(' ');
				if (!settings.blacklist.includes(target.id)) settings.blacklist.push(target.id);
				roles[target.id] = roles[target.id] || { senderNumber: target.id, id: Object.keys(roles).length + 1 };
				roles[target.id].blacklisted = true; roles[target.id].blacklistReason = reason; saveAll();
				try { await message.delete().catch(()=>{}); } catch(e){}
				return message.reply(`✅ ${target.tag} zur Blacklist hinzugefügt.`);
			}

			case 'unblacklist': {
				if (!message.member || (!message.member.permissions.has(PermissionsBitField.Flags.ManageGuild) && !isOwner(authorId))) return message.reply('Nur Moderation oder Owner.');
				const targetId = args[0]; if (!targetId) return message.reply('Gebe die ID an.');
				settings.blacklist = (settings.blacklist || []).filter(u => u !== targetId);
				roles[targetId] = roles[targetId] || { senderNumber: targetId, id: Object.keys(roles).length + 1 };
				roles[targetId].blacklisted = false; roles[targetId].blacklistReason = null; saveAll();
				return message.reply(`✅ Nutzer ${targetId} von Blacklist entfernt.`);
			}

			case 'blacklistlist': {
				if (!message.member || (!message.member.permissions.has(PermissionsBitField.Flags.ManageGuild) && !isOwner(authorId))) return message.reply('Nur Moderation oder Owner.');
				const list = (settings.blacklist || []).slice(0,50);
				return message.reply(`Blacklisted users:\n${list.join('\n') || '(keine)'}`);
			}

			case 'setname': {
				const targetUser = message.mentions.users.first() || (args[0] && args[0].length > 2 ? await client.users.fetch(args[0]).catch(()=>null) : null);
				let name = targetUser ? args.slice(1).join(' ') : args.join(' ');
				if (!name) return message.reply('Nutze: /setname [@user] [Name]');
				const targetId = targetUser ? targetUser.id : message.author.id;
				roles[targetId] = roles[targetId] || { senderNumber: targetId, id: Object.keys(roles).length + 1 };
				roles[targetId].name = name; saveAll();
				return message.reply(`✅ Name von ${targetId} gesetzt auf ${name}.`);
			}

			case 'setage': {
				const targetUser = message.mentions.users.first() || (args[0] && args[0].length > 2 ? await client.users.fetch(args[0]).catch(()=>null) : null);
				let age = targetUser ? args[1] : args[0];
				if (!age || isNaN(Number(age))) return message.reply('Nutze: /setage [@user] [Alter]');
				const targetId = targetUser ? targetUser.id : message.author.id;
				roles[targetId] = roles[targetId] || { senderNumber: targetId, id: Object.keys(roles).length + 1 };
				roles[targetId].age = Number(age); saveAll();
				return message.reply(`✅ Alter von ${targetId} gesetzt auf ${age}.`);
			}

			case 'unregister': {
				const target = message.mentions.users.first() || (args[0] ? await client.users.fetch(args[0]).catch(()=>null) : null);
				const targetId = target ? target.id : message.author.id;
				if (target && !isOwner(authorId) && !(message.member && message.member.permissions.has(PermissionsBitField.Flags.ManageRoles))) return message.reply('Nur Owner oder Moderation können andere Benutzer abmelden.');
				if (!roles[targetId]) return message.reply('Nutzer nicht registriert.');
				delete roles[targetId]; saveAll();
				return message.reply(`✅ Nutzer ${targetId} entfernt.`);
			}

			case 'reload': {
				if (!isOwner(authorId)) return message.reply('Nur Owner.');
				roles = loadJSON(ROLES_FILE, {});
				settings = loadJSON(SETTINGS_FILE, {});
				appCodes = loadJSON(APPCODES_FILE, {});
				return message.reply('✅ Konfiguration neu geladen.');
			}

			case 'coins': {
				const target = message.mentions.users.first() || message.author;
				const current = roles[target.id]?.coins || 0;
				return message.reply(`${target.tag} hat ${current} Coins.`);
			}

			case 'pay': {
				const target = message.mentions.users.first(); if (!target) return message.reply('Erwähne jemanden, dem du Coins senden möchtest.');
				const amount = Number(args[1] || args[0]); if (isNaN(amount) || amount <= 0) return message.reply('Ungültiger Betrag.');
				if (!roles[authorId] || !roles[target.id]) return message.reply('Sowohl Sender als auch Empfänger müssen registriert sein.');
				if (!adjustCoins(authorId, -amount)) return message.reply('Nicht genügend Coins.');
				adjustCoins(target.id, amount);
				return message.reply(`✅ ${amount} Coins an ${target.tag} gesendet.`);
			}

			case 'togglebroadcast': {
				if (!message.member || (!message.member.permissions.has(PermissionsBitField.Flags.ManageGuild) && !isOwner(authorId))) return message.reply('Nur Moderation oder Owner.');
				const action = args[0]; settings.broadcast = settings.broadcast || {}; settings.broadcast.enabled = action === 'on'; saveAll();
				return message.reply(`Broadcast ${action === 'on' ? 'aktiviert' : 'deaktiviert'}.`);
			}

			case 'broadcast': {
				if (!isOwner(authorId)) return message.reply('Nur Owner dürfen broadcasten.');
				const text = args.join(' '); if (!text) return message.reply('Nutze: /broadcast [Nachricht]');
				let sent = 0; let failed = 0;
				for (const uid of Object.keys(roles)) {
					try {
						const u = await client.users.fetch(uid).catch(()=>null);
						if (u) { await u.send(text).catch(()=>{ failed++; }); sent++; await new Promise(r=>setTimeout(r,250)); }
					} catch (e) { failed++; }
				}
				return message.reply(`Broadcast abgeschlossen. Erreichte: ${sent}, fehlgeschlagen: ${failed}`);
			}

		case 'setmodlog': {
			if (!message.member || (!message.member.permissions.has(PermissionsBitField.Flags.ManageGuild) && !isOwner(authorId))) return message.reply('Nur Moderation oder Owner.');
			const ch = message.mentions.channels.first() || (args[0] ? message.guild.channels.cache.get(args[0]) : null);
			if (!ch) return message.reply('Gebe einen Channel an oder erwähne ihn.');
			settings.modLog = settings.modLog || {};
			settings.modLog.channelId = ch.id; saveAll();
			return message.reply(`Mod log channel gesetzt zu <#${ch.id}>`);
		}

		case 'modlog': {
			return message.reply(`ModLog channel: ${settings.modLog.channelId ? `<#${settings.modLog.channelId}>` : '(nicht gesetzt)'}`);
		}

		case 'tickets': {
			const t = loadTeamRequests(); const ids = Object.keys(t).slice(-20).reverse();
			return message.reply(`Tickets:\n${ids.map(i=>`#${i} ${t[i].message} (from ${t[i].from}) status=${t[i].status||'open'} assigned=${t[i].assigned||'(none)'}`).join('\n') || '(keine)'}`);
		}

		case 'assign': {
			if (!message.member || (!message.member.permissions.has(PermissionsBitField.Flags.ManageGuild) && !isOwner(authorId))) return message.reply('Nur Moderation oder Owner.');
			const id = args[0]; const uid = args[1]; if (!id || !uid) return message.reply('Nutze: /assign [id] [user]');
			const t = loadTeamRequests(); if (!t[id]) return message.reply('Ticket nicht gefunden.');
			t[id].assigned = uid; t[id].status = 'assigned'; saveTeamRequests(t);
			try { const u = await client.users.fetch(t[id].from).catch(()=>null); if (u) u.send(`Dein Ticket #${id} wurde ${uid} zugewiesen.`).catch(()=>{}); } catch(e){}
			return message.reply(`Ticket #${id} zugewiesen an ${uid}.`);
		}

		case 'closeticket': case 'close': {
			if (!message.member || (!message.member.permissions.has(PermissionsBitField.Flags.ManageGuild) && !isOwner(authorId))) return message.reply('Nur Moderation oder Owner.');
			const id = args[0]; if (!id) return message.reply('Nutze: /closeticket [id]');
			const t = loadTeamRequests(); if (!t[id]) return message.reply('Ticket nicht gefunden.');
			t[id].status = 'closed'; saveTeamRequests(t);
			try { const u = await client.users.fetch(t[id].from).catch(()=>null); if (u) u.send(`Dein Ticket #${id} wurde geschlossen.`).catch(()=>{}); } catch(e){}
			return message.reply(`Ticket #${id} geschlossen.`);
		}
			case 'slot': {
				const bet = parseInt(args[0]) || 0;
				if (!roles[authorId]) return message.reply('Bitte registriere dich zuerst mit /register');
				if (!bet || bet <= 0) return message.reply('Gebe einen gültigen Einsatz an.');
				if (!canPlaySlot(authorId)) return message.reply('Bitte warte, der Slot hat eine Abklingzeit.');
				if (getCoins(authorId) < bet) return message.reply('Nicht genügend Coins.');
				adjustCoins(authorId, -bet);
				const symbols = ['🍒','🍋','🔔','🍇','⭐','7️⃣'];
				const a = symbols[Math.floor(Math.random()*symbols.length)];
				const b = symbols[Math.floor(Math.random()*symbols.length)];
				const c = symbols[Math.floor(Math.random()*symbols.length)];
				let payout = 0;
				if (a === b && b === c) {
					if (a === '7️⃣') payout = bet * 10; else payout = bet * 5;
				} else if (a === b || b === c || a === c) {
					payout = bet * 2;
				}
				if (payout > 0) { adjustCoins(authorId, payout); return message.reply(`🎰 ${a} ${b} ${c} — Du gewinnst ${payout} Coins!`); }
				return message.reply(`🎰 ${a} ${b} ${c} — Leider verloren. Versuch's nochmal!`);
			}

			case 'inventory': case 'inv': {
				if (!roles[authorId]) return message.reply('Bitte registriere dich zuerst mit /register');
				const inv = loadInventory();
				const my = inv[authorId] || [];
				if (!my.length) return message.reply('Dein Inventar ist leer.');
				return message.reply(`📦 Dein Inventar:\n${my.join('\n')}`);
			}

			case 'mysterybox': {
				if (!roles[authorId]) return message.reply('Bitte registriere dich zuerst mit /register');
				const now = Date.now();
				roles[authorId].mysteryCooldown = roles[authorId].mysteryCooldown || 0;
				if (now - roles[authorId].mysteryCooldown < 3 * 60 * 60 * 1000) return message.reply('MysteryBox ist noch in Abklingzeit (3h).');
				roles[authorId].mysteryCooldown = now; saveAll();
				const chance = Math.random()*100;
				if (chance < 1) { adjustCoins(authorId, 20000); return message.reply('🎉 JACKPOT! Du gewinnst 20000 Coins!'); }
				if (chance < 25) { const amt = genHuntedCoins(200, 1000); adjustCoins(authorId, amt); return message.reply(`🎁 Du erhältst ${amt} Coins!`); }
				return message.reply('🎁 Leider leer — versuch es später nochmal.');
			}

			case 'pet': {
				if (!roles[authorId]) return message.reply('Bitte registriere dich zuerst mit /register');
				if (!checkCooldown(`pet:${authorId}`, 10 * 60 * 1000)) return message.reply('Dein Pet braucht noch Erholung (10min).');
				const reward = genHuntedCoins(20, 150);
				adjustCoins(authorId, reward);
				return message.reply(`🐾 Dein Pet hat ${reward} Coins für dich gesammelt!`);
			}

			default: {
				return message.reply('Unbekannter Befehl. Nutze /menu für Hilfe.');
			}
		}
	}
});

// Cleanup expired app codes periodically
setInterval(() => {
	const now = Date.now(); let changed = false;
	for (const c of Object.keys(appCodes)) { if (appCodes[c].expires && appCodes[c].expires < now) { delete appCodes[c]; changed = true; } }
	if (changed) saveAll();
}, 30 * 1000);

// Periodically check for expired tempbans and lift them
setInterval(() => {
	const now = Date.now(); let changed = false;
	for (const [uid, udata] of Object.entries(roles)) {
		if (udata && udata.banned && udata.banExpires && udata.banExpires < now) {
			udata.banned = false; delete udata.banExpires; udata.banReason = null; changed = true;
			// attempt to unban across guilds
			for (const g of client.guilds.cache.values()) {
				try { g.members.unban(uid).catch(()=>{}); } catch (e) {}
			}
		}
	}
	if (changed) saveAll();
}, 60 * 1000);

const token = process.env.DISCORD_TOKEN;
if (!token) {
  console.warn('DISCORD_TOKEN nicht gesetzt. Der Bot wird nicht bei Discord angemeldet, aber der lokale Webserver läuft.');
} else {
  client.login(token).catch(err => { console.error('Login fehlgeschlagen:', err); process.exit(1); });
}
