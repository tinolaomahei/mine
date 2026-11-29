// Makes the Discord server match server.mjs. Safe to run again: it finds what's
// already there by name and updates it instead of making duplicates.
//
//   node --env-file=.env setup.mjs            build or update the server
//   node --env-file=.env setup.mjs --github   also point the mine repo's webhooks at Discord (uses gh)
//   node --env-file=.env setup.mjs --prune    also delete channels that aren't in server.mjs
//
// .env holds DISCORD_TOKEN (the bot's token) and DISCORD_GUILD_ID (the server's id).

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as S from "./server.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const TOKEN = process.env.DISCORD_TOKEN;
const GUILD = process.env.DISCORD_GUILD_ID;
const FLAGS = new Set(process.argv.slice(2));
const API = "https://discord.com/api/v10";
const STATE_FILE = join(HERE, ".state.json");

if (!TOKEN || !GUILD) {
  console.error("Put DISCORD_TOKEN and DISCORD_GUILD_ID in .env first (see README.md).");
  process.exit(1);
}

const state = existsSync(STATE_FILE) ? JSON.parse(readFileSync(STATE_FILE, "utf8")) : {};
const saveState = () => writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
const warnings = [];
const say = (s) => console.log(s);
const warn = (s) => { warnings.push(s); console.log("  ! " + s); };

// ---- REST ------------------------------------------------------------------

async function api(method, path, body, { files, reason } = {}) {
  for (let attempt = 0; attempt < 6; attempt++) {
    const headers = { Authorization: `Bot ${TOKEN}`, "User-Agent": "DiscordBot (mine-community-setup, 1.0)" };
    if (reason) headers["X-Audit-Log-Reason"] = encodeURIComponent(reason);
    let payload;
    if (files) {
      payload = new FormData();
      payload.append("payload_json", JSON.stringify(body));
      files.forEach((f, i) => payload.append(`files[${i}]`, new Blob([readFileSync(join(HERE, f.path))], { type: "image/png" }), f.name));
    } else if (body !== undefined) {
      headers["Content-Type"] = "application/json";
      payload = JSON.stringify(body);
    }
    const res = await fetch(API + path, { method, headers, body: payload });
    if (res.status === 429) {
      const j = await res.json().catch(() => ({}));
      await new Promise((r) => setTimeout(r, Math.ceil((j.retry_after ?? 1) * 1000) + 100));
      continue;
    }
    if (res.status === 204) return null;
    const text = await res.text();
    const data = text ? JSON.parse(text) : null;
    if (!res.ok) {
      const err = new Error(`${method} ${path} → ${res.status} ${data?.message ?? text}`);
      err.status = res.status; err.data = data;
      throw err;
    }
    return data;
  }
  throw new Error(`${method} ${path} kept getting rate limited`);
}

const dataUri = (file) => "data:image/png;base64," + readFileSync(join(HERE, file)).toString("base64");

// ---- permissions -------------------------------------------------------------

const PERMS = {
  KICK_MEMBERS: 1n << 1n, BAN_MEMBERS: 1n << 2n, ADMINISTRATOR: 1n << 3n, ADD_REACTIONS: 1n << 6n,
  VIEW_AUDIT_LOG: 1n << 7n, VIEW_CHANNEL: 1n << 10n, SEND_MESSAGES: 1n << 11n, MANAGE_MESSAGES: 1n << 13n,
  MENTION_EVERYONE: 1n << 17n, MUTE_MEMBERS: 1n << 22n, MOVE_MEMBERS: 1n << 24n, MANAGE_NICKNAMES: 1n << 27n,
  MANAGE_EVENTS: 1n << 33n, MANAGE_THREADS: 1n << 34n, CREATE_PUBLIC_THREADS: 1n << 35n,
  CREATE_PRIVATE_THREADS: 1n << 36n, SEND_MESSAGES_IN_THREADS: 1n << 38n, MODERATE_MEMBERS: 1n << 40n,
};
const bits = (names = []) => names.reduce((a, n) => a | PERMS[n], 0n);
const NO_POSTING = bits(["SEND_MESSAGES", "SEND_MESSAGES_IN_THREADS", "CREATE_PUBLIC_THREADS", "CREATE_PRIVATE_THREADS"]);

const TYPES = { text: 0, voice: 2, category: 4, news: 5, stage: 13, forum: 15 };

// ---- steps -------------------------------------------------------------------

let guild, roles = {}, channels = {}, everyoneId = GUILD;

async function step(title, fn) {
  say(`\n${title}`);
  try { await fn(); } catch (e) { warn(`${title} didn't finish: ${e.message}`); }
}

async function setupRoles() {
  const existing = await api("GET", `/guilds/${GUILD}/roles`);
  const everyone = existing.find((r) => r.id === GUILD);
  // Only mods and maintainers can ping @everyone.
  const base = BigInt(everyone.permissions) & ~PERMS.MENTION_EVERYONE;
  if (base !== BigInt(everyone.permissions)) await api("PATCH", `/guilds/${GUILD}/roles/${GUILD}`, { permissions: base.toString() });

  for (const spec of S.ROLES) {
    const body = {
      name: spec.name, color: spec.color, hoist: !!spec.hoist, mentionable: !!spec.mentionable,
      permissions: bits(spec.perms).toString(),
    };
    let role = existing.find((r) => r.id === state.roles?.[spec.key]) ?? existing.find((r) => r.name === spec.name);
    role = role
      ? await api("PATCH", `/guilds/${GUILD}/roles/${role.id}`, body)
      : await api("POST", `/guilds/${GUILD}/roles`, body);
    roles[spec.key] = role.id;
    say(`  ${spec.name}`);
  }
  state.roles = roles; saveState();

  // The server owner gets maintainer.
  await api("PUT", `/guilds/${GUILD}/members/${guild.owner_id}/roles/${roles.maintainer}`, undefined, { reason: "Server owner" });
  say("  gave the server owner the maintainer role");

  // Stack them in order, as high as the bot is allowed to put them.
  const me = await api("GET", `/users/@me`);
  const member = await api("GET", `/guilds/${GUILD}/members/${me.id}`);
  const now = await api("GET", `/guilds/${GUILD}/roles`);
  const botTop = Math.max(0, ...now.filter((r) => member.roles.includes(r.id)).map((r) => r.position));
  const ours = S.ROLES.map((s) => roles[s.key]);
  // A bot can only place roles below its own, so ours go directly under it.
  if (botTop <= ours.length) {
    warn("Role order: Discord has all the roles level, so the bot can't sort them. In Server Settings → Roles, drag them into order yourself (the bot's role, maintainer, moderator, contributor, release pings, event pings). Any drag makes Discord renumber them, and later runs can sort them from then on");
    return;
  }
  await api("PATCH", `/guilds/${GUILD}/roles`, ours.map((id, i) => ({ id, position: botTop - 1 - i })));
  say("  stacked in order under the bot's role (drag it down or kick the bot when you're done)");
}

function overwritesFor(access) {
  if (access === "readonly") return [
    { id: everyoneId, type: 0, allow: "0", deny: NO_POSTING.toString() },
    { id: roles.moderator, type: 0, allow: (PERMS.SEND_MESSAGES | PERMS.SEND_MESSAGES_IN_THREADS).toString(), deny: "0" },
  ];
  if (access === "private") return [
    { id: everyoneId, type: 0, allow: "0", deny: PERMS.VIEW_CHANNEL.toString() },
    { id: roles.moderator, type: 0, allow: PERMS.VIEW_CHANNEL.toString(), deny: "0" },
  ];
  return [];
}

let allChannels = [];
async function refreshChannels() { allChannels = await api("GET", `/guilds/${GUILD}/channels`); }

function findChannel(key, name, type, parentId) {
  const byId = allChannels.find((c) => c.id === state.channels?.[key]);
  if (byId) return byId;
  const sameName = allChannels.filter((c) => c.name.toLowerCase() === name.toLowerCase());
  // A text channel can become an announcement channel, so treat those as the same.
  const compatible = sameName.filter((c) => c.type === type || ([0, 5].includes(c.type) && [0, 5].includes(type)));
  return compatible.find((c) => c.parent_id === parentId) ?? compatible[0];
}

async function upsertChannel(key, spec, parentId, position) {
  const type = TYPES[spec.type];
  const body = { name: spec.name, type, position, permission_overwrites: overwritesFor(spec.access) };
  if (parentId) body.parent_id = parentId;
  if (spec.topic && type !== TYPES.voice && type !== TYPES.category) body.topic = spec.topic;
  if (type === TYPES.forum) {
    body.default_forum_layout = spec.layout === "gallery" ? 2 : 1;
    body.default_sort_order = 0;
    if (spec.reaction) body.default_reaction_emoji = { emoji_name: spec.reaction };
  }
  let ch = findChannel(key, spec.name, type, parentId);
  if (ch) {
    if (type === TYPES.forum) {
      // Keep tags people already use; add or update ours by name.
      const have = ch.available_tags ?? [];
      body.available_tags = (spec.tags ?? []).map(([name, emoji, moderated]) => {
        const old = have.find((t) => t.name === name);
        return { ...(old ? { id: old.id } : {}), name, emoji_name: emoji, moderated: !!moderated };
      }).concat(have.filter((t) => !(spec.tags ?? []).some(([n]) => n === t.name)));
    }
    ch = await api("PATCH", `/channels/${ch.id}`, body);
  } else {
    if (type === TYPES.forum) body.available_tags = (spec.tags ?? []).map(([name, emoji, moderated]) => ({ name, emoji_name: emoji, moderated: !!moderated }));
    ch = await api("POST", `/guilds/${GUILD}/channels`, body);
    allChannels.push(ch);
  }
  channels[key] = ch.id;
  state.channels = { ...state.channels, [key]: ch.id }; saveState();
  return ch;
}

async function setupChannels({ earlyOnly }) {
  await refreshChannels();
  for (const [ci, cat] of S.CATEGORIES.entries()) {
    const wanted = cat.channels.filter((c) => !earlyOnly || c.early);
    if (!wanted.length) continue;
    const category = await upsertChannel(`cat:${cat.key}`, { name: cat.name, type: "category", access: cat.access }, null, ci);
    for (const spec of cat.channels) {
      if (earlyOnly && !spec.early) continue;
      try {
        await upsertChannel(spec.key, spec, category.id, cat.channels.indexOf(spec));
        say(`  ${cat.name} / ${spec.name}`);
      } catch (e) { warn(`${spec.name}: ${e.message}`); }
    }
  }
}

async function setupGuild() {
  const body = {
    name: S.GUILD.name,
    icon: dataUri(S.GUILD.icon),
    verification_level: 2,            // a verified email and a Discord account older than 5 minutes
    explicit_content_filter: 2,       // scan media from everyone
    default_message_notifications: 1, // mentions only, so the server isn't noisy by default
    system_channel_id: channels.general ?? null,
    system_channel_flags: 1 << 2,     // no "invite your friends" nags
    rules_channel_id: channels.rules,
    public_updates_channel_id: channels.discordupdates,
    preferred_locale: "en-US",
  };
  const features = new Set(guild.features);
  if (!features.has("COMMUNITY")) { features.add("COMMUNITY"); body.features = [...features]; }
  guild = await api("PATCH", `/guilds/${GUILD}`, body, { reason: "mine community setup" });
  say("  name, icon, safety settings" + (body.features ? ", Community switched on" : ""));
}

async function setupGuildExtras() {
  // Description only exists for Community servers, so this runs after it's on.
  guild = await api("PATCH", `/guilds/${GUILD}`, { description: S.GUILD.description, system_channel_id: channels.general });
  say("  description");
  for (const [field, feature, file, what] of [["splash", "INVITE_SPLASH", S.GUILD.splash, "invite background (boost level 1)"], ["banner", "BANNER", S.GUILD.banner, "server banner (boost level 2)"]]) {
    if (!guild.features.includes(feature)) { say(`  skipped the ${what}: not unlocked yet, run this again once it is`); continue; }
    await api("PATCH", `/guilds/${GUILD}`, { [field]: dataUri(file) });
    say(`  ${what}`);
  }
}

async function setupEmoji() {
  const have = await api("GET", `/guilds/${GUILD}/emojis`);
  for (const e of S.EMOJI) {
    if (have.some((h) => h.name === e.name)) { say(`  :${e.name}: already there`); continue; }
    await api("POST", `/guilds/${GUILD}/emojis`, { name: e.name, image: dataUri(e.file), roles: [] });
    say(`  :${e.name}:`);
  }
}

async function setupWelcomeScreen() {
  await api("PATCH", `/guilds/${GUILD}/welcome-screen`, {
    enabled: true,
    description: S.WELCOME_SCREEN.description,
    welcome_channels: S.WELCOME_SCREEN.channels.map(([key, description, emoji]) => ({ channel_id: channels[key], description, emoji_name: emoji })),
  });
  say("  done");
}

// Onboarding wants ids for new prompts and options; any unused snowflake will do.
let seq = 0n;
const snowflake = () => (((BigInt(Date.now()) - 1420070400000n) << 22n) + (seq++)).toString();

async function setupOnboarding() {
  const current = await api("GET", `/guilds/${GUILD}/onboarding`).catch(() => ({ prompts: [] }));
  const prompts = S.ONBOARDING.prompts.map((p) => {
    const old = current.prompts?.find((o) => o.title === p.title);
    return {
      id: old?.id ?? snowflake(), type: 0, title: p.title, single_select: p.single, required: false, in_onboarding: true,
      options: p.options.map((o) => {
        const oldOpt = old?.options?.find((x) => x.title === o.title);
        return {
          id: oldOpt?.id ?? snowflake(), title: o.title, description: o.description, emoji_name: o.emoji,
          channel_ids: (o.channels ?? []).map((k) => channels[k]).filter(Boolean),
          role_ids: (o.roles ?? []).map((k) => roles[k]).filter(Boolean),
        };
      }),
    };
  });
  await api("PUT", `/guilds/${GUILD}/onboarding`, {
    prompts, enabled: true, mode: 0,
    default_channel_ids: S.ONBOARDING.defaults.map((k) => channels[k]).filter(Boolean),
  });
  say("  default channels and two questions (what brings you here, which pings)");
}

async function setupAutomod() {
  const have = await api("GET", `/guilds/${GUILD}/auto-moderation/rules`);
  const alert = { type: 2, metadata: { channel_id: channels.modlog } };
  const block = (msg) => ({ type: 1, metadata: { custom_message: msg } });
  const exempt = [roles.maintainer, roles.moderator];
  const rules = [
    { name: "Mention spam", trigger_type: 5, trigger_metadata: { mention_total_limit: 6, mention_raid_protection_enabled: true },
      actions: [block("That's a lot of mentions in one go."), alert, { type: 3, metadata: { duration_seconds: 600 } }] },
    { name: "Spam", trigger_type: 3, actions: [block("That looked like spam, so it wasn't posted."), alert] },
    { name: "Slurs and sexual content", trigger_type: 4, trigger_metadata: { presets: [2, 3] }, actions: [block("That one breaks the house rules."), alert] },
    { name: "Invite links and scams", trigger_type: 1,
      trigger_metadata: { keyword_filter: ["*discord.gg/*", "*discord.com/invite/*", "*free nitro*", "*steamcommunity.com/gift*", "*nitro gift*"] },
      actions: [block("Invite links and giveaways aren't allowed here."), alert] },
  ];
  for (const r of rules) {
    const body = { ...r, event_type: 1, enabled: true, exempt_roles: exempt };
    const old = have.find((h) => h.name === r.name) ?? have.find((h) => h.trigger_type === r.trigger_type && r.trigger_type !== 1);
    // Discord's own built-in rules (like Block Mention Spam) can't be edited by a bot; keep them.
    const me = state.appId ??= (await api("GET", `/users/@me`)).id;
    if (old && old.creator_id !== me) { say(`  ${r.name}: Discord's own "${old.name}" rule is already on, kept it`); continue; }
    try {
      if (old) { const { trigger_type, ...rest } = body; await api("PATCH", `/guilds/${GUILD}/auto-moderation/rules/${old.id}`, rest); }
      else await api("POST", `/guilds/${GUILD}/auto-moderation/rules`, body);
      say(`  ${r.name}`);
    } catch (e) { warn(`AutoMod "${r.name}": ${e.message}`); }
  }
}

const mention = (key) => `<#${channels[key]}>`;
const channelMentions = new Proxy({}, { get: (_, k) => mention(k) });

async function postMessages() {
  state.messages ??= {};
  for (const [key, m] of Object.entries(S.MESSAGES)) {
    const channelId = channels[key];
    // Replace what the bot posted last time.
    for (const id of state.messages[key] ?? []) await api("DELETE", `/channels/${channelId}/messages/${id}`).catch(() => {});
    const posted = [];
    const files = m.image ? [{ path: m.image, name: m.image.split("/").pop() }] : undefined;
    const embed = { color: S.BRAND.gum, ...m.embed(channelMentions), footer: { text: "mine.computer" } };
    if (files) embed.image = { url: `attachment://${files[0].name}` };
    const body = {
      embeds: [embed],
      components: m.buttons ? [{ type: 1, components: m.buttons.map(([label, url]) => ({ type: 2, style: 5, label, url })) }] : [],
      allowed_mentions: { parse: [] },
    };
    if (files) body.attachments = [{ id: 0, filename: files[0].name }];
    const msg = await api("POST", `/channels/${channelId}/messages`, body, { files });
    posted.push(msg.id);
    state.messages[key] = posted; saveState();
    say(`  #${key}`);
  }
}

async function setupGithub() {
  state.webhooks ??= {};
  const repo = S.BRAND.repo.replace("https://github.com/", "");
  for (const feed of S.GITHUB_FEEDS) {
    const channelId = channels[feed.channel];
    const existing = await api("GET", `/channels/${channelId}/webhooks`);
    let hook = existing.find((w) => w.name === feed.name);
    if (!hook) hook = await api("POST", `/channels/${channelId}/webhooks`, { name: feed.name, avatar: dataUri(S.GUILD.icon) });
    const url = `https://discord.com/api/webhooks/${hook.id}/${hook.token}/github`;
    state.webhooks[feed.channel] = hook.id; saveState();
    if (!FLAGS.has("--github")) { say(`  #${feed.channel} webhook ready (run with --github to connect the repo)`); continue; }
    const hooks = JSON.parse(execFileSync("gh", ["api", `repos/${repo}/hooks`], { encoding: "utf8" }));
    const already = hooks.find((h) => (h.config?.url ?? "").includes(`/webhooks/${hook.id}/`));
    const args = ["api", "--method", already ? "PATCH" : "POST", already ? `repos/${repo}/hooks/${already.id}` : `repos/${repo}/hooks`,
      "-f", `config[url]=${url}`, "-f", "config[content_type]=json", "-F", "active=true"];
    if (!already) args.push("-f", "name=web");
    for (const ev of feed.events) args.push("-f", `events[]=${ev}`);
    execFileSync("gh", args, { stdio: ["ignore", "ignore", "inherit"] });
    say(`  ${repo} → #${feed.channel} (${feed.events.join(", ")})`);
  }
}

async function prune() {
  await refreshChannels();
  const ours = new Set(Object.values(channels));
  const extra = allChannels.filter((c) => !ours.has(c.id));
  // Children before categories.
  extra.sort((a, b) => (a.type === 4) - (b.type === 4));
  for (const c of extra) {
    if (!FLAGS.has("--prune")) { say(`  left alone: ${c.name}`); continue; }
    await api("DELETE", `/channels/${c.id}`, undefined, { reason: "Not part of the mine server layout" });
    say(`  deleted: ${c.name}`);
  }
  if (!extra.length) say("  nothing extra");
}

// ---- run ---------------------------------------------------------------------

guild = await api("GET", `/guilds/${GUILD}`).catch((e) => {
  console.error(e.status === 401 ? "Discord didn't accept the token in .env." : e.status === 403 || e.status === 404 ? "The bot isn't in that server yet, or the server id is wrong. Use the invite link in README.md." : e.message);
  process.exit(1);
});
say(`Setting up "${guild.name}"`);

await step("Roles", setupRoles);
await step("Rules and Discord-updates channels", () => setupChannels({ earlyOnly: true }));
await step("Server settings", setupGuild);
await step("Channels", () => setupChannels({ earlyOnly: false }));
await step("Description, invite background and banner", setupGuildExtras);
await step("Emoji", setupEmoji);
await step("AutoMod", setupAutomod);
await step("Welcome screen", setupWelcomeScreen);
await step("Onboarding", setupOnboarding);
await step("Welcome, rules and contributing messages", postMessages);
await step("GitHub feeds", setupGithub);
await step("Channels that aren't in the layout", prune);

say(warnings.length ? `\nDone, with ${warnings.length} thing(s) to look at:\n- ${warnings.join("\n- ")}` : "\nAll done.");
