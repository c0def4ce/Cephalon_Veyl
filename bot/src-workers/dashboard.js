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
const STATE_COOKIE = "veyl_oauth_state";
const SESSION_COOKIE = "veyl_session";
const NEXT_COOKIE = "veyl_oauth_next";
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

function corsHeaders(request) {
  const origin = request.headers.get("Origin") || "";
  const allow = origin.startsWith("chrome-extension://") || origin.startsWith("moz-extension://") || origin.endsWith(".workers.dev") || origin === "https://warframe.com" || origin.endsWith(".warframe.com") ? origin : "";
  return allow ? { "Access-Control-Allow-Origin": allow, "Access-Control-Allow-Methods": "GET,POST,OPTIONS", "Access-Control-Allow-Headers": "Content-Type,Authorization", "Vary": "Origin" } : { "Vary": "Origin" };
}
function json(data, status = 200, headers = {}, request = null) {
  const cors = request ? corsHeaders(request) : {};
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...cors, ...headers }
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

function safeNext(url) {
  const raw = String(url.searchParams.get("next") || "").trim();
  if (!raw) return "/";
  if (raw.startsWith("/") && !raw.startsWith("//")) return raw.slice(0, 300);
  return "/dashboard";
}

async function handleLogin(request, env) {
  const url = new URL(request.url);
  const state = randomId(16);
  const next = safeNext(url);
  const params = new URLSearchParams({
    client_id: env.DISCORD_CLIENT_ID,
    redirect_uri: redirectUri(url),
    response_type: "code",
    scope: "identify guilds",
    state
  });
  return redirect(`${OAUTH_AUTHORIZE}?${params}`, [
    setCookie(STATE_COOKIE, state, { maxAge: 600 }),
    setCookie(NEXT_COOKIE, encodeURIComponent(next), { maxAge: 600 })
  ]);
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

  const next = decodeURIComponent(cookieValue(request, NEXT_COOKIE) || "/dashboard");
  const safe = (next.startsWith("/") && !next.startsWith("//")) ? next : "/dashboard";
  return redirect(safe, [
    setCookie(SESSION_COOKIE, sessionId, { maxAge: SESSION_TTL_S }),
    clearCookie(STATE_COOKIE),
    clearCookie(NEXT_COOKIE)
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
  if (!guild || !me) return json({ error: "CEPHALON VEYL is not in that server." }, 404);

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
      return json({ error: "That role cannot be given by CEPHALON VEYL." }, 400);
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
      return json({ error: "CEPHALON VEYL needs View Channel and Send Messages in that channel." }, 400);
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
          return json({ error: "CEPHALON VEYL needs View Channel and Send Messages in each notification channel." }, 400);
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
    return json({ error: "CEPHALON VEYL cannot give that role." }, 400);
  }
  const replaceRoleIds = [...new Set((Array.isArray(body.replaceRoleIds) ? body.replaceRoleIds : [])
    .map(String)
    .filter(id => id !== roleId))];
  for (const replaceRoleId of replaceRoleIds) {
    const replaceRole = roles.get(replaceRoleId);
    if (!replaceRole || replaceRole.managed || replaceRoleId === guildId || replaceRole.position >= botTop) {
      return json({ error: "CEPHALON VEYL cannot remove one of the selected replacement roles." }, 400);
    }
  }
  const message = await discordOrNull(env, "GET", `/channels/${channelId}/messages/${messageId}`);
  if (!message) return json({ error: "That message was not found in the chosen channel." }, 400);

  try {
    await discord(env, "PUT", `/channels/${channelId}/messages/${messageId}/reactions/${emojiPathSegment(emoji)}/@me`);
  } catch {
    return json({ error: "CEPHALON VEYL could not add that emoji. Check it is a standard emoji or one from this server, and that CEPHALON VEYL can add reactions." }, 400);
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

  if (path === "/api/me/warframe-guilds" && request.method === "GET") {
    try {
      const session = await currentSession(request, env);
      if (!session) return json({ error: "Not signed in" }, 401);
      if (!env.CLAN_DB) return json({ error: "Clan database is not configured." }, 503);
      const rows = await env.CLAN_DB.prepare("SELECT guild_id, warframe_ign, platform, status, verified_at FROM warframe_accounts WHERE discord_user_id = ? AND status = 'linked' ORDER BY updated_at DESC LIMIT 20").bind(session.user.id).all();
      const linkedGuilds = (rows.results || []).map(r => ({ guildId: r.guild_id, warframeIgn: r.warframe_ign, platform: r.platform, status: r.status, verifiedAt: r.verified_at }));
      return json({ ok: true, linkedGuilds });
    } catch (e) {
      return json({ error: String(e?.message || e) }, 500);
    }
  }

  if (path === "/api/me/warframe" && request.method === "GET") {
    try {
      const session = await currentSession(request, env);
      if (!session) return json({ error: "Not signed in" }, 401);
      const guildId = String(url.searchParams.get("guildId") || "").trim();
      if (!/^\d{17,20}$/.test(guildId)) return json({ error: "A valid guildId is required." }, 400);
      // Self-only: allow if the signed-in user is in this guild (from session), or confirm via bot token.
      let inGuild = (session.guilds || []).some(g => g.id === guildId);
      if (!inGuild && env.DISCORD_TOKEN) {
        try {
          const memberCheck = await fetch(`https://discord.com/api/v10/guilds/${guildId}/members/${session.user.id}`, {
            headers: { Authorization: `Bot ${env.DISCORD_TOKEN}` }
          });
          inGuild = memberCheck.ok;
        } catch {}
      }
      if (!inGuild) return json({ error: "You are not in that server (or session is stale - sign in again on the dashboard)." }, 403);
      if (!env.CLAN_DB) return json({ error: "Clan database is not configured." }, 503);
      const { createClanStore } = await import("./clan.js");
      const store = createClanStore(env.CLAN_DB);
      const [linked, progress, sync, member] = await Promise.all([
        store.getLinkedIdentity(guildId, session.user.id),
        store.getProgress(guildId, session.user.id, { limit: 50 }),
        store.getProfileSync(guildId, session.user.id),
        store.getMember ? store.getMember(guildId, session.user.id) : Promise.resolve(null)
      ]);
      return json({
        ok: true,
        guildId,
        user: session.user,
        linked: linked || null,
        progress: progress?.ok ? { goals: progress.goals, stats: progress.stats } : { goals: [], stats: [], error: progress?.error || null },
        sync: sync || null,
        member: member || null
      });
    } catch (e) {
      return json({ error: String(e?.message || e) }, 500);
    }
  }

  if (path === "/api/link/profile-lookup" && request.method === "GET") {
    const session = await currentSession(request, env);
    if (!session) return json({ error: "Sign in to the dashboard first." }, 401);
    const platform = String(url.searchParams.get("platform") || "pc");
    const accountId = String(url.searchParams.get("accountId") || "");
    const username = String(url.searchParams.get("username") || "");
    const { fetchPublicProfileSnapshot } = await import("./warframe-profile.js");
    try {
      const result = await fetchPublicProfileSnapshot({ platform, accountId, username });
      return json({ ok: true, ...result });
    } catch (e) {
      return json({ error: String(e?.message || e) }, 400);
    }
  }

  if (path === "/api/link/verify-loadout" && request.method === "POST") {
    const session = await currentSession(request, env);
    if (!session) return json({ error: "Sign in to the dashboard first." }, 401);
    if (!(request.headers.get("Content-Type") ?? "").includes("application/json")) return json({ error: "JSON required" }, 415);
    const body = await request.json().catch(() => ({}));
    const guildId = String(body.guildId || "").trim();
    if (!/^\d{17,20}$/.test(guildId)) return json({ error: "A valid guild ID is required." }, 400);
    // Self-verification only; officer verification remains available via Discord /clan verify.
    const { createClanStore } = await import("./clan.js");
    if (!env.CLAN_DB) return json({ error: "Clan database is not configured." }, 503);
    const store = createClanStore(env.CLAN_DB);
    const result = await store.verifyLoadoutCode(guildId, session.user.id, {
      accountId: body.accountId,
      platform: body.platform,
      displayName: body.displayName,
      loadoutNames: Array.isArray(body.loadoutNames) ? body.loadoutNames : []
    });
    if (!result.ok) return json({ error: result.message || "Verification failed." }, 400);
    return json({ ok: true, message: `Linked ${result.linked.warframeIgn} (${result.linked.platform}) to your Discord account.`, linked: result.linked });
  }

  // Browser companion sync (token-authenticated; CORS allowed for extension)
  if (path === "/api/companion/submit" && request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders(request) });
  }
  if (path === "/api/companion/token" && request.method === "POST") {
    const session = await currentSession(request, env);
    if (!session) return json({ error: "Sign in to the dashboard first." }, 401, {}, request);
    if (!env.CLAN_DB) return json({ error: "Clan database is not configured." }, 503, {}, request);
    const body = (request.headers.get("Content-Type") ?? "").includes("application/json") ? await request.json().catch(() => ({})) : {};
    const guildId = String(body.guildId || "").trim();
    if (!/^\d{17,20}$/.test(guildId)) return json({ error: "A valid guildId is required." }, 400, {}, request);
    const inGuild = (session.guilds || []).some(g => g.id === guildId);
    if (!inGuild) return json({ error: "You are not in that server." }, 403, {}, request);
    const { createSyncService } = await import("./sync.js");
    const svc = createSyncService(env.CLAN_DB);
    const result = await svc.createSyncToken(guildId, session.user.id, { platform: body.platform });
    return json(result, result.ok ? 200 : 400, {}, request);
  }
  if (path === "/api/companion/submit" && request.method === "POST") {
    if (!env.CLAN_DB) return json({ error: "Clan database is not configured." }, 503, {}, request);
    const body = (request.headers.get("Content-Type") ?? "").includes("application/json") ? await request.json().catch(() => ({})) : {};
    const { createSyncService } = await import("./sync.js");
    const svc = createSyncService(env.CLAN_DB);
    const result = await svc.recordCompanionSnapshot({
      token: String(body.token || ""),
      platform: body.platform,
      accountId: body.accountId,
      profilePayload: body.profile,
      source: body.source || "browser_companion"
    });
    return json(result, result.ok ? 200 : 400, {}, request);
  }
  if (path === "/api/companion/status" && request.method === "GET") {
    const token = String(url.searchParams.get("token") || "");
    if (!env.CLAN_DB) return json({ error: "Clan database is not configured." }, 503, {}, request);
    const { createSyncService } = await import("./sync.js");
    const svc = createSyncService(env.CLAN_DB);
    const t = await svc.getActiveToken(token);
    if (!t) return json({ ok: false, error: "invalid_token" }, 401, {}, request);
    const status = await svc.getSyncStatus(t.guild_id, t.discord_user_id);
    return json({ ok: true, guildId: t.guild_id, discordUserId: t.discord_user_id, platform: t.platform, expiresAt: t.expires_at, ...status }, 200, {}, request);
  }
  if (path === "/api/me/sync" && request.method === "POST") {
    const session = await currentSession(request, env);
    if (!session) return json({ error: "Sign in to the dashboard first." }, 401, {}, request);
    if (!env.CLAN_DB) return json({ error: "Clan database is not configured." }, 503, {}, request);
    const body = (request.headers.get("Content-Type") ?? "").includes("application/json") ? await request.json().catch(() => ({})) : {};
    const guildId = String(body.guildId || "").trim();
    if (!/^\d{17,20}$/.test(guildId)) return json({ error: "A valid guildId is required." }, 400, {}, request);
    const inGuild = (session.guilds || []).some(g => g.id === guildId);
    if (!inGuild) return json({ error: "You are not in that server." }, 403, {}, request);
    const { createSyncService } = await import("./sync.js");
    const svc = createSyncService(env.CLAN_DB);
    const result = await svc.queueSyncJob(guildId, session.user.id, { requestedBy: session.user.id, source: "dashboard" });
    return json(result, result.ok ? 200 : 400, {}, request);
  }
  if (path === "/api/me/warframe/unlink" && request.method === "POST") {
    const session = await currentSession(request, env);
    if (!session) return json({ error: "Sign in to the dashboard first." }, 401, {}, request);
    if (!env.CLAN_DB) return json({ error: "Clan database is not configured." }, 503, {}, request);
    const body = (request.headers.get("Content-Type") ?? "").includes("application/json") ? await request.json().catch(() => ({})) : {};
    const guildId = String(body.guildId || "").trim();
    if (!/^\d{17,20}$/.test(guildId)) return json({ error: "A valid guildId is required." }, 400, {}, request);
    const inGuild = (session.guilds || []).some(g => g.id === guildId);
    if (!inGuild) return json({ error: "You are not in that server." }, 403, {}, request);
    const { createClanStore } = await import("./clan.js");
    const store = createClanStore(env.CLAN_DB);
    const result = await store.unlinkWarframeAccount(guildId, session.user.id, session.user.id, body.reason || "unlinked_from_dashboard");
    return json(result, result.ok ? 200 : 400, {}, request);
  }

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
<title>CEPHALON VEYL // Added</title>
<style>
body{margin:0;background:radial-gradient(ellipse at 80% 0%,rgba(56,228,245,.12),transparent 42%),#1d2228;color:#1d2228;font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:100vh}
main{max-width:520px;margin:20px;padding:28px;border:1px solid #c89e3c;background:#f5f6f8;clip-path:polygon(0 0,calc(100% - 14px) 0,100% 14px,100% 100%,14px 100%,0 calc(100% - 14px))}
h1{color:#1d2228;font-size:20px;letter-spacing:.1em;margin:0 0 12px;border-bottom:1px solid rgba(200,158,60,.45);padding-bottom:10px}
p{color:#4e5864;line-height:1.5}a{color:#008fa1;font-weight:600}
</style>
</head>
<body>
<main>
<h1>CEPHALON VEYL IS READY</h1>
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
<title>CEPHALON VEYL // Install not finished</title>
<style>
body{margin:0;background:radial-gradient(ellipse at 80% 0%,rgba(56,228,245,.12),transparent 42%),#1d2228;color:#1d2228;font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:100vh}
main{max-width:560px;margin:20px;padding:28px;border:1px solid #c89e3c;background:#f5f6f8;clip-path:polygon(0 0,calc(100% - 14px) 0,100% 14px,100% 100%,14px 100%,0 calc(100% - 14px))}
h1{color:#b54742;font-size:20px;letter-spacing:.08em;margin:0 0 12px;border-bottom:1px solid rgba(200,158,60,.45);padding-bottom:10px}
p{color:#4e5864;line-height:1.5}a{color:#008fa1;font-weight:600}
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
<title>CEPHALON VEYL // Server Settings</title>
<style>
:root{--bg:#232830;--panel:#f5f6f8;--panel-alt:#ebedf1;--line:#cfd5dd;--text:#1d2228;--muted:#58626e;--cyan:#00a8bd;--cyan-glow:#4ce4f5;--gold:#c59b38;--red:#b84640}
*{box-sizing:border-box}body{margin:0;background:radial-gradient(ellipse at 82% 0%,rgba(76,228,245,.12),transparent 40%),linear-gradient(180deg,#252b33,#1b2027);color:var(--text);font-family:system-ui,sans-serif;min-height:100vh}
header{display:flex;justify-content:space-between;align-items:center;padding:16px 28px;border-bottom:2px solid var(--gold);background:#1b2027;color:#f5f6f8}
header strong{color:#ffffff;letter-spacing:.14em}
header a{color:var(--cyan-glow)}
main{max-width:900px;margin:28px auto;padding:0 20px}
main>h2,main>a{color:#f5f6f8}
main>a{color:var(--cyan-glow);display:inline-block;margin-bottom:8px;text-decoration:none}
.panel{background:var(--panel);color:var(--text);border:1px solid rgba(197,155,56,.65);box-shadow:0 12px 30px rgba(0,0,0,.22);border-radius:0;padding:22px;margin-bottom:18px;clip-path:polygon(0 0,calc(100% - 14px) 0,100% 14px,100% 100%,14px 100%,0 calc(100% - 14px))}
.panel h3{margin-top:0;letter-spacing:.06em;border-bottom:1px solid rgba(197,155,56,.35);padding-bottom:8px}
a{color:var(--cyan);font-weight:600}
button{background:#232830;color:#ffffff;border:1px solid var(--gold);border-radius:0;padding:9px 16px;font-weight:600;letter-spacing:.08em;cursor:pointer;transition:.15s}
button:hover{border-color:var(--cyan-glow);color:var(--cyan-glow)}
button.secondary{background:#ffffff;color:var(--text);border:1px solid var(--line)}
button.secondary:hover{border-color:var(--cyan);color:var(--cyan)}
button:disabled{opacity:.55;cursor:wait}
label{display:block;margin:14px 0 6px;color:var(--muted);font-size:13px;font-weight:600}
select,input[type=number],input:not([type]),textarea{width:100%;padding:9px 10px;background:#ffffff;color:var(--text);border:1px solid var(--line);border-radius:0;font-family:inherit;font-size:14px}
select:focus,input:focus,textarea:focus{outline:1px solid var(--cyan);border-color:var(--cyan)}
.check-line{display:flex;align-items:center;gap:8px;color:var(--text);margin:6px 0;font-weight:500;cursor:pointer}
.rule-card{background:var(--panel-alt);border:1px solid var(--line);border-left:3px solid var(--gold);padding:14px;margin-top:12px}
.exempt-list{max-height:180px;overflow:auto;border:1px solid var(--line);background:#ffffff;padding:8px 10px}
.row{display:flex;justify-content:space-between;align-items:center;gap:10px;padding:12px 0;border-bottom:1px solid var(--line)}
.row:last-child{border-bottom:0}.muted{color:var(--muted);font-size:14px;font-weight:400}.error{color:var(--red);font-weight:600}.ok{color:#008294;font-weight:600}
</style>
</head>
<body>
<header><strong>CEPHALON VEYL // SERVER SETTINGS</strong><span id="who"></span></header>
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
    panel.appendChild(el("p", "Sign in with Discord to manage CEPHALON VEYL in servers where you have Manage Server."));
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
        row.appendChild(el("span", "CEPHALON VEYL not added", "muted"));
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
      var line = el("label", undefined, "check-line");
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
      status.className = "muted";
      status.textContent = "Saving…";
      save.disabled = true;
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
        status.textContent = res.status === 200 ? "Saved." : ((res.body && res.body.error) || "Could not save.");
      }).catch(function () {
        status.className = "error";
        status.textContent = "Could not save.";
      }).finally(function () {
        save.disabled = false;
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

    var masterLine = el("label", undefined, "check-line");
    masterLine.style.margin = "0";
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
      var card = el("div", undefined, "rule-card");

      var head = el("label", undefined, "check-line");
      head.style.margin = "0";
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
        card.appendChild(area);
        extra.field = area;
      }
      if (spec.extra === "threshold") {
        card.appendChild(el("label", "Mentions needed"));
        var threshold = document.createElement("input");
        threshold.type = "number";
        threshold.min = "1";
        threshold.max = "100";
        threshold.value = String(rule.threshold);
        card.appendChild(threshold);
        extra.field = threshold;
      }
      if (spec.extra === "spam") {
        card.appendChild(el("label", "Identical messages needed"));
        var count = document.createElement("input");
        count.type = "number";
        count.min = "2";
        count.max = "50";
        count.value = String(rule.threshold);
        card.appendChild(count);
        card.appendChild(el("label", "Window in seconds"));
        var windowInput = document.createElement("input");
        windowInput.type = "number";
        windowInput.min = "2";
        windowInput.max = "300";
        windowInput.value = String(rule.windowSeconds);
        card.appendChild(windowInput);
        extra.field = count;
        extra.window = windowInput;
      }

      controls[spec.key] = { box: box, action: action, timeout: timeout, extra: extra };
      panel.appendChild(card);
    });

    panel.appendChild(el("label", "Channels exempt from auto-moderation"));
    var exemptWrap = el("div", undefined, "exempt-list");
    var exemptBoxes = {};
    data.textChannels.forEach(function (channel) {
      var line = el("label", undefined, "check-line");
      line.style.margin = "4px 0";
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
        if (spec.extra === "words") {
          rules[spec.key].words = String(control.extra.field.value || "").split(/\\r?\\n/).map(function (line) { return line.trim(); }).filter(Boolean);
        }
        if (spec.extra === "allow") {
          rules[spec.key].allow = String(control.extra.field.value || "").split(/[\\r\\n,\\s]+/).map(function (host) { return host.trim(); }).filter(Boolean);
        }
        if (spec.extra === "threshold") rules[spec.key].threshold = Number(control.extra.field.value) || 5;
        if (spec.extra === "spam") {
          rules[spec.key].threshold = Number(control.extra.field.value) || 5;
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
      var payload;
      try {
        payload = collect();
      } catch (error) {
        status.className = "error";
        status.textContent = "Could not read auto-moderation settings.";
        save.disabled = false;
        return;
      }
      api("/api/dashboard/guilds/" + id, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ automod: payload })
      }).then(function (res) {
        status.className = res.status === 200 ? "ok" : "error";
        status.textContent = res.status === 200
          ? (payload.enabled ? "Auto-moderation enabled and saved." : "Auto-moderation saved (currently disabled).")
          : ((res.body && res.body.error) || "Could not save.");
      }).catch(function () {
        status.className = "error";
        status.textContent = "Could not save.";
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
    panel.appendChild(el("p", "Choose a channel for each feed. CEPHALON VEYL posts only when something changes, not on every check. Leave a feed on Off to disable it.", "muted"));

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
      save.disabled = true;
      var payload = {};
      Object.keys(selects).forEach(function (key) { payload[key] = selects[key].value || null; });
      api("/api/dashboard/guilds/" + id, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ notifyChannels: payload })
      }).then(function (res) {
        status.className = res.status === 200 ? "ok" : "error";
        status.textContent = res.status === 200 ? "Saved. New changes will be posted to the selected channels." : ((res.body && res.body.error) || "Could not save.");
      }).catch(function () {
        status.className = "error";
        status.textContent = "Could not save.";
      }).finally(function () {
        save.disabled = false;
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
    var emojiInput = document.createElement("input");
    emojiInput.placeholder = "Emoji, such as a standard emoji";
    var roleSelect = makeSelect(data.roles, null, "Choose role");
    var replaceLine = el("label", undefined, "check-line");
    replaceLine.style.margin = "12px 0";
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
    var status = el("p", "", "muted");
    var add = el("button", "Add reaction role");
    add.addEventListener("click", function () {
      status.className = "muted";
      status.textContent = "Saving…";
      add.disabled = true;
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
        status.textContent = res.status === 200 ? "Added. CEPHALON VEYL has reacted to the message." : ((res.body && res.body.error) || "Could not add reaction role.");
        if (res.status === 200) {
          messageInput.value = "";
          emojiInput.value = "";
          loadList();
        }
      }).catch(function () {
        status.className = "error";
        status.textContent = "Could not add reaction role.";
      }).finally(function () {
        add.disabled = false;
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
