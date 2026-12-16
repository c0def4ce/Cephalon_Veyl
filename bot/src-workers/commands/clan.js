import { veylEmbed, errorEmbed } from "./embeds.js";
import { command, sub, str, user, int, role } from "../options.js";
import { subcommandOf, argsOf } from "../parse.js";
import { createClanStore, platformLabel, isValidIgn, normalizePlatform, CLAN_PERMS, PROGRESS_METRICS, PROGRESS_CATEGORIES } from "../clan.js";
import { fetchPublicProfileSnapshot, normalizeWarframeAccountId } from "../warframe-profile.js";
import { hasPermission as hasDiscordPerm, PERMS, loadActors } from "../moderation.js";
import { grantRole, revokeRole } from "../roles.js";
import { stamp } from "./utility.js";
import { clanApplicationButtonCustomId } from "../clan-interactions.js";

const PLATFORM_CHOICES = [
  { name: "PC", value: "pc" },
  { name: "PlayStation", value: "psn" },
  { name: "Xbox", value: "xbox" },
  { name: "Nintendo Switch", value: "switch" },
  { name: "Mobile", value: "mobile" }
];
const STATUS_CHOICES = ["verified","pending","suspended","removed"].map(v => ({ name: v, value: v }));
const PERM_CHOICES = Object.values(CLAN_PERMS).map(v => ({ name: v, value: v }));

function ensureGuild(interaction) {
  if (!interaction.guild_id) return "This command can only be used in a server.";
  return null;
}
function actorIdOf(interaction) { return interaction.member?.user?.id ?? interaction.user?.id; }

async function hasClanAuthority(interaction, store, guildId, actorId, permKey) {
  const perms = BigInt(interaction.member?.permissions || 0);
  if (hasDiscordPerm(perms, PERMS.Administrator) || hasDiscordPerm(perms, PERMS.ManageGuild)) return true;
  if ((permKey === CLAN_PERMS.VERIFY || permKey === CLAN_PERMS.MANAGE_MEMBERS || permKey === CLAN_PERMS.MANAGE_RANKS) && hasDiscordPerm(perms, PERMS.ManageRoles)) return true;
  return await store.hasClanPermission(guildId, actorId, permKey);
}

function canManageDiscordRole(actors, roleId) {
  const target = actors.roles.get(roleId);
  if (!target) return { ok: false, message: "That Discord role does not exist in this server." };
  if (roleId === actors.guildId) return { ok: false, message: "The @everyone role cannot be used as a clan rank role." };
  if (target.managed) return { ok: false, message: "That Discord role is managed by an integration and cannot be assigned." };
  if (target.position >= actors.bot.top) return { ok: false, message: "Cephalon Veyl's highest role must be above that Discord role." };
  if (actors.moderator.id !== actors.guild.owner_id && target.position >= actors.moderator.top) {
    return { ok: false, message: "Your highest role must be above that Discord role." };
  }
  return { ok: true, role: target };
}

async function syncRankRoles(env, guildId, targetDiscordUserId, { removeRoleIds = [], addRoleId = null }, reason) {
  const uniqueRemove = [...new Set(removeRoleIds.filter(Boolean).filter(id => id !== addRoleId))];
  for (const rid of uniqueRemove) {
    try { await revokeRole(env, guildId, targetDiscordUserId, rid, reason); } catch { /* ignore missing role state */ }
  }
  if (addRoleId) await grantRole(env, guildId, targetDiscordUserId, addRoleId, reason);
}

function memberFields(member) {
  const fields = [
    { name: "DISCORD MEMBER", value: `<@${member.discord_user_id}>`, inline: true },
    { name: "STATUS", value: member.status, inline: true },
    { name: "RANK", value: member.rank_name ? `${member.rank_name} (${member.rank_key})` : (member.rank_key || "None"), inline: true }
  ];
  if (member.warframe_ign) fields.push({ name: "WARFRAME IGN", value: `**${member.warframe_ign}** (${platformLabel(member.platform)})`, inline: true });
  return fields;
}

const clanCommand = {
  definition: command("clan", "Warframe clan management.", {
    options: [
      sub("verify", "Confirm a member's in-game Warframe link challenge (officer-witnessed).", [
        user("member", "Discord member to verify.", true),
        str("ign", "The exact Warframe IGN you witnessed in clan chat.", { required: true, minLength: 2, maxLength: 32 }),
        { type: 3, name: "platform", description: "Platform you witnessed for that IGN.", required: true, choices: PLATFORM_CHOICES }
      ]),
      sub("roster", "List clan members registered with Cephalon Veyl.", [
        { type: 3, name: "status", description: "Filter by status.", required: false, choices: STATUS_CHOICES },
        int("limit", "Max members to show (1-25).", { min: 1, max: 25 })
      ]),
      sub("pending", "List pending in-game Warframe link challenges.", [
        int("limit", "Max challenges to show (1-25).", { min: 1, max: 25 })
      ]),
      sub("links", "List officer-witnessed Warframe account links (officers).", [
        str("status", "Filter by link status.", { maxLength: 16, choices: [{name:"Linked",value:"linked"},{name:"Unlinked",value:"unlinked"},{name:"Rejected",value:"rejected"},{name:"All",value:"all"}] }),
        int("limit", "Max links to show (1-25).", { min: 1, max: 25 })
      ]),
      sub("apply", "Apply to join the clan (records a Cephalon Veyl application).", [
        str("ign", "Your Warframe in-game name (optional).", { maxLength: 24 }),
        str("platform", "Platform (optional).", { maxLength: 16, choices: ["pc", "psn", "xbox", "switch", "mobile"].map(v => ({ name: platformLabel(v), value: v })) }),
        str("note", "Short note for officers (optional).", { maxLength: 500 })
      ]),
      sub("applications", "List or review clan applications (officers).", [
        str("status", "Filter by status.", { maxLength: 16, choices: [{name:"Open",value:"open"},{name:"Approved",value:"approved"},{name:"Rejected",value:"rejected"},{name:"Withdrawn",value:"withdrawn"},{name:"All",value:"all"}] }),
        int("limit", "Max applications to show (1-25).", { min: 1, max: 25 })
      ]),
      sub("member", "Show a clan member's Cephalon Veyl record.", [user("member", "Discord member to view.", true)]),
      sub("progress", "Show server-side Warframe progress for a verified linked member.", [
        user("member", "Discord member (defaults to you).", false)
      ]),
      sub("progress-goal", "Record or update a tracked goal for a verified linked member (officer).", [
        user("member", "Discord member whose progress to update.", true),
        str("item", "Goal/item name.", { required: true, minLength: 1, maxLength: 80 }),
        str("category", "Category.", { maxLength: 32, choices: PROGRESS_CATEGORIES.map(v => ({ name: v, value: v })) }),
        { type: 5, name: "mastered", description: "Mark this goal as mastered.", required: false }
      ]),
      sub("progress-stat", "Record a progress metric for a verified linked member (officer).", [
        user("member", "Discord member whose progress to update.", true),
        { type: 3, name: "metric", description: "Metric to record.", required: true, choices: Object.entries(PROGRESS_METRICS).map(([value, name]) => ({ name, value })) },
        str("value", "Value (e.g. 18 or 123456).", { required: true, minLength: 1, maxLength: 40 })
      ]),
      sub("progress-clear", "Clear a recorded progress entry for a verified linked member (officer).", [
        user("member", "Discord member whose progress to update.", true),
        str("entry", "Goal name or stat metric key (mastery_rank/mastery_xp).", { required: true, minLength: 1, maxLength: 80 }),
        str("kind", "Entry kind.", { maxLength: 8, choices: [{ name: "Goal", value: "goal" }, { name: "Stat", value: "stat" }] })
      ]),
      sub("sync-set", "Set a public Warframe account/player ID for read-only profile sync.", [
        str("account_id", "Public Warframe account/player ID (no password).", { required: true, minLength: 3, maxLength: 128 }),
        user("member", "Discord member (defaults to you).", false),
        { type: 3, name: "platform", description: "Platform for the public profile endpoint.", required: false, choices: PLATFORM_CHOICES }
      ]),
      sub("sync", "Fetch public Warframe profile data for a verified linked member (read-only).", [
        user("member", "Discord member (defaults to you).", false)
      ]),
      sub("promote", "Set a member's clan rank (and sync mapped Discord role).", [
        user("member", "Discord member.", true),
        str("rank", "Rank key (see /clan rank-list).", { required: true, minLength: 1, maxLength: 32 }),
        str("reason", "Reason (audit log).", { maxLength: 200 })
      ]),
      sub("demote", "Set a member's clan rank (and sync mapped Discord role).", [
        user("member", "Discord member.", true),
        str("rank", "Rank key (see /clan rank-list).", { required: true, minLength: 1, maxLength: 32 }),
        str("reason", "Reason (audit log).", { maxLength: 200 })
      ]),
      sub("suspend", "Suspend a member's Cephalon Veyl clan access (no Warframe kick).", [
        user("member", "Discord member to suspend.", true),
        str("reason", "Reason (audit log).", { maxLength: 200 })
      ]),
      sub("reinstate", "Reinstate a suspended/removed Cephalon Veyl member record.", [
        user("member", "Discord member to reinstate.", true),
        str("reason", "Reason (audit log).", { maxLength: 200 })
      ]),
      sub("remove", "Remove Cephalon Veyl membership/Discord access (no Warframe kick).", [
        user("member", "Discord member to remove.", true),
        str("reason", "Reason (audit log).", { maxLength: 200 })
      ]),
      sub("audit", "Show recent clan audit log entries.", [
        user("member", "Filter by target member.", false),
        int("limit", "Max entries (1-15).", { min: 1, max: 15 })
      ]),
      sub("rank-list", "List configured clan ranks."),
      sub("rank-set", "Create/update a clan rank and optional Discord role mapping.", [
        str("key", "Rank key (slug, e.g. officer).", { required: true, minLength: 1, maxLength: 32 }),
        str("name", "Display name.", { required: true, minLength: 1, maxLength: 64 }),
        int("position", "Seniority (higher = more senior).", { min: 0, max: 999 }),
        role("discord_role", "Discord role to map/sync for this rank.", false),
        { type: 5, name: "default", description: "Make this the default rank for newly verified members.", required: false }
      ]),
      sub("rank-perm", "Grant or revoke a clan permission for a rank.", [
        str("rank", "Rank key.", { required: true, minLength: 1, maxLength: 32 }),
        { type: 3, name: "permission", description: "Permission key.", required: true, choices: PERM_CHOICES },
        { type: 5, name: "allowed", description: "Allow (true) or revoke (false).", required: true }
      ])
    ]
  }),
  module: "clan",
  ephemeral: () => true,
  async execute(interaction, env) {
    const guildErr = ensureGuild(interaction);
    if (guildErr) return { embeds: [errorEmbed(guildErr)] };
    if (!env.CLAN_DB) return { embeds: [errorEmbed("Clan database (CLAN_DB) is not configured. A server admin must provision the D1 database.")] };

    const store = createClanStore(env.CLAN_DB);
    const guildId = interaction.guild_id;
    const actorId = actorIdOf(interaction);
    const subName = subcommandOf(interaction);
    const args = argsOf(interaction);

    if (subName === "verify") {
      const allowed = await hasClanAuthority(interaction, store, guildId, actorId, CLAN_PERMS.VERIFY);
      if (!allowed) return { embeds: [errorEmbed("You do not have permission to verify clan links. Requires Manage Server/Manage Roles or clan.verify permission.")] };
      const targetDiscordUserId = String(args.member || "");
      const observedIgn = String(args.ign || "").trim();
      const observedPlatform = String(args.platform || "").trim().toLowerCase();
      if (!targetDiscordUserId) return { embeds: [errorEmbed("A member to verify is required.")] };
      if (!isValidIgn(observedIgn) || !normalizePlatform(observedPlatform)) return { embeds: [errorEmbed("Provide the exact witnessed IGN and a valid platform.")] };
      const perms = BigInt(interaction.member?.permissions ?? "0");
      const isServerAdmin = hasDiscordPerm(perms, PERMS.Administrator) || hasDiscordPerm(perms, PERMS.ManageGuild);
      const result = await store.verifyLinkChallenge(guildId, actorId, { targetDiscordUserId, observedIgn, observedPlatform, allowSelfVerify: isServerAdmin });
      if (!result.ok) return { embeds: [errorEmbed(result.message)] };

      let roleNote = "No default rank role configured.";
      try {
        const def = await store.getDefaultRank(guildId);
        if (def) {
          await store.setMemberRank(guildId, actorId, targetDiscordUserId, def.rank_key);
          if (def.discord_role_id) {
            const actors = await loadActors(env, interaction);
            const check = canManageDiscordRole(actors, def.discord_role_id);
            if (check.ok && hasDiscordPerm(actors.bot.permissions, PERMS.ManageRoles)) {
              await grantRole(env, guildId, targetDiscordUserId, def.discord_role_id, "Cephalon Veyl: verified clan link (default rank)");
              roleNote = `Default rank **${def.name}** assigned (<@&${def.discord_role_id}>).`;
            } else {
              roleNote = `Default rank **${def.name}** recorded, but Discord role not assigned: ${!hasDiscordPerm(actors.bot.permissions, PERMS.ManageRoles) ? "bot lacks Manage Roles" : check.message}`;
            }
          } else {
            roleNote = `Default rank **${def.name}** recorded (no Discord role mapped).`;
          }
        }
      } catch (e) {
        roleNote = `Verification saved, but default rank/role sync failed: ${String(e?.message || e).slice(0, 200)}`;
      }
      return { embeds: [veylEmbed({ title: "WARFRAME LINK // VERIFIED", description: "The in-game challenge was confirmed by an authorised officer. The Discord account is now linked to the witnessed Warframe identity.", fields: [
        { name: "DISCORD MEMBER", value: `<@${result.linked.discordUserId}>`, inline: true },
        { name: "WARFRAME IGN", value: `**${result.linked.warframeIgn}**`, inline: true },
        { name: "PLATFORM", value: platformLabel(result.linked.platform), inline: true },
        { name: "VERIFIED BY", value: `<@${result.linked.verifiedByDiscordUserId}>`, inline: true },
        { name: "VERIFIED AT", value: stamp(result.linked.verifiedAt), inline: true },
        { name: "METHOD", value: "In-game clan chat challenge (officer-witnessed)", inline: false },
        { name: "RANK / ROLE", value: roleNote, inline: false }
      ] })] };
    }

    if (subName === "rank-set") {
      const allowed = await hasClanAuthority(interaction, store, guildId, actorId, CLAN_PERMS.MANAGE_RANKS);
      if (!allowed) return { embeds: [errorEmbed("You do not have permission to manage clan ranks.")] };
      const key = String(args.key || "").trim().toLowerCase();
      const name = String(args.name || "").trim();
      const position = Number(args.position ?? 0);
      const discordRoleId = args.discord_role ? String(args.discord_role) : null;
      const isDefault = Boolean(args.default);
      if (discordRoleId) {
        const actors = await loadActors(env, interaction);
        const check = canManageDiscordRole(actors, discordRoleId);
        if (!check.ok) return { embeds: [errorEmbed(check.message)] };
      }
      const res = await store.upsertRank(guildId, { key, name, position, discordRoleId, isDefault });
      if (!res.ok) return { embeds: [errorEmbed(res.message)] };
      await store.logAudit(guildId, { actorId, targetId: null, action: "clan.rank_upserted", details: { key: res.rank.rank_key, name: res.rank.name, position: res.rank.position, discordRoleId: res.rank.discord_role_id, isDefault: Boolean(res.rank.is_default) } });
      return { embeds: [veylEmbed({ title: "CLAN RANK SAVED", fields: [
        { name: "KEY", value: res.rank.rank_key, inline: true }, { name: "NAME", value: res.rank.name, inline: true },
        { name: "POSITION", value: String(res.rank.position), inline: true }, { name: "DISCORD ROLE", value: res.rank.discord_role_id ? `<@&${res.rank.discord_role_id}>` : "None", inline: true },
        { name: "DEFAULT", value: res.rank.is_default ? "Yes" : "No", inline: true }
      ] })] };
    }

    if (subName === "rank-perm") {
      const allowed = await hasClanAuthority(interaction, store, guildId, actorId, CLAN_PERMS.MANAGE_RANKS);
      if (!allowed) return { embeds: [errorEmbed("You do not have permission to manage clan rank permissions.")] };
      const rankKey = String(args.rank || "").trim().toLowerCase();
      const permission = String(args.permission || "").trim();
      const allow = Boolean(args.allowed);
      const res = await store.setRankPermission(guildId, rankKey, permission, allow);
      if (!res.ok) return { embeds: [errorEmbed(res.message)] };
      await store.logAudit(guildId, { actorId, targetId: null, action: "clan.rank_permission_set", details: { rankKey, permission, allowed: allow } });
      return { embeds: [veylEmbed({ title: "CLAN RANK PERMISSION UPDATED", description: `Rank \`${rankKey}\` → \`${permission}\`: **${allow ? "allowed" : "revoked"}**` })] };
    }

    if (subName === "rank-list") {
      const allowed = await hasClanAuthority(interaction, store, guildId, actorId, CLAN_PERMS.MANAGE_RANKS);
      if (!allowed) return { embeds: [errorEmbed("You do not have permission to view clan rank configuration.")] };
      const ranks = await store.listRanks(guildId);
      if (!ranks.length) return { embeds: [veylEmbed({ title: "CLAN RANKS", description: "No clan ranks configured. Use `/clan rank-set` to create one." })] };
      const lines = [];
      for (const r of ranks) {
        const perms = await store.listRankPermissions(guildId, r.rank_key);
        const allow = perms.filter(p => p.allowed).map(p => p.permission_key);
        lines.push(`**${r.name}** (\`${r.rank_key}\`) pos=${r.position}${r.is_default ? " [default]" : ""}${r.discord_role_id ? ` role=<@&${r.discord_role_id}>` : " role=none"} members=${r.member_count}${allow.length ? ` perms=${allow.join(",")}` : ""}`);
      }
      return { embeds: [veylEmbed({ title: "CLAN RANKS", description: lines.join("\n").slice(0, 3900) })] };
    }

    if (subName === "apply") {
      const ign = args.ign ? String(args.ign) : null;
      const platform = args.platform ? String(args.platform) : null;
      const note = args.note ? String(args.note) : "";
      const res = await store.createApplication(guildId, actorId, { warframeIgn: ign, platform, note });
      if (!res.ok) return { embeds: [errorEmbed(res.message)] };
      const app = res.application;
      const fields = [
        { name: "APPLICANT", value: `<@${actorId}>`, inline: true },
        { name: "STATUS", value: "Open", inline: true }
      ];
      if (app?.warframeIgn) fields.push({ name: "WARFRAME IGN", value: `**${app.warframeIgn}**`, inline: true });
      if (app?.platform) fields.push({ name: "PLATFORM", value: platformLabel(app.platform), inline: true });
      if (note) fields.push({ name: "NOTE", value: String(note).slice(0, 500), inline: false });
      fields.push({ name: "NEXT STEP", value: "An officer can review with /clan applications. Account verification still requires an in-game challenge witnessed by an officer (no API auto-verification).", inline: false });
      return { embeds: [veylEmbed({ title: "CLAN APPLICATION // SUBMITTED", description: "Your application was recorded.", fields })] };
    }

    if (subName === "applications") {
      const allowed = await hasClanAuthority(interaction, store, guildId, actorId, CLAN_PERMS.MANAGE_MEMBERS);
      if (!allowed) return { embeds: [errorEmbed("You do not have permission to review clan applications.")] };
      const status = args.status ? String(args.status) : "open";
      const limit = Number(args.limit ?? 10);
      const apps = await store.listApplications(guildId, { status, limit });
      if (!apps.length) return { embeds: [veylEmbed({ title: "CLAN APPLICATIONS", description: `No applications found for status: **${status}**.` })] };
      const lines = apps.map(a => {
        const who = `<@${a.discordUserId}>`;
        const ign = a.warframeIgn ? ` — **${a.warframeIgn}**` : "";
        const plat = a.platform ? ` (${platformLabel(a.platform)})` : "";
        const note = a.answers?.note ? ` — ${String(a.answers.note).slice(0, 80)}` : "";
        return `- #${a.id} ${who}${ign}${plat} [${a.status}]${note}`;
      });
      const components = apps.filter(a => a.status === "open").slice(0, 5).map(a => ({
        type: 1,
        components: [
          { type: 2, style: 3, label: `Approve #${a.id}`, custom_id: clanApplicationButtonCustomId("approve", guildId, a.discordUserId, a.id) },
          { type: 2, style: 4, label: `Reject #${a.id}`, custom_id: clanApplicationButtonCustomId("reject", guildId, a.discordUserId, a.id) }
        ]
      }));
      return {
        embeds: [veylEmbed({ title: "CLAN APPLICATIONS", description: lines.join("\n").slice(0, 3900), fields: [{ name: "COUNT", value: String(apps.length), inline: true }, { name: "FILTER", value: status, inline: true }] })],
        ...(components.length ? { components } : {})
      };
    }

    if (subName === "pending") {
      const allowed = await hasClanAuthority(interaction, store, guildId, actorId, CLAN_PERMS.VERIFY);
      if (!allowed) return { embeds: [errorEmbed("You do not have permission to view pending link challenges.")] };
      const limit = Number(args.limit ?? 10);
      const pending = await store.listPendingChallenges(guildId, { limit });
      if (!pending.length) return { embeds: [veylEmbed({ title: "PENDING LINK CHALLENGES", description: "No pending link challenges." })] };
      const lines = pending.map(ch => {
        const expires = ch.expiresAt ? stamp(ch.expiresAt) : "unknown";
        return `- #${ch.id} <@${ch.discordUserId}> — **${ch.warframeIgn}** (${platformLabel(ch.platform)}) expires ${expires}`;
      });
      return { embeds: [veylEmbed({ title: "PENDING LINK CHALLENGES", description: lines.join("\n").slice(0, 3900), fields: [{ name: "COUNT", value: String(pending.length), inline: true }] })] };
    }

    if (subName === "links") {
      const allowed = await hasClanAuthority(interaction, store, guildId, actorId, CLAN_PERMS.MANAGE_MEMBERS);
      if (!allowed) return { embeds: [errorEmbed("You do not have permission to view Warframe account links.")] };
      const status = args.status ? String(args.status) : "linked";
      const limit = Number(args.limit ?? 10);
      const accounts = await store.listLinkedAccounts(guildId, { status, limit });
      if (!accounts.length) {
        return { embeds: [veylEmbed({ title: "LINKED WARFRAME ACCOUNTS", description: `No ${status} Warframe account links.` })] };
      }
      const lines = accounts.map(a =>
        `- <@${a.discordUserId}> — **${a.warframeIgn}** (${platformLabel(a.platform)}) — \`${a.status}\`${a.rankName ? ` [${a.rankName}]` : ""}${a.verifiedAt ? ` verified ${stamp(a.verifiedAt)}` : ""}${a.unlinkReason ? ` — ${a.unlinkReason}` : ""}`
      );
      return {
        embeds: [veylEmbed({
          title: "LINKED WARFRAME ACCOUNTS",
          description: lines.join("\n").slice(0, 3900),
          fields: [
            { name: "COUNT", value: String(accounts.length), inline: true },
            { name: "FILTER", value: status, inline: true },
            { name: "POLICY", value: "Links exist only after an authorised officer witnessed the in-game challenge. This list never contains passwords or DE credentials.", inline: false }
          ]
        })]
      };
    }

    if (subName === "roster") {
      const allowed = await hasClanAuthority(interaction, store, guildId, actorId, CLAN_PERMS.MANAGE_MEMBERS);
      if (!allowed) return { embeds: [errorEmbed("You do not have permission to view the clan roster.")] };
      const status = args.status ? String(args.status) : null;
      const limit = Number(args.limit ?? 20);
      const members = await store.listMembers(guildId, { status, limit });
      if (!members.length) return { embeds: [veylEmbed({ title: "CLAN ROSTER", description: status ? `No members with status \`${status}\`.` : "No clan members registered yet." })] };
      const lines = members.map(m => `- <@${m.discord_user_id}>${m.warframe_ign ? ` — **${m.warframe_ign}** (${platformLabel(m.platform)})` : ""}${m.rank_name ? ` [${m.rank_name}]` : (m.rank_key ? ` [${m.rank_key}]` : "")} — \`${m.status}\``);
      return { embeds: [veylEmbed({ title: "CLAN ROSTER", description: lines.join("\n").slice(0, 3900), fields: [{ name: "COUNT", value: String(members.length), inline: true }] })] };
    }

    if (subName === "member") {
      const allowed = await hasClanAuthority(interaction, store, guildId, actorId, CLAN_PERMS.MANAGE_MEMBERS);
      if (!allowed) return { embeds: [errorEmbed("You do not have permission to view clan member records.")] };
      const member = await store.getMember(guildId, String(args.member || ""));
      if (!member) return { embeds: [errorEmbed("That member is not registered in Cephalon Veyl.")] };
      const fields = memberFields(member);
      if (member.link_verified_at) fields.push({ name: "LINK VERIFIED", value: stamp(member.link_verified_at), inline: true });
      if (member.updated_at) fields.push({ name: "UPDATED", value: stamp(member.updated_at), inline: true });
      return { embeds: [veylEmbed({ title: "CLAN MEMBER", fields })] };
    }

    if (subName === "progress") {
      const targetDiscordUserId = args.member ? String(args.member) : String(actorId);
      const canManage = await hasClanAuthority(interaction, store, guildId, actorId, CLAN_PERMS.MANAGE_MEMBERS);
      if (targetDiscordUserId !== String(actorId) && !canManage) {
        return { embeds: [errorEmbed("You can view your own progress, but viewing another member's progress requires clan.manage_members permission.")] };
      }
      const progress = await store.getProgress(guildId, targetDiscordUserId, { limit: 25 });
      if (!progress.ok) return { embeds: [errorEmbed(progress.message)] };
      const statLines = Object.keys(PROGRESS_METRICS).map(key => {
        const entry = progress.stats[key];
        return `- ${PROGRESS_METRICS[key]}: **${entry?.value ?? "not recorded"}**`;
      });
      const goalLines = progress.goals.length
        ? progress.goals.slice(0, 15).map(goal => `- ${goal.mastered ? "✅" : "⬜"} **${goal.label}**${goal.category ? ` (${goal.category})` : ""}`)
        : ["- No goals recorded yet."];
      return {
        embeds: [veylEmbed({
          title: "CLAN PROGRESS // SERVER RECORD",
          description: "Server-side progress for a verified, officer-witnessed Warframe link. No Digital Extremes API or credentials are used.",
          fields: [
            { name: "DISCORD MEMBER", value: `<@${targetDiscordUserId}>`, inline: true },
            { name: "WARFRAME ACCOUNT", value: `**${progress.account.warframeIgn}** (${platformLabel(progress.account.platform)})`, inline: true },
            { name: "GOALS", value: `${progress.summary.mastered}/${progress.summary.total} mastered (${progress.summary.percent}%)`, inline: true },
            { name: "STATS", value: statLines.join("\n").slice(0, 1024), inline: false },
            { name: "TRACKED GOALS", value: goalLines.join("\n").slice(0, 1024), inline: false }
          ]
        })]
      };
    }

    if (subName === "progress-goal") {
      const allowed = await hasClanAuthority(interaction, store, guildId, actorId, CLAN_PERMS.MANAGE_MEMBERS);
      if (!allowed) return { embeds: [errorEmbed("You do not have permission to record clan progress.")] };
      const targetDiscordUserId = String(args.member || "");
      const result = await store.setProgressGoal(guildId, actorId, targetDiscordUserId, {
        name: String(args.item || ""),
        category: String(args.category || "Other"),
        mastered: Boolean(args.mastered)
      });
      if (!result.ok) return { embeds: [errorEmbed(result.message)] };
      return {
        embeds: [veylEmbed({
          title: "CLAN PROGRESS // GOAL SAVED",
          description: "Goal recorded against the verified Warframe link.",
          fields: [
            { name: "MEMBER", value: `<@${targetDiscordUserId}>`, inline: true },
            { name: "GOAL", value: `**${result.entry.label}**`, inline: true },
            { name: "CATEGORY", value: result.entry.category || "Other", inline: true },
            { name: "STATUS", value: result.entry.mastered ? "Mastered" : "In progress", inline: true },
            { name: "RECORDED BY", value: `<@${actorId}>`, inline: true }
          ]
        })]
      };
    }

    if (subName === "progress-stat") {
      const allowed = await hasClanAuthority(interaction, store, guildId, actorId, CLAN_PERMS.MANAGE_MEMBERS);
      if (!allowed) return { embeds: [errorEmbed("You do not have permission to record clan progress.")] };
      const targetDiscordUserId = String(args.member || "");
      const result = await store.setProgressStat(guildId, actorId, targetDiscordUserId, {
        metric: String(args.metric || ""),
        value: String(args.value || "")
      });
      if (!result.ok) return { embeds: [errorEmbed(result.message)] };
      return {
        embeds: [veylEmbed({
          title: "CLAN PROGRESS // STAT SAVED",
          description: "Progress metric recorded against the verified Warframe link.",
          fields: [
            { name: "MEMBER", value: `<@${targetDiscordUserId}>`, inline: true },
            { name: "METRIC", value: result.entry.label, inline: true },
            { name: "VALUE", value: String(result.entry.value), inline: true },
            { name: "RECORDED BY", value: `<@${actorId}>`, inline: true }
          ]
        })]
      };
    }

    if (subName === "progress-clear") {
      const allowed = await hasClanAuthority(interaction, store, guildId, actorId, CLAN_PERMS.MANAGE_MEMBERS);
      if (!allowed) return { embeds: [errorEmbed("You do not have permission to record clan progress.")] };
      const targetDiscordUserId = String(args.member || "");
      const result = await store.clearProgressEntry(guildId, actorId, targetDiscordUserId, {
        kind: String(args.kind || "goal"),
        name: String(args.entry || "")
      });
      if (!result.ok) return { embeds: [errorEmbed(result.message)] };
      return {
        embeds: [veylEmbed({
          title: "CLAN PROGRESS // ENTRY CLEARED",
          description: "Progress entry removed from the verified server record.",
          fields: [
            { name: "MEMBER", value: `<@${targetDiscordUserId}>`, inline: true },
            { name: "ENTRY", value: result.entry.label, inline: true },
            { name: "KIND", value: result.entry.kind, inline: true },
            { name: "RECORDED BY", value: `<@${actorId}>`, inline: true }
          ]
        })]
      };
    }

    if (subName === "sync-set") {
      const targetDiscordUserId = args.member ? String(args.member) : String(actorId);
      const canManage = await hasClanAuthority(interaction, store, guildId, actorId, CLAN_PERMS.MANAGE_MEMBERS);
      if (targetDiscordUserId !== String(actorId) && !canManage) {
        return { embeds: [errorEmbed("You can configure your own public profile sync, but configuring another member requires clan.manage_members permission.")] };
      }
      const accountId = String(args.account_id || "");
      if (!normalizeWarframeAccountId(accountId)) {
        return { embeds: [errorEmbed("That account/player ID is not valid. Use the public Warframe account ID only (no password, no email).")] };
      }
      const result = await store.setProfileSyncHandle(guildId, actorId, targetDiscordUserId, {
        accountId,
        platform: args.platform ? String(args.platform) : null
      });
      if (!result.ok) return { embeds: [errorEmbed(result.message)] };
      return {
        embeds: [veylEmbed({
          title: "WARFRAME PROFILE SYNC // HANDLE SAVED",
          description: "Public profile sync handle saved. This uses a read-only public profile endpoint; no password/DE credentials are stored. Ownership verification still comes from the officer-witnessed in-game link.",
          fields: [
            { name: "MEMBER", value: `<@${targetDiscordUserId}>`, inline: true },
            { name: "PLATFORM", value: platformLabel(result.sync.platform), inline: true },
            { name: "ACCOUNT ID", value: `\`${result.sync.warframeAccountId}\``, inline: false },
            { name: "NEXT", value: "Run `/clan sync` to fetch the public profile snapshot now.", inline: false }
          ]
        })]
      };
    }

    if (subName === "sync") {
      const targetDiscordUserId = args.member ? String(args.member) : String(actorId);
      const canManage = await hasClanAuthority(interaction, store, guildId, actorId, CLAN_PERMS.MANAGE_MEMBERS);
      if (targetDiscordUserId !== String(actorId) && !canManage) {
        return { embeds: [errorEmbed("You can sync your own public profile, but syncing another member requires clan.manage_members permission.")] };
      }
      const sync = await store.getProfileSync(guildId, targetDiscordUserId);
      if (!sync) return { embeds: [errorEmbed("No public profile sync handle is configured. Use `/clan sync-set` first (public account/player ID only).")] };
      try {
        const fetched = await fetchPublicProfileSnapshot({ platform: sync.platform, accountId: sync.warframeAccountId });
        const recorded = await store.recordProfileSyncResult(guildId, actorId, targetDiscordUserId, { ok: true, snapshot: fetched.snapshot, source: fetched.source });
        const s = recorded.sync;
        return {
          embeds: [veylEmbed({
            title: "WARFRAME PROFILE SYNC // COMPLETE",
            description: "Read-only public profile snapshot fetched. No DE password/credentials were used.",
            fields: [
              { name: "MEMBER", value: `<@${targetDiscordUserId}>`, inline: true },
              { name: "PLATFORM", value: platformLabel(s.platform), inline: true },
              { name: "PROFILE NAME", value: s.profileName || "Unavailable", inline: true },
              { name: "MASTERY RANK", value: s.masteryRank != null ? String(s.masteryRank) : "Unavailable", inline: true },
              { name: "LAST SYNC", value: s.lastSyncedAt ? stamp(s.lastSyncedAt) : "never", inline: true },
              { name: "SOURCE", value: "Public Warframe profile endpoint (read-only)", inline: false }
            ]
          })]
        };
      } catch (e) {
        await store.recordProfileSyncResult(guildId, actorId, targetDiscordUserId, { ok: false, error: e?.message || String(e) });
        return { embeds: [errorEmbed(`Public profile sync failed: ${String(e?.message || e).slice(0, 300)}`)] };
      }
    }

    if (subName === "promote" || subName === "demote") {
      const allowed = await hasClanAuthority(interaction, store, guildId, actorId, CLAN_PERMS.MANAGE_MEMBERS);
      if (!allowed) return { embeds: [errorEmbed("You do not have permission to manage clan member ranks.")] };
      const targetDiscordUserId = String(args.member || "");
      const rankKey = String(args.rank || "").trim().toLowerCase();
      const reason = String(args.reason || "").trim() || null;
      if (!targetDiscordUserId) return { embeds: [errorEmbed("A member is required.")] };
      if (targetDiscordUserId === actorId) return { embeds: [errorEmbed("You cannot change your own clan rank.")] };
      const before = await store.getMember(guildId, targetDiscordUserId);
      if (!before) return { embeds: [errorEmbed("That member is not registered in Cephalon Veyl.")] };
      const newRank = await store.getRank(guildId, rankKey);
      if (!newRank) return { embeds: [errorEmbed("That rank does not exist. Create it first with /clan rank-set.")] };

      const newRoleId = newRank.discord_role_id || null;
      const oldRoleId = before.rank_discord_role_id || null;
      if (newRoleId || oldRoleId) {
        const actors = await loadActors(env, interaction);
        if (!hasDiscordPerm(actors.bot.permissions, PERMS.ManageRoles)) return { embeds: [errorEmbed("Cephalon Veyl needs the Manage Roles permission to sync clan rank roles.")] };
        for (const rid of [newRoleId, oldRoleId]) {
          if (!rid) continue;
          const check = canManageDiscordRole(actors, rid);
          if (!check.ok) return { embeds: [errorEmbed(check.message)] };
        }
      }

      const res = await store.setMemberRank(guildId, actorId, targetDiscordUserId, rankKey);
      if (!res.ok) return { embeds: [errorEmbed(res.message)] };
      let roleNote = "No Discord role mapping for this rank.";
      if (newRoleId || oldRoleId) {
        try {
          await syncRankRoles(env, guildId, targetDiscordUserId, { removeRoleIds: oldRoleId ? [oldRoleId] : [], addRoleId: newRoleId }, `Cephalon Veyl clan ${subName}: ${reason || rankKey}`);
          roleNote = newRoleId ? `Discord role synced: <@&${newRoleId}>` : "Mapped Discord role removed.";
        } catch (e) {
          return { embeds: [errorEmbed(`Rank saved in Cephalon Veyl, but Discord role sync failed: ${String(e?.message || e).slice(0, 200)}`)] };
        }
      }
      return { embeds: [veylEmbed({ title: subName === "promote" ? "CLAN MEMBER PROMOTED" : "CLAN MEMBER DEMOTED", fields: [
        { name: "MEMBER", value: `<@${targetDiscordUserId}>`, inline: true },
        { name: "RANK", value: `${res.rank.name} (\`${res.rank.rank_key}\`)`, inline: true },
        { name: "ROLE SYNC", value: roleNote, inline: false },
        ...(reason ? [{ name: "REASON", value: reason, inline: false }] : [])
      ] })] };
    }

    if (subName === "suspend") {
      const allowed = await hasClanAuthority(interaction, store, guildId, actorId, CLAN_PERMS.MANAGE_MEMBERS);
      if (!allowed) return { embeds: [errorEmbed("You do not have permission to suspend clan members.")] };
      const targetDiscordUserId = String(args.member || "");
      const reason = String(args.reason || "").trim() || null;
      if (!targetDiscordUserId) return { embeds: [errorEmbed("A member is required.")] };
      if (targetDiscordUserId === actorId) return { embeds: [errorEmbed("You cannot suspend your own clan membership.")] };
      const before = await store.getMember(guildId, targetDiscordUserId);
      const res = await store.suspendMember(guildId, actorId, targetDiscordUserId, reason);
      if (!res.ok) return { embeds: [errorEmbed(res.message)] };
      let roleNote = "No mapped rank role to remove.";
      if (before?.rank_discord_role_id) {
        const actors = await loadActors(env, interaction);
        const check = canManageDiscordRole(actors, before.rank_discord_role_id);
        if (!check.ok) return { embeds: [errorEmbed(`Member suspended in Cephalon Veyl, but Discord role removal was blocked: ${check.message}`)] };
        try { await revokeRole(env, guildId, targetDiscordUserId, before.rank_discord_role_id, `Cephalon Veyl clan suspend: ${reason || "no reason"}`); roleNote = `Removed Discord role <@&${before.rank_discord_role_id}>.`; }
        catch (e) { return { embeds: [errorEmbed(`Member suspended in Cephalon Veyl, but Discord role removal failed: ${String(e?.message || e).slice(0, 200)}`)] }; }
      }
      return { embeds: [veylEmbed({ title: "CLAN MEMBER SUSPENDED", description: "Cephalon Veyl membership suspended. This does not kick the player from Warframe.", fields: [
        { name: "MEMBER", value: `<@${targetDiscordUserId}>`, inline: true },
        { name: "ROLE SYNC", value: roleNote, inline: false },
        ...(reason ? [{ name: "REASON", value: reason, inline: false }] : [])
      ] })] };
    }

    if (subName === "reinstate") {
      const allowed = await hasClanAuthority(interaction, store, guildId, actorId, CLAN_PERMS.MANAGE_MEMBERS);
      if (!allowed) return { embeds: [errorEmbed("You do not have permission to reinstate clan members.")] };
      const targetDiscordUserId = String(args.member || "");
      const reason = String(args.reason || "").trim() || null;
      if (!targetDiscordUserId) return { embeds: [errorEmbed("A member is required.")] };
      const res = await store.reinstateMember(guildId, actorId, targetDiscordUserId, reason);
      if (!res.ok) return { embeds: [errorEmbed(res.message)] };
      let roleNote = "No mapped rank role to restore.";
      const rankRoleId = res.member?.rank_discord_role_id;
      if (rankRoleId) {
        const actors = await loadActors(env, interaction);
        const check = canManageDiscordRole(actors, rankRoleId);
        if (!check.ok) return { embeds: [errorEmbed(`Member reinstated in Cephalon Veyl, but Discord role restore was blocked: ${check.message}`)] };
        try { await grantRole(env, guildId, targetDiscordUserId, rankRoleId, `Cephalon Veyl clan reinstate: ${reason || "no reason"}`); roleNote = `Restored Discord role <@&${rankRoleId}>.`; }
        catch (e) { return { embeds: [errorEmbed(`Member reinstated in Cephalon Veyl, but Discord role restore failed: ${String(e?.message || e).slice(0, 200)}`)] }; }
      }
      return { embeds: [veylEmbed({ title: "CLAN MEMBER REINSTATED", fields: [
        { name: "MEMBER", value: `<@${targetDiscordUserId}>`, inline: true },
        { name: "ROLE SYNC", value: roleNote, inline: false },
        ...(reason ? [{ name: "REASON", value: reason, inline: false }] : [])
      ] })] };
    }

    if (subName === "remove") {
      const allowed = await hasClanAuthority(interaction, store, guildId, actorId, CLAN_PERMS.MANAGE_MEMBERS);
      if (!allowed) return { embeds: [errorEmbed("You do not have permission to remove clan members.")] };
      const targetDiscordUserId = String(args.member || "");
      const reason = String(args.reason || "").trim() || null;
      if (!targetDiscordUserId) return { embeds: [errorEmbed("A member is required.")] };
      if (targetDiscordUserId === actorId) return { embeds: [errorEmbed("You cannot remove your own clan membership.")] };
      const before = await store.getMember(guildId, targetDiscordUserId);
      const res = await store.removeMember(guildId, actorId, targetDiscordUserId, reason);
      if (!res.ok) return { embeds: [errorEmbed(res.message)] };
      let roleNote = "No mapped rank role to remove.";
      const roleId = before?.rank_discord_role_id;
      if (roleId) {
        const actors = await loadActors(env, interaction);
        const check = canManageDiscordRole(actors, roleId);
        if (!check.ok) return { embeds: [errorEmbed(`Member removed in Cephalon Veyl, but Discord role removal was blocked: ${check.message}`)] };
        try { await revokeRole(env, guildId, targetDiscordUserId, roleId, `Cephalon Veyl clan remove: ${reason || "no reason"}`); roleNote = `Removed Discord role <@&${roleId}>.`; }
        catch (e) { return { embeds: [errorEmbed(`Member removed in Cephalon Veyl, but Discord role removal failed: ${String(e?.message || e).slice(0, 200)}`)] }; }
      }
      return { embeds: [veylEmbed({ title: "CLAN MEMBER REMOVED (CEPHALON VEYL)", description: "Cephalon Veyl membership and mapped Discord access were removed. This does **not** kick the player from the Warframe clan in-game.", fields: [
        { name: "MEMBER", value: `<@${targetDiscordUserId}>`, inline: true },
        { name: "ROLE SYNC", value: roleNote, inline: false },
        ...(reason ? [{ name: "REASON", value: reason, inline: false }] : [])
      ] })] };
    }

    if (subName === "audit") {
      const allowed = await hasClanAuthority(interaction, store, guildId, actorId, CLAN_PERMS.MANAGE_MEMBERS);
      if (!allowed) return { embeds: [errorEmbed("You do not have permission to view clan audit logs.")] };
      const target = args.member ? String(args.member) : null;
      const limit = Number(args.limit ?? 10);
      const rows = await store.getAudit(guildId, { targetDiscordUserId: target, limit });
      if (!rows.length) return { embeds: [veylEmbed({ title: "CLAN AUDIT LOG", description: "No audit entries found." })] };
      const lines = rows.map(r => {
        const when = r.created_at ? stamp(r.created_at, "R") : "";
        const actor = r.actor_discord_user_id ? `<@${r.actor_discord_user_id}>` : "system";
        const tgt = r.target_discord_user_id ? ` -> <@${r.target_discord_user_id}>` : "";
        return `- ${when} **${r.action}** by ${actor}${tgt}`;
      });
      return { embeds: [veylEmbed({ title: "CLAN AUDIT LOG", description: lines.join("\n").slice(0, 3900) })] };
    }

    return { embeds: [errorEmbed("Unknown clan subcommand.")] };
  }
};

export const clanCommands = [clanCommand];
