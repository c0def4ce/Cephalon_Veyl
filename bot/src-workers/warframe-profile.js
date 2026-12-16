const PROFILE_ENDPOINTS = Object.freeze({
  pc: "https://api.warframe.com/cdn/getProfileViewingData.php",
  psn: "https://api-ps4.warframe.com/cdn/getProfileViewingData.php",
  xbox: "https://api-xb1.warframe.com/cdn/getProfileViewingData.php",
  switch: "https://api-swi.warframe.com/cdn/getProfileViewingData.php",
  mobile: "https://api-mob.warframe.com/cdn/getProfileViewingData.php"
});

export function profileEndpointForPlatform(platform) {
  return PROFILE_ENDPOINTS[String(platform || "").toLowerCase()] || null;
}

export function normalizeWarframeAccountId(value) {
  const id = String(value ?? "").trim();
  if (!id) return null;
  // Account IDs are public identifiers; keep conservative.
  if (id.length > 128 || !/^[A-Za-z0-9._:-]+$/.test(id)) return null;
  return id;
}

export function parsePublicProfileSnapshot(payload) {
  const profile = payload?.Results?.[0] || payload?.results?.[0] || payload?.profile || payload;
  if (!profile || typeof profile !== "object") throw new Error("Profile payload missing Results[0].");
  const displayName = profile.DisplayName || profile.displayName || profile.PlayerName || null;
  const masteryRank = Number.isFinite(Number(profile.PlayerLevel ?? profile.playerLevel ?? profile.MasteryRank ?? profile.masteryRank))
    ? Number(profile.PlayerLevel ?? profile.playerLevel ?? profile.MasteryRank ?? profile.masteryRank)
    : null;
  const clanName = profile.GuildName || profile.guildName || profile.ClanName || null;
  return {
    displayName: displayName ? String(displayName).slice(0,64) : null,
    masteryRank,
    clanName: clanName ? String(clanName).slice(0,64) : null,
    // Keep snapshot small and non-sensitive.
    rawKeys: Object.keys(profile).slice(0, 20)
  };
}

export async function fetchPublicProfileSnapshot({ platform, accountId, username, fetchImpl = fetch }) {
  const endpoint = profileEndpointForPlatform(platform);
  const id = normalizeWarframeAccountId(accountId);
  const name = String(username ?? "").trim();
  if (!id && !name) throw new Error("A Warframe account/player ID or username is required.");
  const urls = [];
  if (id && endpoint) urls.push(`${endpoint}?playerId=${encodeURIComponent(id)}`);
  if (id) urls.push(`https://content.warframe.com/dynamic/getProfileViewingData.php?playerId=${encodeURIComponent(id)}`);
  if (name) urls.push(`https://content.warframe.com/dynamic/getProfileViewingData.php?n=${encodeURIComponent(name)}`);
  let lastStatus = null;
  for (const url of [...new Set(urls)]) {
    const res = await fetchImpl(url, {
      headers: {
        "accept": "application/json,text/plain,*/*",
        "user-agent": "Mozilla/5.0 (compatible; CephalonVeyl/1.0; +https://cephalon-veyl.c0def4ce.workers.dev)",
        "accept-language": "en-US,en;q=0.9"
      }
    });
    if (!res.ok) { lastStatus = res.status; continue; }
    const text = await res.text();
    let payload;
    try { payload = JSON.parse(text); } catch { continue; }
    try {
      const snapshot = parsePublicProfileSnapshot(payload);
      return { snapshot, source: url };
    } catch { continue; }
  }
  const hint = lastStatus === 403 ? " The public profile endpoint blocked the request (common from server-side fetches) or the account/platform/ID is wrong." : "";
  throw new Error(`Profile fetch failed (${lastStatus ?? "unknown"}).${hint}`);
}
