export const WATCHLIST_LIMIT = 25;
export const RIVEN_WATCH_LIMIT = 10;

async function readJson(kv, key, fallback) {
  const value = await kv.get(key, { type: "json" });
  return value ?? fallback;
}

async function writeJson(kv, key, value, options) {
  await kv.put(key, JSON.stringify(value), options);
}

export async function getGuildSettings(kv, guildId) {
  return readJson(kv, `settings:${guildId}`, {});
}

export async function setLogChannel(kv, guildId, channelId) {
  const settings = await getGuildSettings(kv, guildId);
  if (channelId) settings.logChannelId = channelId;
  else delete settings.logChannelId;
  await writeJson(kv, `settings:${guildId}`, settings);
}

export async function setGuildSetting(kv, guildId, key, value) {
  const settings = await getGuildSettings(kv, guildId);
  if (value === null || value === undefined) delete settings[key];
  else settings[key] = value;
  await writeJson(kv, `settings:${guildId}`, settings);
}

export async function nextCaseNumber(kv, guildId) {
  const key = `case-seq:${guildId}`;
  const current = Number(await kv.get(key)) || 0;
  const next = current + 1;
  await kv.put(key, String(next));
  return next;
}

export async function saveCase(kv, guildId, entry) {
  const caseNumber = await nextCaseNumber(kv, guildId);
  await writeJson(kv, `case:${guildId}:${caseNumber}`, { ...entry, caseNumber, createdAt: new Date().toISOString() });
  return caseNumber;
}

export async function addWarning(kv, guildId, userId, entry) {
  const key = `warnings:${guildId}:${userId}`;
  const warnings = await readJson(kv, key, []);
  const id = warnings.reduce((max, w) => Math.max(max, w.id), 0) + 1;
  warnings.push({ id, ...entry, createdAt: new Date().toISOString(), clearedAt: null });
  await writeJson(kv, key, warnings);
  return warnings;
}

export async function listWarnings(kv, guildId, userId) {
  return readJson(kv, `warnings:${guildId}:${userId}`, []);
}

export async function clearWarnings(kv, guildId, userId) {
  const key = `warnings:${guildId}:${userId}`;
  const warnings = await readJson(kv, key, []);
  const now = new Date().toISOString();
  let cleared = 0;
  for (const warning of warnings) {
    if (!warning.clearedAt) {
      warning.clearedAt = now;
      cleared += 1;
    }
  }
  if (cleared > 0) await writeJson(kv, key, warnings);
  return cleared;
}

export async function getWatchlist(kv, userId) {
  return readJson(kv, `watch:${userId}`, []);
}

export async function upsertWatch(kv, userId, { slug, name, targetPlatinum }) {
  const list = await getWatchlist(kv, userId);
  const existing = list.find(entry => entry.slug === slug);
  if (existing) {
    existing.name = name;
    existing.targetPlatinum = targetPlatinum;
    await writeJson(kv, `watch:${userId}`, list);
    return "updated";
  }
  if (list.length >= WATCHLIST_LIMIT) return "limit";
  list.push({ slug, name, targetPlatinum, createdAt: new Date().toISOString() });
  await writeJson(kv, `watch:${userId}`, list);
  return "added";
}

export async function removeWatch(kv, userId, slug) {
  const list = await getWatchlist(kv, userId);
  const next = list.filter(entry => entry.slug !== slug);
  if (next.length === list.length) return false;
  await writeJson(kv, `watch:${userId}`, next);
  return true;
}

export async function getRivenWatches(kv, userId) {
  return readJson(kv, `riven:${userId}`, []);
}

export async function addRivenWatch(kv, userId, entry) {
  const list = await getRivenWatches(kv, userId);
  if (list.length >= RIVEN_WATCH_LIMIT) return null;
  const id = list.reduce((max, w) => Math.max(max, w.id), 0) + 1;
  list.push({ id, ...entry, createdAt: new Date().toISOString() });
  await writeJson(kv, `riven:${userId}`, list);
  return id;
}

export async function removeRivenWatch(kv, userId, id) {
  const list = await getRivenWatches(kv, userId);
  const next = list.filter(entry => entry.id !== id);
  if (next.length === list.length) return false;
  await writeJson(kv, `riven:${userId}`, next);
  return true;
}

export async function cacheGet(kv, key) {
  return readJson(kv, `cache:${key}`, null);
}

export async function cachePut(kv, key, value, ttlSeconds) {
  await writeJson(kv, `cache:${key}`, value, { expirationTtl: Math.max(60, ttlSeconds) });
}
