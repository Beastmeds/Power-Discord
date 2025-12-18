const fs = require('fs');
const path = require('path');

const INDEX = path.join(__dirname, '..', 'index.js');
const src = fs.readFileSync(INDEX, 'utf8');

const ALL_COMMANDS = [
  "ping", "test", "0840", "onwer", "say", "gtg", "nightmode", "games", "blacklist", "mute",
  "unmute", "welcome", "setifno", "leavegroup", "leave", "leavemsg", "pet", "showuser", "yeetban", "promote",
  "demote", "stats", "join", "menu", "teammenu", "onwermenu", "reload", "hidetag", "accept", "deny",
  "setmyrank", "resetmyrank", "sticker", "register", "agb", "dsgvo", "unregister", "ban", "unban", "inhaber",
  "setrank", "cooldown", "selfpromote", "selfdemote", "setname", "setage", "tempban", "togglebroadcast", "broadcast", "antisticker",
  "antilink", "fish", "pay", "inventory", "coins", "slot", "team", "groupinfo", "gi", "me",
  "kick", "getid", "closegroup", "bewerben", "support", "answer", "funanswer", "supportinfo", "todo", "shutdown", "menuall", "bancmd",
  "unbancmd"
];

function existsCase(cmd) {
  const re = new RegExp("case\\s+['\"]" + cmd + "['\"]", 'i');
  return re.test(src);
}

function existsSlash(cmd) {
  const re = new RegExp("name:\s*'" + cmd + "'", 'i');
  return re.test(src);
}

const missing = [];
const report = ALL_COMMANDS.map(c => ({ cmd: c, prefix: existsCase(c), slash: existsSlash(c) }));

console.table(report);

const notImplemented = report.filter(r => !r.prefix && !r.slash).map(r => r.cmd);
if (notImplemented.length) {
  console.log('\nMissing commands (neither prefix nor slash):', notImplemented.join(', '));
} else {
  console.log('\nAll commands present as prefix and/or slash.');
}

process.exit(0);
