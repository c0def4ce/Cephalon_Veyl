import { discord, discordOrNull } from "./discord.js";
import { getGuildSettings, setGuildSetting } from "./storage.js";
import { loadRoles } from "./moderation.js";
import { parseEmoji, emojiKey, emojiPathSegment, getReactionRoles, setReactionRole, removeReactionRole } from "./roles.js";
import { LOG_EVENTS } from "./logging.js";
import { getAutomod, normalizeAutomod } from "./automod.js";
import { NOTIFY_CATEGORIES } from "./notifications.js";

const OAUTH_AUTHORIZE = "https://discord.com/oauth2/authorize";
const OAUTH_TOKEN = "https://discord.com/api/v10/oauth2/token";
const API = "https://discord.com/api/v10";
const SESSION_TTL_S = 12 * 60 * 60;
const STATE_COOKIE = "ordis_oauth_state";
const SESSION_COOKIE = "ordis_session";
const MANAGE_GUILD = 1n << 5n;
const ADMINISTRATOR = 1n << 3n;
const TEXT_CHANNEL = 0;
const SEND_MESSAGES = 1n << 11n;
const VIEW_CHANNEL = 1n << 10n;

function redirectUri(url) {
  return `${url.origin}/auth/callback`;
}

function normalizeNotifyChannels(settings) {
  const source = settings?.notifyChannels;
  if (!source || typeof source !== "object") return {};
  const channels = {};
  for (const key of Object.keys(NOTIFY_CATEGORIES)) {
    if (typeof source[key] === "string" && /^\d{17,20}$/.test(source[key])) channels[key] = source[key];
  }
  return channels;
}

function randomId(bytes = 32) {
  const buffer = new Uint8Array(bytes);
  crypto.getRandomValues(buffer);
  return Array.from(buffer, byte => byte.toString(16).padStart(2, "0")).join("");
}

function cookieValue(request, name) {
  const header = request.headers.get("Cookie") ?? "";
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return rest.join("=");
  }
  return null;
}

function setCookie(name, value, { maxAge }) {
  return `${name}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}

function clearCookie(name) {
  return `${name}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers }
  });
}

function redirect(location, cookies = []) {
  const response = new Response(null, { status: 302, headers: { Location: location } });
  for (const cookie of cookies) response.headers.append("Set-Cookie", cookie);
  return response;
}

async function currentSession(request, env) {
  const id = cookieValue(request, SESSION_COOKIE);
  if (!id || !/^[0-9a-f]{64}$/.test(id)) return null;
  return env.ORDIS_KV.get(`session:${id}`, { type: "json" });
}

function canManage(session, guildId) {
  const guild = session.guilds.find(g => g.id === guildId);
  if (!guild) return false;
  const bits = BigInt(guild.permissions || 0);
  return (bits & ADMINISTRATOR) === ADMINISTRATOR || (bits & MANAGE_GUILD) === MANAGE_GUILD;
}

async function handleLogin(request, env) {
  const url = new URL(request.url);
  const state = randomId(16);
  const params = new URLSearchParams({
    client_id: env.DISCORD_CLIENT_ID,
    redirect_uri: redirectUri(url),
    response_type: "code",
    scope: "identify guilds",
    state
  });
  return redirect(`${OAUTH_AUTHORIZE}?${params}`, [setCookie(STATE_COOKIE, state, { maxAge: 600 })]);
}

async function completeBotInstall(code, url, env) {
  if (!code) return false;
  try {
    const response = await fetch(OAUTH_TOKEN, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: env.DISCORD_CLIENT_ID,
        client_secret: env.DISCORD_CLIENT_SECRET,
        grant_type: "authorization_code",
        code,
        redirect_uri: redirectUri(url)
      })
    });
    if (!response.ok) return false;
    const data = await response.json().catch(() => ({}));
    if (data.guild || data.guild_id) return true;
    const guildId = url.searchParams.get("guild_id");
    if (!guildId) return false;
    return Boolean(await discordOrNull(env, "GET", `/guilds/${guildId}`));
  } catch {
    return false;
  }
}

async function handleCallback(request, env) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");

  if (!code || !state || state !== cookieValue(request, STATE_COOKIE)) {
    if (url.searchParams.has("guild_id") || url.searchParams.has("permissions")) {
      const installed = await completeBotInstall(code, url, env);
      return new Response(installed ? BOT_ADDED_HTML : BOT_ADD_FAILED_HTML, {
        headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }
      });
    }
    return new Response("Login could not be verified. Start again from /auth/login.", {
      status: 400,
      headers: { "Content-Type": "text/plain; charset=utf-8" }
    });
  }

  const tokenResponse = await fetch(OAUTH_TOKEN, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env.DISCORD_CLIENT_ID,
      client_secret: env.DISCORD_CLIENT_SECRET,
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri(url)
    })
  });
  if (!tokenResponse.ok) return new Response("Discord rejected the login. Try again.", { status: 502 });
  const { access_token: accessToken } = await tokenResponse.json();

  const headers = { Authorization: `Bearer ${accessToken}` };
  const [userResponse, guildsResponse] = await Promise.all([
    fetch(`${API}/users/@me`, { headers }),
    fetch(`${API}/users/@me/guilds`, { headers })
  ]);
  if (!userResponse.ok || !guildsResponse.ok) return new Response("Could not read your Discord profile.", { status: 502 });
  const user = await userResponse.json();
  const guilds = (await guildsResponse.json()).map(g => ({ id: g.id, name: g.name, icon: g.icon, owner: g.owner, permissions: g.permissions }));

  const sessionId = randomId(32);
  await env.ORDIS_KV.put(`session:${sessionId}`, JSON.stringify({
    user: { id: user.id, username: user.global_name ?? user.username, avatar: user.avatar },
    guilds,
    createdAt: new Date().toISOString()
  }), { expirationTtl: SESSION_TTL_S });

  return redirect("/dashboard", [
    setCookie(SESSION_COOKIE, sessionId, { maxAge: SESSION_TTL_S }),
    clearCookie(STATE_COOKIE)
  ]);
}

async function handleLogout(request, env) {
  const id = cookieValue(request, SESSION_COOKIE);
  if (id) await env.ORDIS_KV.delete(`session:${id}`);
  return redirect("/dashboard", [clearCookie(SESSION_COOKIE)]);
}

async function gatewayStatus(env) {
  if (!env.GATEWAY) return null;
  try {
    const response = await env.GATEWAY.get(env.GATEWAY.idFromName("main")).fetch("https://gateway.internal/status");
    return await response.json();
  } catch {
    return null;
  }
}

async function botGuildIds(env, guildIds) {
  const checks = await Promise.all(guildIds.map(id => discordOrNull(env, "GET", `/guilds/${id}`).then(g => (g ? id : null))));
  return new Set(checks.filter(Boolean));
}

async function apiSession(request, env) {
  const session = await currentSession(request, env);
  if (!session) return json({ error: "Not signed in" }, 401);
  const manageable = session.guilds.filter(g => canManage(session, g.id));
  const present = await botGuildIds(env, manageable.map(g => g.id));
  return json({
    user: session.user,
    guilds: manageable.map(g => ({ id: g.id, name: g.name, icon: g.icon, botPresent: present.has(g.id) }))
  });
}

async function apiGuild(request, env, guildId) {
  const session = await currentSession(request, env);
  if (!session) return json({ error: "Not signed in" }, 401);
  if (!canManage(session, guildId)) return json({ error: "You need Manage Server in that server." }, 403);

  const [guild, channels, roles, me, gateway] = await Promise.all([
    discordOrNull(env, "GET", `/guilds/${guildId}`),
    discordOrNull(env, "GET", `/guilds/${guildId}/channels`),
    loadRoles(env, guildId),
    discordOrNull(env, "GET", `/guilds/${guildId}/members/${env.DISCORD_CLIENT_ID}`),
    gatewayStatus(env)
  ]);
  if (!guild || !me) return json({ error: "ORDIS is not in that server." }, 404);

  const botTop = Math.max(0, ...me.roles.map(id => roles.get(id)?.position ?? 0));
  const settings = await getGuildSettings(env.ORDIS_KV, guildId);
  return json({
    guild: { id: guild.id, name: guild.name, icon: guild.icon },
    settings: {
      joinRoleId: settings.joinRoleId ?? null,
      logChannelId: settings.logChannelId ?? null,
      logEvents: Object.fromEntries(Object.keys(LOG_EVENTS).map(key => [key, settings.logEvents?.[key] !== false])),
      automod: getAutomod(settings)
    },
    notifications: {
      categories: Object.entries(NOTIFY_CATEGORIES).map(([key, meta]) => ({ key, label: meta.label, hint: meta.hint })),
      channels: normalizeNotifyChannels(settings)
    },
    capabilities: gateway
      ? { members: gateway.membersIntent !== false, messageContent: gateway.messageContentIntent !== false }
      : null,
    textChannels: (channels ?? []).filter(c => c.type === TEXT_CHANNEL).map(c => ({ id: c.id, name: c.name })),
    roles: [...roles.values()]
      .filter(r => r.id !== guildId && !r.managed && r.position < botTop)
      .sort((a, b) => b.position - a.position)
      .map(r => ({ id: r.id, name: r.name }))
  });
}

async function apiSaveSettings(request, env, guildId) {
  const session = await currentSession(request, env);
  if (!session) return json({ error: "Not signed in" }, 401);
  if (!canManage(session, guildId)) return json({ error: "You need Manage Server in that server." }, 403);
  if (!(request.headers.get("Content-Type") ?? "").includes("application/json")) return json({ error: "JSON required" }, 415);

  const body = await request.json();
  let botAccessPromise;
  const botAccess = () => {
    if (!botAccessPromise) {
      botAccessPromise = Promise.all([
        loadRoles(env, guildId),
        discord(env, "GET", `/guilds/${guildId}/members/${env.DISCORD_CLIENT_ID}`)
      ]).then(([roles, me]) => ({ roles, me }));
    }
    return botAccessPromise;
  };

  if (body.joinRoleId) {
    const { roles, me } = await botAccess();
    const botTop = Math.max(0, ...me.roles.map(id => roles.get(id)?.position ?? 0));
    const role = roles.get(body.joinRoleId);
    if (!role || role.managed || body.joinRoleId === guildId || role.position >= botTop) {
      return json({ error: "That role cannot be given by ORDIS." }, 400);
    }
  }

  if (body.logChannelId) {
    const channel = await discordOrNull(env, "GET", `/channels/${body.logChannelId}`);
    if (!channel || channel.guild_id !== guildId || channel.type !== TEXT_CHANNEL) {
      return json({ error: "Choose a text channel in this server." }, 400);
    }
    const { roles, me } = await botAccess();
    const botBits = await botPermissionsIn(env, guildId, channel, me, roles);
    if ((botBits & VIEW_CHANNEL) !== VIEW_CHANNEL || (botBits & SEND_MESSAGES) !== SEND_MESSAGES) {
      return json({ error: "ORDIS needs View Channel and Send Messages in that channel." }, 400);
    }
  }

  if (body.notifyChannels && typeof body.notifyChannels === "object") {
    const channelIds = new Set();
    for (const key of Object.keys(NOTIFY_CATEGORIES)) {
      const channelId = body.notifyChannels[key];
      if (!channelId) continue;
      if (!/^\d{17,20}$/.test(String(channelId))) return json({ error: "Choose a text channel for each notification feed." }, 400);
      channelIds.add(String(channelId));
    }

    if (channelIds.size > 0) {
      const [channels, { roles, me }] = await Promise.all([
        Promise.all([...channelIds].map(channelId => discordOrNull(env, "GET", `/channels/${channelId}`))),
        botAccess()
      ]);
      for (const channel of channels) {
        if (!channel || channel.guild_id !== guildId || channel.type !== TEXT_CHANNEL) {
          return json({ error: "Choose a text channel in this server for notifications." }, 400);
        }
        const botBits = await botPermissionsIn(env, guildId, channel, me, roles);
        if ((botBits & VIEW_CHANNEL) !== VIEW_CHANNEL || (botBits & SEND_MESSAGES) !== SEND_MESSAGES) {
          return json({ error: "ORDIS needs View Channel and Send Messages in each notification channel." }, 400);
        }
      }
    }
  }

  if ("joinRoleId" in body) {
    await setGuildSetting(env.ORDIS_KV, guildId, "joinRoleId", body.joinRoleId || null);
  }
  if ("logChannelId" in body) {
    await setGuildSetting(env.ORDIS_KV, guildId, "logChannelId", body.logChannelId || null);
  }
  if (body.logEvents && typeof body.logEvents === "object") {
    const logEvents = Object.fromEntries(Object.keys(LOG_EVENTS).map(key => [key, body.logEvents[key] !== false]));
    await setGuildSetting(env.ORDIS_KV, guildId, "logEvents", logEvents);
  }
  if (body.notifyChannels && typeof body.notifyChannels === "object") {
    const channels = {};
    for (const key of Object.keys(NOTIFY_CATEGORIES)) {
      if (body.notifyChannels[key]) channels[key] = body.notifyChannels[key];
    }
    await setGuildSetting(env.ORDIS_KV, guildId, "notifyChannels", Object.keys(channels).length ? channels : null);
  }
  if ("automod" in body) {
    await setGuildSetting(env.ORDIS_KV, guildId, "automod", normalizeAutomod(body.automod));
  }
  return json({ ok: true });
}

async function botPermissionsIn(env, guildId, channel, me, roles) {
  let bits = BigInt(roles.get(guildId)?.permissions ?? 0);
  for (const id of me.roles) bits |= BigInt(roles.get(id)?.permissions ?? 0);
  if ((bits & ADMINISTRATOR) === ADMINISTRATOR) return ~0n;
  const everyone = (channel.permission_overwrites ?? []).find(o => o.id === guildId);
  if (everyone) bits = (bits & ~BigInt(everyone.deny)) | BigInt(everyone.allow);
  let allow = 0n;
  let deny = 0n;
  for (const o of channel.permission_overwrites ?? []) {
    if (o.type === 0 && me.roles.includes(o.id)) {
      allow |= BigInt(o.allow);
      deny |= BigInt(o.deny);
    }
  }
  bits = (bits & ~deny) | allow;
  const member = (channel.permission_overwrites ?? []).find(o => o.type === 1 && o.id === me.user.id);
  if (member) bits = (bits & ~BigInt(member.deny)) | BigInt(member.allow);
  return bits;
}

async function listReactionRoles(env, guildId) {
  const prefix = `rr:${guildId}:`;
  const messages = [];
  let cursor;
  do {
    const page = await env.ORDIS_KV.list({ prefix, cursor });
    for (const key of page.keys) {
      const messageId = key.name.slice(prefix.length);
      const map = (await env.ORDIS_KV.get(key.name, { type: "json" })) ?? {};
      for (const [emoji, entry] of Object.entries(map)) {
        messages.push({
          messageId,
          channelId: entry.channelId,
          emoji,
          roleId: entry.roleId,
          replaceRoles: entry.replaceRoles === true,
          replaceRoleIds: Array.isArray(entry.replaceRoleIds) ? entry.replaceRoleIds : []
        });
      }
    }
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  return messages;
}

async function apiReactionRolesGet(request, env, guildId) {
  const session = await currentSession(request, env);
  if (!session) return json({ error: "Not signed in" }, 401);
  if (!canManage(session, guildId)) return json({ error: "You need Manage Server in that server." }, 403);
  return json({ reactionRoles: await listReactionRoles(env, guildId) });
}

async function apiReactionRolesWrite(request, env, guildId) {
  const session = await currentSession(request, env);
  if (!session) return json({ error: "Not signed in" }, 401);
  if (!canManage(session, guildId)) return json({ error: "You need Manage Server in that server." }, 403);
  if (!(request.headers.get("Content-Type") ?? "").includes("application/json")) return json({ error: "JSON required" }, 415);

  const body = await request.json();

  if (request.method === "DELETE") {
    const removed = await removeReactionRole(env.ORDIS_KV, guildId, String(body.messageId), String(body.emoji));
    return removed ? json({ ok: true }) : json({ error: "That reaction role no longer exists." }, 404);
  }

  if (request.method === "PATCH") {
    const messageId = String(body.messageId ?? "");
    const emoji = String(body.emoji ?? "");
    if (!/^\d{17,20}$/.test(messageId) || !emoji) return json({ error: "Invalid reaction role." }, 400);
    const map = await getReactionRoles(env.ORDIS_KV, guildId, messageId);
    if (!map[emoji]) return json({ error: "That reaction role no longer exists." }, 404);
    map[emoji].replaceRoles = body.replaceRoles === true;
    await setReactionRole(env.ORDIS_KV, guildId, messageId, emoji, map[emoji]);
    return json({ ok: true, replaceRoles: map[emoji].replaceRoles });
  }

  const messageId = String(body.messageId ?? "");
  const channelId = String(body.channelId ?? "");
  const roleId = String(body.roleId ?? "");
  if (!/^\d{17,20}$/.test(messageId) || !/^\d{17,20}$/.test(channelId) || !/^\d{17,20}$/.test(roleId)) {
    return json({ error: "Choose a channel, enter a message ID, and choose a role." }, 400);
  }
  const emoji = parseEmoji(body.emoji ?? "");
  if (!emoji.name) return json({ error: "Enter an emoji." }, 400);

  const [roles, me, channel] = await Promise.all([
    loadRoles(env, guildId),
    discordOrNull(env, "GET", `/guilds/${guildId}/members/${env.DISCORD_CLIENT_ID}`),
    discordOrNull(env, "GET", `/channels/${channelId}`)
  ]);
  if (!me || !channel || channel.guild_id !== guildId || channel.type !== TEXT_CHANNEL) {
    return json({ error: "Choose a text channel in this server." }, 400);
  }
  const role = roles.get(roleId);
  const botTop = Math.max(0, ...me.roles.map(id => roles.get(id)?.position ?? 0));
  if (!role || role.managed || roleId === guildId || role.position >= botTop) {
    return json({ error: "ORDIS cannot give that role." }, 400);
  }
  const replaceRoleIds = [...new Set((Array.isArray(body.replaceRoleIds) ? body.replaceRoleIds : [])
    .map(String)
    .filter(id => id !== roleId))];
  for (const replaceRoleId of replaceRoleIds) {
    const replaceRole = roles.get(replaceRoleId);
    if (!replaceRole || replaceRole.managed || replaceRoleId === guildId || replaceRole.position >= botTop) {
      return json({ error: "ORDIS cannot remove one of the selected replacement roles." }, 400);
    }
  }
  const message = await discordOrNull(env, "GET", `/channels/${channelId}/messages/${messageId}`);
  if (!message) return json({ error: "That message was not found in the chosen channel." }, 400);

  try {
    await discord(env, "PUT", `/channels/${channelId}/messages/${messageId}/reactions/${emojiPathSegment(emoji)}/@me`);
  } catch {
    return json({ error: "ORDIS could not add that emoji. Check it is a standard emoji or one from this server, and that ORDIS can add reactions." }, 400);
  }

  await setReactionRole(env.ORDIS_KV, guildId, messageId, emojiKey(emoji), {
    roleId,
    channelId,
    replaceRoles: body.replaceRoles === true,
    replaceRoleIds
  });
  return json({ ok: true });
}

export async function handleDashboard(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;

  if (path === "/auth/login") return handleLogin(request, env);
  if (path === "/auth/callback") return handleCallback(request, env);
  if (path === "/auth/logout") return handleLogout(request, env);

  if (path === "/api/dashboard/session" && request.method === "GET") return apiSession(request, env);

  const reactionMatch = /^\/api\/dashboard\/guilds\/(\d{17,20})\/reaction-roles$/.exec(path);
  if (reactionMatch && request.method === "GET") return apiReactionRolesGet(request, env, reactionMatch[1]);
  if (reactionMatch && ["POST", "PATCH", "DELETE"].includes(request.method)) return apiReactionRolesWrite(request, env, reactionMatch[1]);

  const guildMatch = /^\/api\/dashboard\/guilds\/(\d{17,20})$/.exec(path);
  if (guildMatch && request.method === "GET") return apiGuild(request, env, guildMatch[1]);
  if (guildMatch && request.method === "PUT") {
    try {
      return await apiSaveSettings(request, env, guildMatch[1]);
    } catch (error) {
      console.error("dashboard settings save failed", error);
      return json({ error: "Could not save settings. Check the connection and try again." }, 502);
    }
  }

  if (path === "/dashboard" || path.startsWith("/dashboard/")) {
    return new Response(DASHBOARD_HTML, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
  }

  return json({ error: "Not found" }, 404);
}

const BOT_ADDED_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>ORDIS // Added</title>
<style>
body{margin:0;background:#11171d;color:#e6edf0;font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:100vh}
main{max-width:520px;margin:20px;padding:28px;border:1px solid rgba(177,198,210,.18);border-radius:10px;background:#182129}
h1{color:#69d4dc;font-size:20px;letter-spacing:.06em;margin:0 0 12px}
p{color:#8798a3;line-height:1.5}a{color:#69d4dc}
</style>
</head>
<body>
<main>
<h1>ORDIS IS READY</h1>
<p>The bot was added to your server. Sign in to the dashboard to configure reaction roles, logging and auto-moderation.</p>
<p><a href="/dashboard">Open the dashboard</a></p>
</main>
</body>
</html>`;

const BOT_ADD_FAILED_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>ORDIS // Install not finished</title>
<style>
body{margin:0;background:#11171d;color:#e6edf0;font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:100vh}
main{max-width:560px;margin:20px;padding:28px;border:1px solid rgba(177,198,210,.18);border-radius:10px;background:#182129}
h1{color:#d47d78;font-size:20px;letter-spacing:.06em;margin:0 0 12px}
p{color:#8798a3;line-height:1.5}a{color:#69d4dc}
</style>
</head>
<body>
<main>
<h1>INSTALL NOT FINISHED</h1>
<p>Discord did not complete the bot install. The authorization code may have expired, or the install was cancelled.</p>
<p>Try the invite again. If it keeps failing, open the Discord Developer Portal, go to Bot, turn off <strong>Requires OAuth2 Code Grant</strong>, save, and use the invite link again.</p>
<p><a href="/dashboard">Open the dashboard</a></p>
</main>
</body>
</html>`;

const DASHBOARD_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>ORDIS // Server Settings</title>
<style>
:root{--bg:#11171d;--panel:#182129;--line:rgba(177,198,210,.18);--text:#e6edf0;--muted:#8798a3;--cyan:#69d4dc;--gold:#d8b77c;--red:#d47d78}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font-family:system-ui,sans-serif;min-height:100vh}
header{display:flex;justify-content:space-between;align-items:center;padding:18px 28px;border-bottom:1px solid var(--line)}
header strong{color:var(--cyan);letter-spacing:.08em}
main{max-width:880px;margin:28px auto;padding:0 20px}
.panel{background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:20px;margin-bottom:18px}
a{color:var(--cyan)}button{background:var(--cyan);color:#0b1015;border:0;border-radius:6px;padding:9px 16px;font-weight:600;cursor:pointer}
button.secondary{background:transparent;color:var(--text);border:1px solid var(--line)}
label{display:block;margin:14px 0 6px;color:var(--muted);font-size:14px}
select{width:100%;padding:9px;background:var(--bg);color:var(--text);border:1px solid var(--line);border-radius:6px}
.row{display:flex;justify-content:space-between;align-items:center;padding:12px 0;border-bottom:1px solid var(--line)}
.row:last-child{border-bottom:0}.muted{color:var(--muted);font-size:14px}.error{color:var(--red)}.ok{color:var(--gold)}
</style>
</head>
<body>
<header><strong>ORDIS // SERVER SETTINGS</strong><span id="who"></span></header>
<main id="app"><p class="muted">Loading…</p></main>
<script>
(function () {
  var app = document.getElementById("app");
  var who = document.getElementById("who");

  function el(tag, text, cls) {
    var node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (cls) node.className = cls;
    return node;
  }

  function api(path, options) {
    var controller = new AbortController();
    var timer = setTimeout(function () { controller.abort(); }, 20000);
    var requestOptions = Object.assign({}, options || {}, { signal: controller.signal });
    return fetch(path, requestOptions).then(function (r) {
      return r.json().then(function (body) {
        return { status: r.status, body: body };
      }).catch(function () {
        return { status: r.status, body: { error: "The server returned an invalid response." } };
      });
    }).catch(function (error) {
      return {
        status: 0,
        body: { error: error && error.name === "AbortError" ? "Request timed out. Please try again." : "Network request failed. Please try again." }
      };
    }).finally(function () {
      clearTimeout(timer);
    });
  }

  function showLogin() {
    app.replaceChildren();
    var panel = el("div", undefined, "panel");
    panel.appendChild(el("p", "Sign in with Discord to manage ORDIS in servers where you have Manage Server."));
    var link = el("a", "Sign in with Discord");
    link.href = "/auth/login";
    panel.appendChild(link);
    app.appendChild(panel);
  }

  function showServers(data) {
    who.textContent = data.user.username + " · ";
    var logout = el("a", "Sign out");
    logout.href = "/auth/logout";
    who.appendChild(logout);
    app.replaceChildren();
    app.appendChild(el("h2", "Your servers"));
    if (data.guilds.length === 0) {
      app.appendChild(el("p", "No servers where you have Manage Server.", "muted"));
      return;
    }
    var panel = el("div", undefined, "panel");
    data.guilds.forEach(function (g) {
      var row = el("div", undefined, "row");
      row.appendChild(el("span", g.name));
      if (g.botPresent) {
        var open = el("a", "Settings");
        open.href = "/dashboard/guilds/" + g.id;
        row.appendChild(open);
      } else {
        row.appendChild(el("span", "ORDIS not added", "muted"));
      }
      panel.appendChild(row);
    });
    app.appendChild(panel);
  }

  function showGuild(id, data) {
    app.replaceChildren();
    var back = el("a", "← All servers");
    back.href = "/dashboard";
    app.appendChild(back);
    app.appendChild(el("h2", data.guild.name));

    var panel = el("div", undefined, "panel");
    if (data.capabilities && !data.capabilities.members) {
      panel.appendChild(el("p", "Server Members Intent is disabled, so join roles and member join or leave logs will not work. Enable it on the Bot page of the Discord Developer Portal.", "error"));
    }
    var joinLabel = el("label", "Role given to new members");
    joinLabel.style.marginTop = "0";
    var joinSelect = makeSelect(data.roles, data.settings.joinRoleId, "No join role");
    panel.appendChild(joinLabel);
    panel.appendChild(joinSelect);

    var logLabel = el("label", "Moderation log channel");
    var logSelect = makeSelect(data.textChannels.map(function (c) { return { id: c.id, name: "#" + c.name }; }), data.settings.logChannelId, "No log channel");
    panel.appendChild(logLabel);
    panel.appendChild(logSelect);

    var eventBoxes = {};
    var eventNames = { messageDelete: "Message deleted", messageEdit: "Message edited", memberJoin: "Member joined", memberLeave: "Member left", bans: "Bans and unbans" };
    panel.appendChild(el("label", "Events to log (only sent when a log channel is set)"));
    Object.keys(eventNames).forEach(function (key) {
      var line = el("label", undefined);
      line.style.display = "flex";
      line.style.alignItems = "center";
      line.style.gap = "8px";
      line.style.color = "#e6edf0";
      line.style.margin = "6px 0";
      var box = document.createElement("input");
      box.type = "checkbox";
      box.checked = data.settings.logEvents[key] !== false;
      eventBoxes[key] = box;
      line.appendChild(box);
      line.appendChild(document.createTextNode(eventNames[key]));
      panel.appendChild(line);
    });

    var status = el("p", "", "muted");
    var save = el("button", "Save settings");
    save.addEventListener("click", function () {
      status.textContent = "Saving…";
      api("/api/dashboard/guilds/" + id, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          joinRoleId: joinSelect.value || null,
          logChannelId: logSelect.value || null,
          logEvents: {
            messageDelete: eventBoxes.messageDelete.checked,
            messageEdit: eventBoxes.messageEdit.checked,
            memberJoin: eventBoxes.memberJoin.checked,
            memberLeave: eventBoxes.memberLeave.checked,
            bans: eventBoxes.bans.checked
          }
        })
      }).then(function (res) {
        status.className = res.status === 200 ? "ok" : "error";
        status.textContent = res.status === 200 ? "Saved." : (res.body.error || "Could not save.");
      });
    });
    var actions = el("div");
    actions.style.marginTop = "18px";
    actions.appendChild(save);
    panel.appendChild(actions);
    panel.appendChild(status);
    app.appendChild(panel);
    reactionPanel(id, data);
    automodPanel(id, data);
    notifyPanel(id, data);
  }

  function automodPanel(id, data) {
    var config = data.settings.automod;
    var panel = el("div", undefined, "panel");
    panel.appendChild(el("h3", "Auto-moderation"));
    if (data.capabilities && !data.capabilities.messageContent) {
      panel.appendChild(el("p", "Message Content Intent is disabled, so auto-moderation cannot read messages and will not act. Enable it on the Bot page of the Discord Developer Portal.", "error"));
    }
    panel.appendChild(el("p", "Off by default. The server owner and members with Administrator, Manage Server or Manage Messages are never auto-moderated. Every action is recorded as a case and posted to the log channel when one is set.", "muted"));

    var masterLine = el("label", undefined);
    masterLine.style.cssText = "display:flex;align-items:center;gap:8px;color:#e6edf0;margin:0";
    var master = document.createElement("input");
    master.type = "checkbox";
    master.checked = config.enabled;
    masterLine.appendChild(master);
    masterLine.appendChild(document.createTextNode("Enable auto-moderation"));
    panel.appendChild(masterLine);

    var specs = [
      { key: "blockedWords", label: "Blocked words", hint: "One word or phrase per line. Matching is case-insensitive and whole-word.", extra: "words" },
      { key: "invites", label: "Discord invites", hint: "Blocks discord.gg, discord.me and discord.com/invite links." },
      { key: "links", label: "Links", hint: "Blocks links unless the domain is in the allowed list below.", extra: "allow" },
      { key: "mentions", label: "Mention spam", hint: "Acts on a message that mentions at least this many people.", extra: "threshold" },
      { key: "spam", label: "Message spam", hint: "Acts when the same member repeats the same message inside the window.", extra: "spam" }
    ];

    var controls = {};
    specs.forEach(function (spec) {
      var rule = config.rules[spec.key];
      var card = el("div");
      card.style.cssText = "border:1px solid var(--line);border-radius:8px;padding:12px;margin-top:10px";

      var head = el("label", undefined);
      head.style.cssText = "display:flex;align-items:center;gap:8px;color:#e6edf0;margin:0";
      var box = document.createElement("input");
      box.type = "checkbox";
      box.checked = rule.enabled;
      head.appendChild(box);
      head.appendChild(document.createTextNode(spec.label));
      card.appendChild(head);
      card.appendChild(el("p", spec.hint, "muted"));

      var actionLabel = el("label", "When matched");
      actionLabel.style.marginTop = "8px";
      var action = document.createElement("select");
      [["delete", "Delete message"], ["warn", "Delete and warn"], ["timeout", "Delete and timeout"]].forEach(function (pair) {
        var opt = new Option(pair[1], pair[0]);
        if (rule.action === pair[0]) opt.selected = true;
        action.appendChild(opt);
      });
      card.appendChild(actionLabel);
      card.appendChild(action);

      var timeoutLabel = el("label", "Timeout length in minutes (used by Delete and timeout)");
      var timeout = document.createElement("input");
      timeout.type = "number";
      timeout.min = "1";
      timeout.max = "40320";
      timeout.value = String(Math.round(rule.timeoutSeconds / 60));
      timeout.style.cssText = "width:100%;padding:9px;background:#11171d;color:#e6edf0;border:1px solid rgba(177,198,210,.18);border-radius:6px";
      card.appendChild(timeoutLabel);
      card.appendChild(timeout);

      var extra = {};
      if (spec.extra === "words" || spec.extra === "allow") {
        var isWords = spec.extra === "words";
        card.appendChild(el("label", isWords ? "Blocked words and phrases" : "Allowed domains"));
        var area = document.createElement("textarea");
        area.rows = isWords ? 4 : 2;
        area.value = (isWords ? rule.words : rule.allow).join("\\n");
        area.placeholder = isWords ? "One word or phrase per line" : "example.com, wiki.warframe.com";
        area.style.cssText = "width:100%;padding:9px;background:#11171d;color:#e6edf0;border:1px solid rgba(177,198,210,.18);border-radius:6px;font-family:inherit";
        card.appendChild(area);
        extra.value = area;
      }
      if (spec.extra === "threshold") {
        card.appendChild(el("label", "Mentions needed"));
        var threshold = document.createElement("input");
        threshold.type = "number";
        threshold.min = "1";
        threshold.max = "100";
        threshold.value = String(rule.threshold);
        threshold.style.cssText = timeout.style.cssText;
        card.appendChild(threshold);
        extra.value = threshold;
      }
      if (spec.extra === "spam") {
        card.appendChild(el("label", "Identical messages needed"));
        var count = document.createElement("input");
        count.type = "number";
        count.min = "2";
        count.max = "50";
        count.value = String(rule.threshold);
        count.style.cssText = timeout.style.cssText;
        card.appendChild(count);
        card.appendChild(el("label", "Window in seconds"));
        var windowInput = document.createElement("input");
        windowInput.type = "number";
        windowInput.min = "2";
        windowInput.max = "300";
        windowInput.value = String(rule.windowSeconds);
        windowInput.style.cssText = timeout.style.cssText;
        card.appendChild(windowInput);
        extra.value = count;
        extra.window = windowInput;
      }

      controls[spec.key] = { box: box, action: action, timeout: timeout, extra: extra };
      panel.appendChild(card);
    });

    panel.appendChild(el("label", "Channels exempt from auto-moderation"));
    var exemptWrap = el("div");
    exemptWrap.style.cssText = "max-height:180px;overflow:auto;border:1px solid var(--line);border-radius:6px;padding:8px";
    var exemptBoxes = {};
    data.textChannels.forEach(function (channel) {
      var line = el("label", undefined);
      line.style.cssText = "display:flex;align-items:center;gap:8px;color:#e6edf0;margin:4px 0";
      var box = document.createElement("input");
      box.type = "checkbox";
      box.checked = config.exemptChannels.indexOf(channel.id) !== -1;
      exemptBoxes[channel.id] = box;
      line.appendChild(box);
      line.appendChild(document.createTextNode("#" + channel.name));
      exemptWrap.appendChild(line);
    });
    if (data.textChannels.length === 0) exemptWrap.appendChild(el("p", "No text channels.", "muted"));
    panel.appendChild(exemptWrap);

    function collect() {
      var rules = {};
      specs.forEach(function (spec) {
        var control = controls[spec.key];
        rules[spec.key] = {
          enabled: control.box.checked,
          action: control.action.value,
          timeoutSeconds: Math.max(60, Math.round((Number(control.timeout.value) || 10) * 60))
        };
        if (spec.extra === "words" || spec.extra === "allow") {
          rules[spec.key][spec.extra] = control.extra.value.split(/\\r?\\n/).map(function (line) { return line.trim(); }).filter(Boolean);
        }
        if (spec.extra === "threshold") rules[spec.key].threshold = Number(control.extra.value) || 5;
        if (spec.extra === "spam") {
          rules[spec.key].threshold = Number(control.extra.value) || 5;
          rules[spec.key].windowSeconds = Number(control.extra.window.value) || 10;
        }
      });
      return {
        enabled: master.checked,
        exemptChannels: data.textChannels.filter(function (channel) { return exemptBoxes[channel.id].checked; }).map(function (channel) { return channel.id; }),
        rules: rules
      };
    }

    var status = el("p", "", "muted");
    var save = el("button", "Save auto-moderation");
    save.style.marginTop = "16px";
    save.addEventListener("click", function () {
      status.className = "muted";
      status.textContent = "Saving…";
      save.disabled = true;
      api("/api/dashboard/guilds/" + id, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ automod: collect() })
      }).then(function (res) {
        status.className = res.status === 200 ? "ok" : "error";
        status.textContent = res.status === 200 ? "Saved." : (res.body.error || "Could not save.");
      }).finally(function () {
        save.disabled = false;
      });
    });
    panel.appendChild(save);
    panel.appendChild(status);
    app.appendChild(panel);
  }

  function notifyPanel(id, data) {
    var config = data.notifications || { categories: [], channels: {} };
    var panel = el("div", undefined, "panel");
    panel.appendChild(el("h3", "Notifications and world-state routing"));
    panel.appendChild(el("p", "Choose a channel for each feed. ORDIS posts only when something changes, not on every check. Leave a feed on Off to disable it.", "muted"));

    var channelOptions = data.textChannels.map(function (c) { return { id: c.id, name: "#" + c.name }; });
    var selects = {};
    config.categories.forEach(function (category) {
      var label = el("label", category.label);
      label.style.marginTop = "14px";
      var select = makeSelect(channelOptions, config.channels[category.key], "Off");
      panel.appendChild(label);
      panel.appendChild(select);
      panel.appendChild(el("p", category.hint, "muted"));
      selects[category.key] = select;
    });
    if (data.textChannels.length === 0) panel.appendChild(el("p", "No text channels available.", "muted"));

    var status = el("p", "", "muted");
    var save = el("button", "Save notification routing");
    save.style.marginTop = "16px";
    save.addEventListener("click", function () {
      status.className = "muted";
      status.textContent = "Saving…";
      var payload = {};
      Object.keys(selects).forEach(function (key) { payload[key] = selects[key].value || null; });
      api("/api/dashboard/guilds/" + id, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ notifyChannels: payload })
      }).then(function (res) {
        status.className = res.status === 200 ? "ok" : "error";
        status.textContent = res.status === 200 ? "Saved. New changes will be posted to the selected channels." : (res.body.error || "Could not save.");
      });
    });
    panel.appendChild(save);
    panel.appendChild(status);
    app.appendChild(panel);
  }

  function reactionPanel(id, data) {
    var roleNames = {};
    data.roles.forEach(function (r) { roleNames[r.id] = r.name; });
    var channelNames = {};
    data.textChannels.forEach(function (c) { channelNames[c.id] = c.name; });

    var panel = el("div", undefined, "panel");
    panel.appendChild(el("h3", "Reaction roles"));
    panel.appendChild(el("p", "Members who react with the emoji on the message are given the role. Removing the reaction takes it away. Enable replacement to remove sibling menu roles and/or select specific roles to remove.", "muted"));

    var list = el("div");
    panel.appendChild(list);

    function loadList() {
      api("/api/dashboard/guilds/" + id + "/reaction-roles").then(function (res) {
        list.replaceChildren();
        if (res.status !== 200) {
          list.appendChild(el("p", res.body.error || "Could not load reaction roles.", "error"));
          return;
        }
        if (res.body.reactionRoles.length === 0) {
          list.appendChild(el("p", "No reaction roles yet.", "muted"));
        }
        res.body.reactionRoles.forEach(function (rr) {
          var row = el("div", undefined, "row");
          var replacedNames = (rr.replaceRoleIds || []).map(function (roleId) { return roleNames[roleId] || "deleted role"; });
          var replacementLabel = rr.replaceRoles ? " · replaces menu roles" : "";
          if (replacedNames.length) replacementLabel += " · removes " + replacedNames.join(", ");
          var label = el("span", rr.emoji + " on message " + rr.messageId + " (#" + (channelNames[rr.channelId] || "unknown") + ") gives " + (roleNames[rr.roleId] || "a deleted role") + replacementLabel);
          row.appendChild(label);
          var replace = el("button", rr.replaceRoles ? "Allow multiple" : "Replace roles", "secondary");
          replace.addEventListener("click", function () {
            api("/api/dashboard/guilds/" + id + "/reaction-roles", {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ messageId: rr.messageId, emoji: rr.emoji, replaceRoles: !rr.replaceRoles })
            }).then(function (res) {
              if (res.status === 200) loadList();
              else status.textContent = res.body.error || "Could not update replacement mode.";
            });
          });
          row.appendChild(replace);
          var remove = el("button", "Remove", "secondary");
          remove.addEventListener("click", function () {
            api("/api/dashboard/guilds/" + id + "/reaction-roles", {
              method: "DELETE",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ messageId: rr.messageId, emoji: rr.emoji })
            }).then(loadList);
          });
          row.appendChild(remove);
          list.appendChild(row);
        });
      });
    }

    var form = el("div");
    form.style.marginTop = "18px";
    var channelSelect = makeSelect(data.textChannels.map(function (c) { return { id: c.id, name: "#" + c.name }; }), null, "Choose channel");
    var messageInput = document.createElement("input");
    messageInput.placeholder = "Message ID";
    messageInput.style.cssText = "width:100%;padding:9px;background:#11171d;color:#e6edf0;border:1px solid rgba(177,198,210,.18);border-radius:6px";
    var emojiInput = document.createElement("input");
    emojiInput.placeholder = "Emoji, such as a standard emoji";
    emojiInput.style.cssText = messageInput.style.cssText;
    var roleSelect = makeSelect(data.roles, null, "Choose role");
    var replaceLine = el("label", undefined);
    replaceLine.style.cssText = "display:flex;align-items:center;gap:8px;color:#e6edf0;margin:12px 0";
    var replaceInput = document.createElement("input");
    replaceInput.type = "checkbox";
    replaceLine.appendChild(replaceInput);
    replaceLine.appendChild(document.createTextNode("Remove roles from other reactions on this message"));
    var replaceRoleLabel = el("label", "Also remove these roles when this reaction is added");
    replaceRoleLabel.style.marginTop = "12px";
    var replaceRoleSelect = document.createElement("select");
    replaceRoleSelect.multiple = true;
    replaceRoleSelect.size = Math.min(5, Math.max(2, data.roles.length));
    data.roles.forEach(function (role) {
      replaceRoleSelect.appendChild(new Option(role.name, role.id));
    });
    replaceRoleSelect.style.cssText = "width:100%;padding:9px;background:#11171d;color:#e6edf0;border:1px solid rgba(177,198,210,.18);border-radius:6px";
    var status = el("p", "", "muted");
    var add = el("button", "Add reaction role");
    add.addEventListener("click", function () {
      status.className = "muted";
      status.textContent = "Saving…";
      api("/api/dashboard/guilds/" + id + "/reaction-roles", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          channelId: channelSelect.value,
          messageId: messageInput.value.trim(),
          emoji: emojiInput.value.trim(),
          roleId: roleSelect.value,
          replaceRoles: replaceInput.checked,
          replaceRoleIds: Array.from(replaceRoleSelect.selectedOptions).map(function (option) { return option.value; })
        })
      }).then(function (res) {
        status.className = res.status === 200 ? "ok" : "error";
        status.textContent = res.status === 200 ? "Added. ORDIS has reacted to the message." : res.body.error;
        if (res.status === 200) {
          messageInput.value = "";
          emojiInput.value = "";
          loadList();
        }
      });
    });
    [channelSelect, messageInput, emojiInput, roleSelect].forEach(function (node) {
      node.style.marginTop = "10px";
      form.appendChild(node);
    });
    form.appendChild(replaceLine);
    form.appendChild(replaceRoleLabel);
    form.appendChild(replaceRoleSelect);
    form.appendChild(add);
    form.lastChild.style.marginTop = "12px";
    form.appendChild(status);
    panel.appendChild(form);
    app.appendChild(panel);
    loadList();
  }

  function makeSelect(options, selected, emptyLabel) {
    var select = document.createElement("select");
    select.appendChild(new Option(emptyLabel, ""));
    options.forEach(function (o) {
      var opt = new Option(o.name, o.id);
      if (o.id === selected) opt.selected = true;
      select.appendChild(opt);
    });
    return select;
  }

  var match = /^\\/dashboard\\/guilds\\/(\\d{17,20})$/.exec(location.pathname);
  api("/api/dashboard/session").then(function (res) {
    if (res.status !== 200) return showLogin();
    if (match) {
      return api("/api/dashboard/guilds/" + match[1]).then(function (g) {
        if (g.status !== 200) {
          app.replaceChildren(el("p", g.body.error || "Could not load that server.", "error"));
          return;
        }
        showGuild(match[1], g.body);
      });
    }
    showServers(res.body);
  });
})();
</script>
</body>
</html>`;
