import { veylEmbed, errorEmbed } from "./embeds.js";
import { command, sub } from "../options.js";
import { createClanStore } from "../clan.js";
import { createSyncService } from "../sync.js";

async function getCtx(interaction, env) {
  if (!interaction.guild_id) return { error: "This command must be used in a server." };
  if (!env.CLAN_DB) return { error: "Clan database is not configured." };
  const guildId = interaction.guild_id;
  const actorId = interaction.member?.user?.id || interaction.user?.id;
  return { guildId, actorId, store: createClanStore(env.CLAN_DB), svc: createSyncService(env.CLAN_DB) };
}

async function profileEmbed(store, guildId, memberId, title) {
  const linked = await store.getLinkedIdentity(guildId, memberId);
  const sync = await store.getProfileSync(guildId, memberId);
  if (!linked) return errorEmbed("No verified linked Warframe account found for that member.");
  const snap = sync?.snapshot || {};
  const fields = [
    { name: "ACCOUNT", value: `${linked.warframeIgn} (${linked.platform})`, inline: true },
    { name: "MASTERY RANK", value: String(snap.masteryRank ?? sync?.masteryRank ?? "Unavailable"), inline: true },
    { name: "LAST SYNC", value: sync?.lastSyncedAt ? `<t:${Math.floor(new Date(sync.lastSyncedAt).getTime()/1000)}:R>` : "Never", inline: true },
    { name: "STATUS", value: sync?.lastSyncStatus || "never", inline: true },
  ];
  if (title === "WARFRAME PROGRESS") {
    fields.push(
      { name: "MISSIONS", value: String(snap.missionsCompleted ?? "Unavailable"), inline: true },
      { name: "QUESTS", value: String(snap.questCount ?? "Unavailable"), inline: true },
      { name: "INTRINSICS", value: String(snap.intrinsicCount ?? "Unavailable"), inline: true },
      { name: "WARFRAMES", value: String(snap.suitCount ?? "Unavailable"), inline: true },
      { name: "WEAPONS", value: String(snap.weaponCount ?? "Unavailable"), inline: true },
    );
  }
  if (sync?.lastSyncError) fields.push({ name: "LAST ERROR", value: String(sync.lastSyncError).slice(0, 1024), inline: false });
  return veylEmbed({ title, description: "Synced from public profile data (no credentials stored).", fields });
}

export const accountCommands = [
  {
    definition: command("profile", "Show linked Warframe account profile.", [
      { type: 6, name: "member", description: "Member to view (defaults to you).", required: false }
    ]),
    module: "warframe",
    async execute(interaction, env) {
      const ctx = await getCtx(interaction, env); if (ctx.error) return { embeds: [errorEmbed(ctx.error)] };
      const memberId = interaction.data?.options?.find(o=>o.name==="member")?.value || ctx.actorId;
      return { embeds: [await profileEmbed(ctx.store, ctx.guildId, memberId, "WARFRAME PROFILE")] };
    }
  },
  {
    definition: command("progress", "Show synced Warframe progression summary.", [
      { type: 6, name: "member", description: "Member to view (defaults to you).", required: false }
    ]),
    module: "warframe",
    async execute(interaction, env) {
      const ctx = await getCtx(interaction, env); if (ctx.error) return { embeds: [errorEmbed(ctx.error)] };
      const memberId = interaction.data?.options?.find(o=>o.name==="member")?.value || ctx.actorId;
      return { embeds: [await profileEmbed(ctx.store, ctx.guildId, memberId, "WARFRAME PROGRESS")] };
    }
  },
  {
    definition: command("sync", "Queue a Warframe profile refresh."),
    module: "warframe",
    async execute(interaction, env) {
      const ctx = await getCtx(interaction, env); if (ctx.error) return { embeds: [errorEmbed(ctx.error)] };
      const result = await ctx.svc.queueSyncJob(ctx.guildId, ctx.actorId, { requestedBy: ctx.actorId, source: "discord" });
      if (!result.ok) return { embeds: [errorEmbed(result.message || result.error || "Could not queue sync.")] };
      return { embeds: [veylEmbed({ title: "SYNC QUEUED", description: result.queued ? "A profile refresh job was queued. If server-side fetch is blocked, use the browser companion from the dashboard." : (result.message || "A sync job is already pending.") })] };
    }
  },
  {
    definition: command("sync-status", "Show Warframe sync status and recent snapshots."),
    module: "warframe",
    async execute(interaction, env) {
      const ctx = await getCtx(interaction, env); if (ctx.error) return { embeds: [errorEmbed(ctx.error)] };
      const status = await ctx.svc.getSyncStatus(ctx.guildId, ctx.actorId);
      const s = status.sync;
      const lines = (status.snapshots || []).slice(0,5).map(x => `#${x.id} ${x.captured_at} MR ${x.mastery_rank ?? "?"} (${x.source || "?"})`).join("\n") || "No snapshots.";
      return { embeds: [veylEmbed({ title: "SYNC STATUS", fields: [
        { name: "ACCOUNT ID", value: s?.warframe_account_id ? `\`${s.warframe_account_id}\`` : "Not set (use browser companion)", inline: false },
        { name: "LAST SYNC", value: s?.last_synced_at || "Never", inline: true },
        { name: "STATUS", value: s?.last_sync_status || "never", inline: true },
        { name: "ERROR", value: s?.last_sync_error || "None", inline: false },
        { name: "RECENT SNAPSHOTS", value: lines.slice(0,1024), inline: false }
      ] })] };
    }
  }
];
