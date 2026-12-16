const PLATFORMS = Object.freeze(["pc", "psn", "xbox", "switch", "mobile"]);
const CHALLENGE_TTL_MS = 15 * 60 * 1000;
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no ambiguous 0/O/1/I

export const CLAN_PERMS = Object.freeze({
  VERIFY: "clan.verify",
  MANAGE_MEMBERS: "clan.manage_members",
  MANAGE_RANKS: "clan.manage_ranks",
  MANAGE_APPLICATIONS: "clan.manage_applications"
});

export function normalizeIgn(value) {
  return String(value ?? "").trim().normalize("NFC").toLowerCase();
}

export function cleanIgn(value) {
  return String(value ?? "").trim().normalize("NFC").replace(/\s+/g, " ").slice(0, 64);
}

export function normalizePlatform(value) {
  const p = String(value ?? "").trim().toLowerCase();
  return PLATFORMS.includes(p) ? p : null;
}

export function isValidIgn(value) {
  const ign = cleanIgn(value);
  // Warframe IGNs are visible names; keep conservative: printable, no control chars, 2-32 chars.
  return ign.length >= 2 && ign.length <= 32 && !/[^\p{L}\p{N} ._\-]/u.test(ign);
}

export function platformLabel(platform) {
  return ({ pc: "PC", psn: "PlayStation", xbox: "Xbox", switch: "Nintendo Switch", mobile: "Mobile" })[platform] ?? platform;
}

export function generateChallengeCode(bytes = 9) {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  let out = "";
  for (let i = 0; i < buf.length; i++) out += CODE_ALPHABET[buf[i] % CODE_ALPHABET.length];
  // format VEYL-XXXX-XXXX for readability
  return `VEYL-${out.slice(0, 4)}-${out.slice(4, 8)}`;
}

export async function sha256Hex(text) {
  const data = new TextEncoder().encode(String(text));
  const digest = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, "0")).join("");
}

function nowIso() {
  return new Date().toISOString();
}

function expiryIso(from = Date.now()) {
  return new Date(from + CHALLENGE_TTL_MS).toISOString();
}

function rowToChallenge(row) {
  if (!row) return null;
  return {
    id: row.id,
    guildId: row.guild_id,
    discordUserId: row.discord_user_id,
    warframeIgn: row.warframe_ign,
    warframeIgnNormalized: row.warframe_ign_normalized,
    platform: row.platform,
    status: row.status,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
    resolvedAt: row.resolved_at,
    resolvedByDiscordUserId: row.resolved_by_discord_user_id,
    observedIgn: row.observed_ign,
    observedPlatform: row.observed_platform,
    rejectionReason: row.rejection_reason
  };
}

export function createClanStore(db) {
  if (!db) throw new Error("CLAN_DB binding is not configured");

  function stmtFor(sql, binds) {
    const stmt = db.prepare(sql);
    if (stmt && typeof stmt.bind === "function") return stmt.bind(...binds);
    // node:sqlite (tests): no bind(); pass args to run/all
    return {
      run: () => stmt.run(...binds),
      all: () => stmt.all(...binds),
      first: () => (typeof stmt.get === "function" ? stmt.get(...binds) : (stmt.all(...binds)[0] ?? null))
    };
  }

  async function first(sql, ...binds) {
    const stmt = stmtFor(sql, binds);
    if (typeof stmt.first === "function") return await stmt.first();
    if (typeof stmt.get === "function") return stmt.get();
    const res = await stmt.all();
    if (Array.isArray(res)) return res[0] ?? null;
    return res?.results?.[0] ?? null;
  }

  async function all(sql, ...binds) {
    const stmt = stmtFor(sql, binds);
    const res = await stmt.all();
    if (Array.isArray(res)) return res;
    return res?.results ?? [];
  }

  async function run(sql, ...binds) {
    const stmt = stmtFor(sql, binds);
    return await stmt.run();
  }

  async function batch(statements) {
    if (typeof db.batch === "function") return await db.batch(statements);
    // fallback (tests / node:sqlite): run sequentially
    const results = [];
    for (const s of statements) results.push(await s.run());
    return results;
  }

  async function ensureMember(guildId, discordUserId) {
    await run(
      `INSERT INTO clan_members (guild_id, discord_user_id, status)
       VALUES (?, ?, 'pending')
       ON CONFLICT(guild_id, discord_user_id) DO NOTHING`,
      guildId, discordUserId
    );
  }

  async function getMember(guildId, discordUserId) {
    return await first(
      `SELECT m.*, r.name AS rank_name, r.discord_role_id AS rank_discord_role_id, r.position AS rank_position
       FROM clan_members m
       LEFT JOIN clan_ranks r ON r.guild_id = m.guild_id AND r.rank_key = m.rank_key
       WHERE m.guild_id = ? AND m.discord_user_id = ?`,
      guildId, discordUserId
    );
  }

function rowToApplication(row) {
  if (!row) return null;
  let answers = {};
  try { answers = row.answers_json ? JSON.parse(row.answers_json) : {}; } catch { answers = {}; }
  return {
    id: row.id,
    guildId: row.guild_id,
    discordUserId: row.discord_user_id,
    warframeIgn: row.warframe_ign ?? null,
    warframeIgnNormalized: row.warframe_ign_normalized ?? null,
    platform: row.platform ?? null,
    status: row.status,
    answers,
    reviewNote: row.review_note ?? null,
    reviewedByDiscordUserId: row.reviewed_by_discord_user_id ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    resolvedAt: row.resolved_at ?? null
  };
}

async function getApplicationById(guildId, applicationId) {
  const row = await first(`SELECT * FROM clan_applications WHERE guild_id = ? AND id = ?`, guildId, applicationId);
  return rowToApplication(row);
}

function rowToLinkedAccount(row) {
  if (!row) return null;
  return {
    id: row.id,
    guildId: row.guild_id,
    discordUserId: row.discord_user_id,
    warframeIgn: row.warframe_ign,
    warframeIgnNormalized: row.warframe_ign_normalized,
    platform: row.platform,
    status: row.status,
    verifiedByDiscordUserId: row.verified_by_discord_user_id ?? null,
    verifiedAt: row.verified_at ?? null,
    verificationMethod: row.verification_method ?? null,
    unlinkedAt: row.unlinked_at ?? null,
    unlinkedByDiscordUserId: row.unlinked_by_discord_user_id ?? null,
    unlinkReason: row.unlink_reason ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

async function getLinkedAccount(guildId, discordUserId) {
    return await first(
      `SELECT * FROM warframe_accounts
       WHERE guild_id = ? AND discord_user_id = ? AND status = 'linked'
       LIMIT 1`,
      guildId, discordUserId
    );
  }

  async function getLinkedAccountByIgn(guildId, normalizedIgn) {
    return await first(
      `SELECT * FROM warframe_accounts
       WHERE guild_id = ? AND warframe_ign_normalized = ? AND status = 'linked'
       LIMIT 1`,
      guildId, normalizedIgn
    );
  }

  async function getPendingChallenge(guildId, discordUserId) {
    const row = await first(
      `SELECT * FROM link_challenges
       WHERE guild_id = ? AND discord_user_id = ? AND status = 'pending'
       ORDER BY created_at DESC LIMIT 1`,
      guildId, discordUserId
    );
    return rowToChallenge(row);
  }

  async function expirePendingChallenges(guildId, discordUserId) {
    const now = nowIso();
    await run(
      `UPDATE link_challenges
       SET status = 'expired', resolved_at = ?, rejection_reason = COALESCE(rejection_reason, 'expired')
       WHERE guild_id = ? AND discord_user_id = ? AND status = 'pending' AND expires_at <= ?`,
      now, guildId, discordUserId, now
    );
  }

  async function audit(guildId, { actorId = null, targetId = null, action, details = {} }) {
    await run(
      `INSERT INTO clan_audit_log (guild_id, actor_discord_user_id, target_discord_user_id, action, details_json)
       VALUES (?, ?, ?, ?, ?)`,
      guildId, actorId, targetId, action, JSON.stringify(details)
    );
  }

  async function hasPermission(guildId, discordUserId, permissionKey) {
    const row = await first(
      `SELECT 1 AS ok
       FROM clan_members m
       JOIN clan_permissions p
         ON p.guild_id = m.guild_id AND p.rank_key = m.rank_key
       WHERE m.guild_id = ? AND m.discord_user_id = ?
         AND p.permission_key = ? AND p.allowed = 1
         AND m.status = 'verified'
       LIMIT 1`,
      guildId, discordUserId, permissionKey
    );
    return Boolean(row);
  }


  async function getRank(guildId, rankKey) {
    return await first(
      `SELECT * FROM clan_ranks WHERE guild_id = ? AND rank_key = ?`,
      guildId, rankKey
    );
  }

  async function listRanks(guildId) {
    return await all(
      `SELECT r.*, (SELECT COUNT(*) FROM clan_members m WHERE m.guild_id=r.guild_id AND m.rank_key=r.rank_key AND m.status IN ('verified','suspended')) AS member_count
       FROM clan_ranks r WHERE r.guild_id = ? ORDER BY position DESC, rank_key ASC`,
      guildId
    );
  }

  async function listMembers(guildId, { status = null, limit = 25 } = {}) {
    const lim = Math.max(1, Math.min(100, Number(limit) || 25));
    if (status) {
      return await all(
        `SELECT m.*, r.name AS rank_name, r.position AS rank_position, a.warframe_ign, a.platform, a.verified_at AS link_verified_at
         FROM clan_members m
         LEFT JOIN clan_ranks r ON r.guild_id=m.guild_id AND r.rank_key=m.rank_key
         LEFT JOIN warframe_accounts a ON a.guild_id=m.guild_id AND a.discord_user_id=m.discord_user_id AND a.status='linked'
         WHERE m.guild_id = ? AND m.status = ?
         ORDER BY COALESCE(r.position,-1) DESC, m.updated_at DESC
         LIMIT ?`,
        guildId, status, lim
      );
    }
    return await all(
      `SELECT m.*, r.name AS rank_name, r.position AS rank_position, a.warframe_ign, a.platform, a.verified_at AS link_verified_at
       FROM clan_members m
       LEFT JOIN clan_ranks r ON r.guild_id=m.guild_id AND r.rank_key=m.rank_key
       LEFT JOIN warframe_accounts a ON a.guild_id=m.guild_id AND a.discord_user_id=m.discord_user_id AND a.status='linked'
       WHERE m.guild_id = ?
       ORDER BY COALESCE(r.position,-1) DESC, m.updated_at DESC
       LIMIT ?`,
      guildId, lim
    );
  }

  async function getMemberFull(guildId, discordUserId) {
    return await first(
      `SELECT m.*, r.name AS rank_name, r.position AS rank_position, r.discord_role_id AS rank_discord_role_id,
              a.warframe_ign, a.platform, a.verified_at AS link_verified_at, a.verification_method
       FROM clan_members m
       LEFT JOIN clan_ranks r ON r.guild_id=m.guild_id AND r.rank_key=m.rank_key
       LEFT JOIN warframe_accounts a ON a.guild_id=m.guild_id AND a.discord_user_id=m.discord_user_id AND a.status='linked'
       WHERE m.guild_id = ? AND m.discord_user_id = ?`,
      guildId, discordUserId
    );
  }

  async function getAudit(guildId, { targetDiscordUserId = null, limit = 10 } = {}) {
    const lim = Math.max(1, Math.min(25, Number(limit) || 10));
    if (targetDiscordUserId) {
      return await all(
        `SELECT * FROM clan_audit_log WHERE guild_id = ? AND target_discord_user_id = ? ORDER BY id DESC LIMIT ?`,
        guildId, targetDiscordUserId, lim
      );
    }
    return await all(`SELECT * FROM clan_audit_log WHERE guild_id = ? ORDER BY id DESC LIMIT ?`, guildId, lim);
  }

  async function getChallengeById(guildId, challengeId) {
    const row = await first(`SELECT * FROM link_challenges WHERE guild_id = ? AND id = ?`, guildId, challengeId);
    return rowToChallenge(row);
  }

  async function listPendingChallenges(guildId, { limit = 10 } = {}) {
    const lim = Math.max(1, Math.min(25, Number(limit) || 10));
    const rows = await all(
      `SELECT * FROM link_challenges WHERE guild_id = ? AND status = 'pending' ORDER BY created_at ASC LIMIT ?`,
      guildId, lim
    );
    return rows.map(rowToChallenge).filter(Boolean);
  }

  async function upsertRank(guildId, { key, name, position = 0, discordRoleId = null, isDefault = false }) {
    const rankKey = String(key || "").trim().toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 32);
    const rankName = String(name || "").trim().slice(0, 64);
    const pos = Math.max(0, Math.min(999, Number(position) || 0));
    if (!rankKey) return { ok: false, message: "Rank key is required (letters/numbers/_-)." };
    if (!rankName) return { ok: false, message: "Rank name is required." };
    const now = nowIso();
    if (isDefault) {
      await run(`UPDATE clan_ranks SET is_default = 0, updated_at = ? WHERE guild_id = ?`, now, guildId);
    }
    await run(
      `INSERT INTO clan_ranks (guild_id, rank_key, name, position, discord_role_id, is_default, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(guild_id, rank_key) DO UPDATE SET
         name=excluded.name, position=excluded.position, discord_role_id=excluded.discord_role_id,
         is_default=CASE WHEN ? THEN 1 ELSE clan_ranks.is_default END, updated_at=excluded.updated_at`,
      guildId, rankKey, rankName, pos, discordRoleId || null, isDefault ? 1 : 0, now, now, isDefault ? 1 : 0
    );
    return { ok: true, rank: await getRank(guildId, rankKey) };
  }

  async function setRankPermission(guildId, rankKey, permissionKey, allowed) {
    const rank = await getRank(guildId, rankKey);
    if (!rank) return { ok: false, message: "Rank not found." };
    const perm = String(permissionKey || "").trim();
    if (!perm) return { ok: false, message: "Permission key is required." };
    const now = nowIso();
    await run(
      `INSERT INTO clan_permissions (guild_id, rank_key, permission_key, allowed, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(guild_id, rank_key, permission_key) DO UPDATE SET allowed=excluded.allowed, updated_at=excluded.updated_at`,
      guildId, rankKey, perm, allowed ? 1 : 0, now, now
    );
    return { ok: true };
  }
  return {
    PLATFORMS,
    CHALLENGE_TTL_MS,

    async getLinkStatus(guildId, discordUserId) {
      await expirePendingChallenges(guildId, discordUserId);
      const [member, linked, pending] = await Promise.all([
        getMember(guildId, discordUserId),
        getLinkedAccount(guildId, discordUserId),
        getPendingChallenge(guildId, discordUserId)
      ]);
      return { member, linked, pending };
    },

    async getChallengeById(guildId, challengeId) {
      return getChallengeById(guildId, challengeId);
    },

    async listPendingChallenges(guildId, opts) {
      return listPendingChallenges(guildId, opts);
    },

    async getLinkedIdentity(guildId, discordUserId) {
      return rowToLinkedAccount(await getLinkedAccount(guildId, discordUserId));
    },

    async listLinkedAccounts(guildId, { status = "linked", limit = 10 } = {}) {
      const allowed = new Set(["linked", "unlinked", "rejected", "pending", "all"]);
      const key = allowed.has(String(status)) ? String(status) : "linked";
      const lim = Math.max(1, Math.min(25, Number(limit) || 10));
      const where = key === "all" ? "a.guild_id = ?" : "a.guild_id = ? AND a.status = ?";
      const binds = key === "all" ? [guildId, lim] : [guildId, key, lim];
      const rows = await all(
        `SELECT a.*, m.status AS member_status, r.name AS rank_name
         FROM warframe_accounts a
         LEFT JOIN clan_members m ON m.guild_id = a.guild_id AND m.discord_user_id = a.discord_user_id
         LEFT JOIN clan_ranks r ON r.guild_id = m.guild_id AND r.rank_key = m.rank_key
         WHERE ${where}
         ORDER BY a.verified_at DESC, a.id DESC
         LIMIT ?`,
        ...binds
      );
      return rows.map(row => ({
        ...rowToLinkedAccount(row),
        memberStatus: row.member_status ?? null,
        rankName: row.rank_name ?? null
      }));
    },

    async unlinkWarframeAccount(guildId, discordUserId, actorDiscordUserId, reason = null) {
      const account = await getLinkedAccount(guildId, discordUserId);
      if (!account) {
        return { ok: false, error: "not_linked", message: "That Discord account has no active Warframe link in this server." };
      }
      const note = String(reason || "").trim().slice(0, 200) || "unlinked_by_member";
      const now = nowIso();
      const statements = [
        stmtFor(
          `UPDATE warframe_accounts
           SET status='unlinked', unlinked_at=?, unlinked_by_discord_user_id=?, unlink_reason=?, updated_at=?
           WHERE id=? AND guild_id=? AND status='linked'`,
          [now, actorDiscordUserId, note, now, account.id, guildId]
        ),
        stmtFor(
          `UPDATE clan_members
           SET status = CASE WHEN status IN ('removed','suspended') THEN status ELSE 'pending' END,
               verified_at = NULL, updated_at = ?
           WHERE guild_id=? AND discord_user_id=?`,
          [now, guildId, discordUserId]
        ),
        stmtFor(
          `INSERT INTO clan_audit_log (guild_id, actor_discord_user_id, target_discord_user_id, action, details_json)
           VALUES (?, ?, ?, 'link.unlinked', ?)`,
          [guildId, actorDiscordUserId, discordUserId, JSON.stringify({
            accountId: account.id,
            warframeIgn: account.warframe_ign,
            platform: account.platform,
            reason: note,
            selfUnlink: actorDiscordUserId === discordUserId
          })]
        )
      ];
      const results = await batch(statements);
      const changes = results?.[0]?.meta?.changes ?? results?.[0]?.changes;
      if (changes === 0) {
        return { ok: false, error: "race_lost", message: "That link could not be unlinked (it may have changed already)." };
      }
      return {
        ok: true,
        account: rowToLinkedAccount({
          ...account,
          status: "unlinked",
          unlinked_at: now,
          unlinked_by_discord_user_id: actorDiscordUserId,
          unlink_reason: note,
          updated_at: now
        }),
        member: await getMember(guildId, discordUserId)
      };
    },

    async createLinkChallenge(guildId, discordUserId, { warframeIgn, platform }) {
      const ign = cleanIgn(warframeIgn);
      const normalized = normalizeIgn(ign);
      const plat = normalizePlatform(platform);
      if (!isValidIgn(ign)) {
        return { ok: false, error: "invalid_ign", message: "That Warframe IGN does not look valid. Use 2-32 characters (letters, numbers, spaces, . _ -)." };
      }
      if (!plat) {
        return { ok: false, error: "invalid_platform", message: "Platform must be one of: PC, PlayStation, Xbox, Nintendo Switch, Mobile." };
      }

      await ensureMember(guildId, discordUserId);
      await expirePendingChallenges(guildId, discordUserId);

      const existingLinked = await getLinkedAccount(guildId, discordUserId);
      if (existingLinked) {
        return { ok: false, error: "already_linked", message: `This Discord account is already linked to **${existingLinked.warframe_ign}** (${platformLabel(existingLinked.platform)}).` };
      }

      const ignOwner = await getLinkedAccountByIgn(guildId, normalized);
      if (ignOwner) {
        return { ok: false, error: "ign_taken", message: "That Warframe IGN is already linked to a different Discord account in this server." };
      }

      const pending = await getPendingChallenge(guildId, discordUserId);
      if (pending) {
        return { ok: false, error: "pending_exists", pending };
      }

      const code = generateChallengeCode();
      const codeHash = await sha256Hex(code);
      const now = nowIso();
      const expiresAt = expiryIso();

      await run(
        `INSERT INTO link_challenges
          (guild_id, discord_user_id, warframe_ign, warframe_ign_normalized, platform, challenge_code_hash, status, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
        guildId, discordUserId, ign, normalized, plat, codeHash, expiresAt, now
      );
      await audit(guildId, {
        actorId: discordUserId,
        targetId: discordUserId,
        action: "link.challenge_created",
        details: { warframeIgn: ign, platform: plat, expiresAt }
      });

      const created = await getPendingChallenge(guildId, discordUserId);
      return { ok: true, challenge: created, code, expiresAt };
    },

    async cancelLinkChallenge(guildId, discordUserId) {
      await expirePendingChallenges(guildId, discordUserId);
      const pending = await getPendingChallenge(guildId, discordUserId);
      if (!pending) return { ok: false, error: "no_pending", message: "There is no pending link challenge to cancel." };
      const now = nowIso();
      await run(
        `UPDATE link_challenges SET status = 'cancelled', resolved_at = ?, rejection_reason = 'cancelled_by_user'
         WHERE id = ? AND guild_id = ? AND status = 'pending'`,
        now, pending.id, guildId
      );
      await audit(guildId, {
        actorId: discordUserId,
        targetId: discordUserId,
        action: "link.challenge_cancelled",
        details: { challengeId: pending.id, warframeIgn: pending.warframeIgn }
      });
      return { ok: true, challengeId: pending.id };
    },

    async hasClanPermission(guildId, discordUserId, permissionKey) {
      return hasPermission(guildId, discordUserId, permissionKey);
    },

    async listRanks(guildId) { return listRanks(guildId); },
    async getRank(guildId, rankKey) { return getRank(guildId, rankKey); },
    async upsertRank(guildId, input) { return upsertRank(guildId, input); },
    async setRankPermission(guildId, rankKey, permissionKey, allowed) { return setRankPermission(guildId, rankKey, permissionKey, allowed); },
    async listMembers(guildId, opts) { return listMembers(guildId, opts); },
    async getMember(guildId, discordUserId) { return getMemberFull(guildId, discordUserId); },
    async getAudit(guildId, opts) { return getAudit(guildId, opts); },

    async getDefaultRank(guildId) {
      return await first(`SELECT * FROM clan_ranks WHERE guild_id = ? AND is_default = 1 LIMIT 1`, guildId);
    },

    async resolveMemberRank(guildId, discordUserId) {
      const member = await getMemberFull(guildId, discordUserId);
      if (!member) return { member: null, rank: null };
      const rank = member.rank_key ? await getRank(guildId, member.rank_key) : null;
      return { member, rank };
    },

    async logAudit(guildId, input) { return audit(guildId, input); },
    async listRankPermissions(guildId, rankKey) {
      return await all(`SELECT permission_key, allowed FROM clan_permissions WHERE guild_id = ? AND rank_key = ? ORDER BY permission_key ASC`, guildId, rankKey);
    },


    async createApplication(guildId, discordUserId, { warframeIgn = null, platform = null, note = "" } = {}) {
      const ign = warframeIgn ? cleanIgn(warframeIgn) : "";
      const normalized = ign ? normalizeIgn(ign) : null;
      const plat = platform ? normalizePlatform(platform) : null;
      if (warframeIgn && !isValidIgn(ign)) return { ok: false, error: "invalid_ign", message: "Warframe IGN must be 2-24 characters and use letters, numbers, spaces, . _ or -." };
      if (platform && !plat) return { ok: false, error: "invalid_platform", message: "Platform must be one of: pc, psn, xbox, switch, mobile." };
      const existing = await getLinkedAccount(guildId, discordUserId);
      if (existing) return { ok: false, error: "already_linked", message: "This Discord account is already linked to a verified Warframe account in this guild." };
      const open = await first(`SELECT id FROM clan_applications WHERE guild_id = ? AND discord_user_id = ? AND status = 'open'`, guildId, discordUserId);
      if (open) return { ok: false, error: "open_exists", message: "You already have an open clan application." };
      const now = nowIso();
      const answers = JSON.stringify({ note: String(note || "").trim().slice(0, 500) });
      const result = await run(
        `INSERT INTO clan_applications (guild_id, discord_user_id, warframe_ign, warframe_ign_normalized, platform, status, answers_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'open', ?, ?, ?)`,
        guildId, discordUserId, ign || null, normalized, plat, answers, now, now
      );
      const application = await getApplicationById(guildId, result.lastInsertRowid);
      await audit(guildId, {
        actorId: discordUserId,
        targetId: discordUserId,
        action: "application.created",
        details: { applicationId: application?.id ?? result.lastInsertRowid, warframeIgn: ign || null, platform: plat }
      });
      return { ok: true, application };
    },

    async listApplications(guildId, { status = "open", limit = 10 } = {}) {
      const lim = Math.max(1, Math.min(25, Number(limit) || 10));
      const st = String(status || "open").trim().toLowerCase();
      const allowed = new Set(["open","approved","rejected","withdrawn","all"]);
      const filter = allowed.has(st) ? st : "open";
      if (filter === "all") {
        const rows = await all(`SELECT * FROM clan_applications WHERE guild_id = ? ORDER BY id DESC LIMIT ?`, guildId, lim);
        return rows.map(rowToApplication).filter(Boolean);
      }
      const rows = await all(`SELECT * FROM clan_applications WHERE guild_id = ? AND status = ? ORDER BY id DESC LIMIT ?`, guildId, filter, lim);
      return rows.map(rowToApplication).filter(Boolean);
    },

    async getApplication(guildId, applicationId) {
      return getApplicationById(guildId, applicationId);
    },

    async reviewApplication(guildId, reviewerDiscordUserId, { applicationId, action, reason = "" }) {
      const app = await getApplicationById(guildId, applicationId);
      if (!app) return { ok: false, error: "not_found", message: "That application was not found." };
      if (app.status !== "open") return { ok: false, error: "not_open", message: "That application is no longer open." };
      const next = action === "approve" ? "approved" : action === "reject" ? "rejected" : null;
      if (!next) return { ok: false, error: "invalid_action", message: "Action must be approve or reject." };
      if (reviewerDiscordUserId === app.discordUserId) return { ok: false, error: "self_review", message: "You cannot review your own clan application." };
      const now = nowIso();
      await run(
        `UPDATE clan_applications SET status=?, review_note=?, reviewed_by_discord_user_id=?, resolved_at=?, updated_at=? WHERE id=? AND guild_id=? AND status='open'`,
        next, String(reason || "").trim().slice(0, 300) || null, reviewerDiscordUserId, now, now, applicationId, guildId
      );
      const updated = await getApplicationById(guildId, applicationId);
      await audit(guildId, {
        actorId: reviewerDiscordUserId,
        targetId: app.discordUserId,
        action: next === "approved" ? "application.approved" : "application.rejected",
        details: { applicationId, reason: String(reason || "").trim().slice(0, 300) || null }
      });
      return { ok: true, application: updated };
    },
    async rejectLinkChallenge(guildId, officerDiscordUserId, challengeId, reason = "rejected_by_officer") {
      const challenge = await getChallengeById(guildId, challengeId);
      if (!challenge) return { ok: false, error: "not_found", message: "That link challenge was not found." };
      if (challenge.status !== "pending") return { ok: false, error: "not_pending", message: "That link challenge is no longer pending." };
      if (officerDiscordUserId === challenge.discordUserId) return { ok: false, error: "self_reject", message: "You cannot reject your own link challenge." };
      const now = nowIso();
      await run(
        `UPDATE link_challenges SET status='rejected', resolved_at=?, resolved_by_discord_user_id=?, rejection_reason=? WHERE id=? AND guild_id=? AND status='pending'`,
        now, officerDiscordUserId, String(reason || "rejected_by_officer").slice(0, 200), challengeId, guildId
      );
      await audit(guildId, {
        actorId: officerDiscordUserId,
        targetId: challenge.discordUserId,
        action: "link.challenge_rejected",
        details: { challengeId, reason: String(reason || "rejected_by_officer").slice(0, 200) }
      });
      return { ok: true, discordUserId: challenge.discordUserId, challengeId };
    },

    async verifyLinkChallenge(guildId, officerDiscordUserId, { targetDiscordUserId, observedIgn, observedPlatform }) {
      const observed = cleanIgn(observedIgn);
      const observedNormalized = normalizeIgn(observed);
      const observedPlat = normalizePlatform(observedPlatform);
      if (!isValidIgn(observed)) {
        return { ok: false, error: "invalid_observed_ign", message: "Observed Warframe IGN is not valid." };
      }
      if (!observedPlat) {
        return { ok: false, error: "invalid_platform", message: "Observed platform is not valid." };
      }
      if (officerDiscordUserId === targetDiscordUserId) {
        return { ok: false, error: "self_approve", message: "You cannot verify your own Warframe link challenge." };
      }

      await expirePendingChallenges(guildId, targetDiscordUserId);
      const pending = await getPendingChallenge(guildId, targetDiscordUserId);
      if (!pending) {
        return { ok: false, error: "no_pending", message: "That member has no pending link challenge." };
      }
      if (new Date(pending.expiresAt).getTime() <= Date.now()) {
        return { ok: false, error: "expired", message: "That link challenge has expired. Ask the member to run /link start again." };
      }
      if (pending.warframeIgnNormalized !== observedNormalized) {
        return { ok: false, error: "ign_mismatch", message: `Observed IGN does not match the pending challenge (expected **${pending.warframeIgn}**).` };
      }
      if (pending.platform !== observedPlat) {
        return { ok: false, error: "platform_mismatch", message: `Observed platform does not match the pending challenge (expected **${platformLabel(pending.platform)}**).` };
      }

      const [targetLinked, ignOwner] = await Promise.all([
        getLinkedAccount(guildId, targetDiscordUserId),
        getLinkedAccountByIgn(guildId, observedNormalized)
      ]);
      if (targetLinked) {
        return { ok: false, error: "already_linked", message: `That Discord account is already linked to **${targetLinked.warframe_ign}**.` };
      }
      if (ignOwner && ignOwner.discord_user_id !== targetDiscordUserId) {
        return { ok: false, error: "ign_taken", message: "That Warframe IGN is already linked to a different Discord account in this server." };
      }

      const now = nowIso();
      // Consume challenge + create account link + ensure member verified state atomically.
      // D1 supports batch; statements run sequentially in a transaction.
      const statements = [
        stmtFor(
          `UPDATE link_challenges
           SET status = 'approved', resolved_at = ?, resolved_by_discord_user_id = ?,
               observed_ign = ?, observed_ign_normalized = ?, observed_platform = ?
           WHERE id = ? AND guild_id = ? AND status = 'pending'`,
          [now, officerDiscordUserId, observed, observedNormalized, observedPlat, pending.id, guildId]
        ),
        stmtFor(
          `INSERT INTO warframe_accounts
            (guild_id, discord_user_id, warframe_ign, warframe_ign_normalized, platform, status,
             verified_by_discord_user_id, verified_at, verification_method, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 'linked', ?, ?, 'in_game_clan_chat_challenge', ?, ?)`,
          [guildId, targetDiscordUserId, pending.warframeIgn, pending.warframeIgnNormalized, pending.platform,
           officerDiscordUserId, now, now, now]
        ),
        stmtFor(
          `INSERT INTO clan_members (guild_id, discord_user_id, status, verified_at, updated_at)
           VALUES (?, ?, 'verified', ?, ?)
           ON CONFLICT(guild_id, discord_user_id) DO UPDATE SET
             status = CASE WHEN clan_members.status = 'removed' THEN 'verified' ELSE 'verified' END,
             verified_at = COALESCE(clan_members.verified_at, excluded.verified_at),
             removed_at = NULL,
             updated_at = excluded.updated_at`,
          [guildId, targetDiscordUserId, now, now]
        ),
        stmtFor(
          `INSERT INTO clan_audit_log (guild_id, actor_discord_user_id, target_discord_user_id, action, details_json)
           VALUES (?, ?, ?, 'link.verified', ?)`,
          [guildId, officerDiscordUserId, targetDiscordUserId, JSON.stringify({
            challengeId: pending.id,
            warframeIgn: pending.warframeIgn,
            platform: pending.platform,
            method: "in_game_clan_chat_challenge",
            observedIgn: observed,
            observedPlatform: observedPlat
          })]
        )
      ];
      const results = await batch(statements);
      const challengeUpdate = results?.[0];
      const changes = challengeUpdate?.meta?.changes ?? challengeUpdate?.changes;
      if (changes === 0) {
        return { ok: false, error: "race_lost", message: "That challenge could not be verified (it may have already been used or changed)." };
      }

      return {
        ok: true,
        linked: {
          discordUserId: targetDiscordUserId,
          warframeIgn: pending.warframeIgn,
          platform: pending.platform,
          verifiedByDiscordUserId: officerDiscordUserId,
          verifiedAt: now
        }
      };
    },

    async setMemberRank(guildId, actorId, targetDiscordUserId, rankKey) {
      const rank = await getRank(guildId, rankKey);
      if (!rank) return { ok: false, message: "That rank does not exist. Create it first with /clan rank-set." };
      const member = await getMemberFull(guildId, targetDiscordUserId);
      if (!member) return { ok: false, message: "That member is not registered in Cephalon Veyl. They must /link and be verified first." };
      if (member.status === "removed") return { ok: false, message: "That member record is removed. Reinstate before changing rank." };
      const now = nowIso();
      await run(`UPDATE clan_members SET rank_key = ?, status = CASE WHEN status='pending' THEN 'verified' ELSE status END, updated_at = ?, removed_at = NULL WHERE guild_id = ? AND discord_user_id = ?`,
        rankKey, now, guildId, targetDiscordUserId);
      await audit(guildId, { actorId, targetId: targetDiscordUserId, action: "clan.rank_changed", details: { rankKey, rankName: rank.name, discordRoleId: rank.discord_role_id || null, previousRankKey: member.rank_key || null } });
      return { ok: true, member: await getMemberFull(guildId, targetDiscordUserId), rank, previousRankKey: member.rank_key || null };
    },

    async suspendMember(guildId, actorId, targetDiscordUserId, reason = null) {
      const member = await getMemberFull(guildId, targetDiscordUserId);
      if (!member) return { ok: false, message: "That member is not registered in Cephalon Veyl." };
      if (member.status === "suspended") return { ok: false, message: "That member is already suspended." };
      if (member.status === "removed") return { ok: false, message: "That member record is removed; reinstate instead." };
      const now = nowIso();
      await run(`UPDATE clan_members SET status='suspended', suspended_at=?, updated_at=?, notes = COALESCE(?, notes) WHERE guild_id=? AND discord_user_id=?`,
        now, now, reason || null, guildId, targetDiscordUserId);
      await audit(guildId, { actorId, targetId: targetDiscordUserId, action: "clan.member_suspended", details: { reason: reason || null, previousStatus: member.status } });
      return { ok: true, member: await getMemberFull(guildId, targetDiscordUserId) };
    },

    async reinstateMember(guildId, actorId, targetDiscordUserId, reason = null) {
      const member = await getMemberFull(guildId, targetDiscordUserId);
      if (!member) return { ok: false, message: "That member is not registered in Cephalon Veyl." };
      if (member.status === "verified") return { ok: false, message: "That member is already active." };
      const now = nowIso();
      await run(`UPDATE clan_members SET status='verified', suspended_at=NULL, removed_at=NULL, updated_at=?, notes = COALESCE(?, notes) WHERE guild_id=? AND discord_user_id=?`,
        now, reason || null, guildId, targetDiscordUserId);
      await audit(guildId, { actorId, targetId: targetDiscordUserId, action: "clan.member_reinstated", details: { reason: reason || null, previousStatus: member.status } });
      return { ok: true, member: await getMemberFull(guildId, targetDiscordUserId) };
    },

    async removeMember(guildId, actorId, targetDiscordUserId, reason = null) {
      const member = await getMemberFull(guildId, targetDiscordUserId);
      if (!member) return { ok: false, message: "That member is not registered in Cephalon Veyl." };
      const now = nowIso();
      await run(`UPDATE clan_members SET status='removed', removed_at=?, updated_at=?, rank_key=NULL, notes = COALESCE(?, notes) WHERE guild_id=? AND discord_user_id=?`,
        now, now, reason || null, guildId, targetDiscordUserId);
      await run(`UPDATE warframe_accounts SET status='unlinked', unlinked_at=?, unlinked_by_discord_user_id=?, unlink_reason=?, updated_at=? WHERE guild_id=? AND discord_user_id=? AND status='linked'`,
        now, actorId, reason || "removed_by_officer", now, guildId, targetDiscordUserId);
      await audit(guildId, { actorId, targetId: targetDiscordUserId, action: "clan.member_removed", details: { reason: reason || null, previousStatus: member.status, previousRankKey: member.rank_key || null } });
      return { ok: true, previous: member, member: await getMemberFull(guildId, targetDiscordUserId) };
    }
  };
}
