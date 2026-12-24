import { normalizeWarframeAccountId, parsePublicProfileSnapshot, profileEndpointForPlatform } from "./warframe-profile.js";

const SYNC_COOLDOWN_MS = 10 * 60 * 1000;
const TOKEN_TTL_MS = 30 * 60 * 1000;
const MAX_JOBS_PER_RUN = 5;

function nowIso() { return new Date().toISOString(); }
function plusMs(ms) { return new Date(Date.now() + ms).toISOString(); }
function normalizePlatform(value) {
  const p = String(value || "").toLowerCase().trim();
  return ["pc","psn","xbox","switch","mobile"].includes(p) ? p : null;
}
function safeJson(value, fallback) {
  if (value == null) return fallback;
  if (typeof value === "object") return value;
  try { return JSON.parse(String(value)); } catch { return fallback; }
}

function summarizeSnapshot(profile) {
  // profile is the raw Results[0] object (public profile payload)
  const p = profile && typeof profile === "object" ? profile : {};
  const num = (v) => Number.isFinite(Number(v)) ? Number(v) : null;
  const arrLen = (v) => Array.isArray(v) ? v.length : null;
  return {
    displayName: p.DisplayName || p.displayName || p.PlayerName || null,
    masteryRank: num(p.PlayerLevel ?? p.playerLevel ?? p.MasteryRank ?? p.masteryRank),
    clanName: p.GuildName || p.guildName || p.ClanName || null,
    missionsCompleted: num(p.MissionsCompleted ?? p.missionsCompleted),
    questCount: arrLen(p.Quests ?? p.quests),
    intrinsicCount: arrLen(p.Intrinsics ?? p.intrinsics),
    loadoutCount: arrLen(p.LoadOutInventory?.LoadOutPresets ?? p.loadoutPresets),
    suitCount: arrLen(p.Suits ?? p.suits),
    weaponCount: arrLen(p.LongGuns ?? p.longGuns) != null || arrLen(p.Pistols ?? p.pistols) != null || arrLen(p.Melee ?? p.melee) != null
      ? (arrLen(p.LongGuns ?? p.longGuns) || 0) + (arrLen(p.Pistols ?? p.pistols) || 0) + (arrLen(p.Melee ?? p.melee) || 0)
      : null,
    // raw key list for diagnostics only
    keys: Object.keys(p).slice(0, 30)
  };
}

function diffSummaries(prev, next) {
  const changes = [];
  if (!prev || !next) return changes;
  const fields = [
    ["masteryRank","Mastery Rank"],
    ["clanName","Clan"],
    ["missionsCompleted","Missions completed"],
    ["questCount","Quests"],
    ["intrinsicCount","Intrinsics"],
    ["suitCount","Warframes"],
    ["weaponCount","Weapons"],
  ];
  for (const [k,label] of fields) {
    const a = prev[k]; const b = next[k];
    if (b == null) continue; // unavailable in new snapshot
    if (a == null && b != null) { changes.push({ field:k, label, before:a, after:b }); continue; }
    if (a !== b) changes.push({ field:k, label, before:a, after:b });
  }
  return changes;
}

export function createSyncService(db) {
  async function first(sql, ...params) { return await db.prepare(sql).bind(...params).first(); }
  async function run(sql, ...params) { return await db.prepare(sql).bind(...params).run(); }
  async function all(sql, ...params) { const r = await db.prepare(sql).bind(...params).all(); return r.results || []; }

  async function getLinkedAccount(guildId, discordUserId) {
    return await first(`SELECT * FROM warframe_accounts WHERE guild_id=? AND discord_user_id=? AND status='linked' LIMIT 1`, guildId, discordUserId);
  }

  async function createSyncToken(guildId, discordUserId, { platform } = {}) {
    const account = await getLinkedAccount(guildId, discordUserId);
    if (!account) return { ok:false, error:"not_linked", message:"Link and verify your Warframe account first." };
    const token = crypto.randomUUID().replace(/-/g,"") + crypto.randomUUID().replace(/-/g,"").slice(0,8);
    const now = nowIso();
    const expiresAt = plusMs(TOKEN_TTL_MS);
    const plat = normalizePlatform(platform) || account.platform || null;
    await run(`INSERT INTO clan_sync_tokens (token,guild_id,discord_user_id,platform,created_at,expires_at) VALUES (?,?,?,?,?,?)`,
      token, guildId, discordUserId, plat, now, expiresAt);
    return { ok:true, token, expiresAt, guildId, discordUserId, platform: plat };
  }

  async function getActiveToken(token) {
    if (!token || typeof token !== "string" || token.length < 20) return null;
    return await first(`SELECT * FROM clan_sync_tokens WHERE token=? AND revoked_at IS NULL AND expires_at > ?`, token, nowIso());
  }

  async function revokeToken(token, discordUserId) {
    const row = await getActiveToken(token);
    if (!row || row.discord_user_id !== discordUserId) return { ok:false, error:"not_found" };
    await run(`UPDATE clan_sync_tokens SET revoked_at=? WHERE token=?`, nowIso(), token);
    return { ok:true };
  }

  async function recordCompanionSnapshot({ token, platform, accountId, profilePayload, source = "browser_companion" }) {
    const t = await getActiveToken(token);
    if (!t) return { ok:false, error:"invalid_token", message:"Sync token is invalid or expired." };
    const guildId = t.guild_id;
    const discordUserId = t.discord_user_id;
    const account = await getLinkedAccount(guildId, discordUserId);
    if (!account) return { ok:false, error:"not_linked", message:"Linked account not found." };

    const plat = normalizePlatform(platform) || normalizePlatform(t.platform) || normalizePlatform(account.platform);
    if (!plat) return { ok:false, error:"invalid_platform", message:"Platform is required." };

    const id = normalizeWarframeAccountId(accountId);
    if (!id) return { ok:false, error:"invalid_account_id", message:"A valid public Warframe account ID is required." };

    // Identity validation: if account already has a warframe_account_id, require match.
    if (account.warframe_account_id && normalizeWarframeAccountId(account.warframe_account_id) !== id) {
      return { ok:false, error:"account_mismatch", message:"Submitted account ID does not match the verified linked account." };
    }

    // Parse/validate profile payload
    let profileObj;
    try {
      profileObj = typeof profilePayload === "string" ? JSON.parse(profilePayload) : profilePayload;
    } catch {
      return { ok:false, error:"invalid_payload", message:"Profile payload is not valid JSON." };
    }
    let parsed;
    try {
      parsed = parsePublicProfileSnapshot(profileObj);
    } catch (e) {
      return { ok:false, error:"invalid_profile", message: String(e?.message || e) };
    }

    // Validate profile identity against linked account
    const submittedName = String(parsed.displayName || "").trim().toLowerCase();
    const linkedName = String(account.warframe_ign || "").trim().toLowerCase();
    if (linkedName && submittedName && linkedName !== submittedName) {
      return { ok:false, error:"name_mismatch", message:"Profile display name does not match the verified linked account." };
    }

    // Prevent replacing valid data with empty response
    const raw = profileObj?.Results?.[0] || profileObj?.results?.[0] || profileObj?.profile || profileObj;
    const summary = summarizeSnapshot(raw);
    if (!summary.displayName && summary.masteryRank == null) {
      return { ok:false, error:"empty_profile", message:"Profile payload contained no usable data." };
    }

    const prev = await first(`SELECT * FROM clan_profile_sync WHERE guild_id=? AND discord_user_id=?`, guildId, discordUserId);
    const prevSummary = safeJson(prev?.snapshot_json, null);
    const changes = diffSummaries(prevSummary, summary);
    const now = nowIso();
    const snapshotJson = JSON.stringify(summary);
    const rawJson = JSON.stringify({ summary, source, capturedAt: now, accountId: id }); // minimal, no full raw dump

    // Ensure member row exists (FK)
    await run(`INSERT INTO clan_members (guild_id, discord_user_id, status) VALUES (?, ?, 'pending') ON CONFLICT(guild_id, discord_user_id) DO NOTHING`, guildId, discordUserId);

    await run(
      `INSERT INTO clan_profile_snapshots (guild_id,discord_user_id,warframe_account_id,platform,profile_name,mastery_rank,snapshot_json,summary_json,source,captured_at)
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
      guildId, discordUserId, id, plat, summary.displayName, summary.masteryRank, rawJson, snapshotJson, source, now
    );
    const snapRow = await first(`SELECT id FROM clan_profile_snapshots WHERE guild_id=? AND discord_user_id=? ORDER BY id DESC LIMIT 1`, guildId, discordUserId);
    const snapId = snapRow?.id ?? null;

    // Upsert clan_profile_sync
    await run(
      `INSERT INTO clan_profile_sync (guild_id,discord_user_id,warframe_account_id,platform,profile_name,mastery_rank,snapshot_json,last_synced_at,last_sync_status,last_sync_error,updated_at,last_snapshot_id,last_attempt_at,consecutive_failures,sync_source)
       VALUES (?,?,?,?,?,?,?,?, 'ok', NULL, ?, ?, ?, 0, ?)
       ON CONFLICT(guild_id, discord_user_id) DO UPDATE SET
         warframe_account_id=excluded.warframe_account_id,
         platform=excluded.platform,
         profile_name=excluded.profile_name,
         mastery_rank=excluded.mastery_rank,
         snapshot_json=excluded.snapshot_json,
         last_synced_at=excluded.last_synced_at,
         last_sync_status='ok',
         last_sync_error=NULL,
         updated_at=excluded.updated_at,
         last_snapshot_id=excluded.last_snapshot_id,
         last_attempt_at=excluded.last_attempt_at,
         consecutive_failures=0,
         sync_source=excluded.sync_source`,
      guildId, discordUserId, id, plat, summary.displayName, summary.masteryRank, snapshotJson, now, now, snapId, now, source
    );

    // If account had no accountId stored, store it (safe, matches verified identity)
    if (!account.warframe_account_id) {
      await run(`UPDATE warframe_accounts SET warframe_account_id=?, updated_at=? WHERE guild_id=? AND discord_user_id=? AND status='linked' AND (warframe_account_id IS NULL OR warframe_account_id='')`,
        id, now, guildId, discordUserId);
    }

    await run(`UPDATE clan_sync_tokens SET last_seen_at=?, used_at=COALESCE(used_at,?) WHERE token=?`, now, now, token);

    return { ok:true, guildId, discordUserId, platform: plat, accountId: id, summary, changes, snapshotId: snapId, syncedAt: now };
  }

  async function getSyncStatus(guildId, discordUserId) {
    const sync = await first(`SELECT * FROM clan_profile_sync WHERE guild_id=? AND discord_user_id=?`, guildId, discordUserId);
    const snapshots = await all(`SELECT id,platform,profile_name,mastery_rank,summary_json,source,captured_at FROM clan_profile_snapshots WHERE guild_id=? AND discord_user_id=? ORDER BY id DESC LIMIT 10`, guildId, discordUserId);
    const jobs = await all(`SELECT * FROM clan_sync_jobs WHERE guild_id=? AND discord_user_id=? ORDER BY id DESC LIMIT 10`, guildId, discordUserId);
    return {
      sync: sync ? { ...sync, snapshot_json: safeJson(sync.snapshot_json, {}) } : null,
      snapshots: snapshots.map(s => ({ ...s, summary: safeJson(s.summary_json, {}) })),
      jobs
    };
  }

  async function queueSyncJob(guildId, discordUserId, { requestedBy = null, source = "manual" } = {}) {
    const account = await getLinkedAccount(guildId, discordUserId);
    if (!account) return { ok:false, error:"not_linked", message:"Link and verify your Warframe account first." };
    // dedupe pending
    const existing = await first(`SELECT id FROM clan_sync_jobs WHERE guild_id=? AND discord_user_id=? AND status IN ('pending','running') LIMIT 1`, guildId, discordUserId);
    if (existing) return { ok:true, queued:false, jobId: existing.id, message:"A sync job is already pending." };
    const now = nowIso();
    await run(`INSERT INTO clan_sync_jobs (guild_id,discord_user_id,job_type,status,source,requested_by_discord_user_id,run_after,created_at,updated_at) VALUES (?,?, 'refresh','pending',?,?,?, ?,?)`,
      guildId, discordUserId, source, requestedBy, now, now, now);
    const row = await first(`SELECT id FROM clan_sync_jobs WHERE guild_id=? AND discord_user_id=? ORDER BY id DESC LIMIT 1`, guildId, discordUserId);
    return { ok:true, queued:true, jobId: row?.id ?? null };
  }

  async function processDueJobs({ limit = MAX_JOBS_PER_RUN } = {}) {
    const now = nowIso();
    const due = await all(
      `SELECT j.*, s.warframe_account_id, s.platform, s.last_synced_at, s.consecutive_failures
       FROM clan_sync_jobs j
       LEFT JOIN clan_profile_sync s ON s.guild_id=j.guild_id AND s.discord_user_id=j.discord_user_id
       WHERE j.status='pending' AND j.run_after <= ?
       ORDER BY j.run_after ASC, j.id ASC LIMIT ?`, now, Math.max(1, Math.min(20, limit)));
    const results = [];
    for (const job of due) {
      await run(`UPDATE clan_sync_jobs SET status='running', updated_at=?, attempts=attempts+1 WHERE id=? AND status='pending'`, now, job.id);
      const accountId = normalizeWarframeAccountId(job.warframe_account_id);
      const platform = normalizePlatform(job.platform);
      if (!accountId || !platform) {
        await run(`UPDATE clan_sync_jobs SET status='blocked', error=?, updated_at=?, completed_at=? WHERE id=?`,
          "Missing account ID/platform. Connect via browser companion.", nowIso(), nowIso(), job.id);
        results.push({ id: job.id, status: "blocked", reason: "missing_handle" });
        continue;
      }
      // server-side fetch (best effort). If blocked, mark blocked but keep job record; browser companion remains primary.
      try {
        const url = profileEndpointForPlatform(platform);
        if (!url) throw new Error("Unsupported platform.");
        const res = await fetch(`${url}?playerId=${encodeURIComponent(accountId)}`, {
          headers: { "accept":"application/json,text/plain,*/*", "user-agent":"Mozilla/5.0 (compatible; CephalonVeyl/1.0)" }
        });
        if (!res.ok) {
          const err = `HTTP ${res.status}`;
          const blocked = res.status === 403 || res.status === 429;
          const failures = Number(job.consecutive_failures || 0) + 1;
          const backoffMs = Math.min(6 * 60 * 60 * 1000, SYNC_COOLDOWN_MS * Math.pow(2, Math.min(failures, 6)));
          await run(`UPDATE clan_profile_sync SET last_sync_status='error', last_sync_error=?, last_attempt_at=?, consecutive_failures=?, updated_at=?, next_sync_at=? WHERE guild_id=? AND discord_user_id=?`,
            err, nowIso(), failures, nowIso(), plusMs(backoffMs), job.guild_id, job.discord_user_id);
          await run(`UPDATE clan_sync_jobs SET status=?, error=?, updated_at=?, completed_at=? WHERE id=?`,
            blocked ? "blocked" : "failed", err, nowIso(), nowIso(), job.id);
          results.push({ id: job.id, status: blocked ? "blocked" : "failed", error: err });
          continue;
        }
        const payload = await res.json().catch(() => null);
        const parsed = parsePublicProfileSnapshot(payload);
        const raw = payload?.Results?.[0] || payload?.results?.[0] || payload;
        const summary = summarizeSnapshot(raw);
        // reuse record path by writing directly
        const prev = await first(`SELECT * FROM clan_profile_sync WHERE guild_id=? AND discord_user_id=?`, job.guild_id, job.discord_user_id);
        const changes = diffSummaries(safeJson(prev?.snapshot_json, null), summary);
        const ts = nowIso();
        const summaryJson = JSON.stringify(summary);
        const snapJson = JSON.stringify({ summary, source: "server_fetch", capturedAt: ts, accountId });
        await run(`INSERT INTO clan_profile_snapshots (guild_id,discord_user_id,warframe_account_id,platform,profile_name,mastery_rank,snapshot_json,summary_json,source,captured_at) VALUES (?,?,?,?,?,?,?,?,?,?)`,
          job.guild_id, job.discord_user_id, accountId, platform, summary.displayName, summary.masteryRank, snapJson, summaryJson, "server_fetch", ts);
        const snapRow = await first(`SELECT id FROM clan_profile_snapshots WHERE guild_id=? AND discord_user_id=? ORDER BY id DESC LIMIT 1`, job.guild_id, job.discord_user_id);
        await run(`UPDATE clan_profile_sync SET profile_name=?, mastery_rank=?, snapshot_json=?, last_synced_at=?, last_sync_status='ok', last_sync_error=NULL, updated_at=?, last_snapshot_id=?, last_attempt_at=?, consecutive_failures=0, sync_source='server_fetch', next_sync_at=? WHERE guild_id=? AND discord_user_id=?`,
          summary.displayName, summary.masteryRank, summaryJson, ts, ts, snapRow?.id ?? null, ts, plusMs(SYNC_COOLDOWN_MS), job.guild_id, job.discord_user_id);
        await run(`UPDATE clan_sync_jobs SET status='done', updated_at=?, completed_at=? WHERE id=?`, ts, ts, job.id);
        results.push({ id: job.id, status: "done", changes: changes.length });
      } catch (e) {
        const err = String(e?.message || e).slice(0, 200);
        await run(`UPDATE clan_sync_jobs SET status='failed', error=?, updated_at=?, completed_at=? WHERE id=?`, err, nowIso(), nowIso(), job.id);
        results.push({ id: job.id, status: "failed", error: err });
      }
    }
    return { ok:true, processed: results.length, results };
  }

  return {
    createSyncToken, getActiveToken, revokeToken,
    recordCompanionSnapshot, getSyncStatus, queueSyncJob, processDueJobs,
    summarizeSnapshot, diffSummaries
  };
}
