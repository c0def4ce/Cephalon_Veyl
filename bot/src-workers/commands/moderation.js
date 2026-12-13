import { veylEmbed } from "./embeds.js";
import { command, user, str, int, channel, MEMBER_PERMS, REASON_MAX } from "../options.js";
import { argsOf } from "../parse.js";
import { discord, discordOrNull } from "../discord.js";
import { addWarning, listWarnings, clearWarnings } from "../storage.js";
import { parseDuration, TIMEOUT_MAX_MS, PURGE_MAX_AGE_MS } from "../../src/modules/moderation/policy.js";
import {
  PERMS,
  hasPermission,
  loadActors,
  loadTarget,
  checkMemberAction,
  checkChannelAction,
  recordCase,
  reasonFor,
  succeed,
  fail,
  NO_MEMBER
} from "../moderation.js";
import { stamp } from "./utility.js";

const SNOWFLAKE = /^\d{17,20}$/;
const PURGE_SCAN_LIMIT = 100;

async function gate(env, interaction, userId, { permission, botPermission = null }) {
  const actors = await loadActors(env, interaction);
  const target = await loadTarget(env, actors, userId);
  const verdict = checkMemberAction(actors, target, { targetId: userId, permission, botPermission });
  return { actors, target, verdict };
}

function userOption(args) {
  return args.user;
}

function invoker(interaction) {
  return interaction.member.user;
}

function targetText(id) {
  return `<@${id}>`;
}

const banCommand = {
  definition: command("ban", "Ban a user from the server, whether or not they are a member.", {
    defaultPermissions: MEMBER_PERMS.BAN,
    options: [
      user("user", "User to ban.", true),
      str("reason", "Why the user is banned.", { maxLength: REASON_MAX }),
      int("delete_days", "Days of recent messages to delete (0 to 7).", { min: 0, max: 7 })
    ]
  }),
  module: "moderation",
  async execute(interaction, env) {
    const args = argsOf(interaction);
    const userId = userOption(args);
    const { actors, verdict } = await gate(env, interaction, userId, { permission: PERMS.BanMembers, botPermission: PERMS.BanMembers });
    if (!verdict.ok) return fail(verdict.message);

    const deleteDays = args.delete_days ?? 0;
    await discord(env, "PUT", `/guilds/${actors.guildId}/bans/${userId}`, {
      body: { delete_message_seconds: deleteDays * 24 * 60 * 60 },
      reason: reasonFor(interaction, args.reason)
    });
    const caseNumber = await recordCase(env, actors.guildId, {
      action: "ban", targetId: userId, targetText: targetText(userId), moderatorId: invoker(interaction).id,
      reason: args.reason ?? null, details: { deleteDays }
    });
    return succeed("USER BANNED", `${targetText(userId)} is banned. Case #${caseNumber}.`);
  }
};

const unbanCommand = {
  definition: command("unban", "Lift a ban using the user's ID.", {
    defaultPermissions: MEMBER_PERMS.BAN,
    options: [
      str("user_id", "Discord ID of the banned user.", { required: true }),
      str("reason", "Why the ban is lifted.", { maxLength: REASON_MAX })
    ]
  }),
  module: "moderation",
  async execute(interaction, env) {
    const actors = await loadActors(env, interaction);
    if (!hasPermission(actors.moderator.perms, PERMS.BanMembers)) return fail("You do not have the permission needed for this action.");
    if (!hasPermission(actors.bot.perms, PERMS.BanMembers)) return fail("CEPHALON VEYL lacks the Discord permission needed for this action.");

    const args = argsOf(interaction);
    const userId = String(args.user_id).trim();
    if (!SNOWFLAKE.test(userId)) return fail("User ID must be a numeric Discord ID.");

    const ban = await discordOrNull(env, "GET", `/guilds/${actors.guildId}/bans/${userId}`);
    if (!ban) return fail("That user is not banned from this server.");

    await discord(env, "DELETE", `/guilds/${actors.guildId}/bans/${userId}`, { reason: reasonFor(interaction, args.reason) });
    const caseNumber = await recordCase(env, actors.guildId, {
      action: "unban", targetId: userId, targetText: targetText(userId), moderatorId: invoker(interaction).id, reason: args.reason ?? null
    });
    return succeed("BAN LIFTED", `${targetText(userId)} can rejoin the server. Case #${caseNumber}.`);
  }
};

const kickCommand = {
  definition: command("kick", "Remove a member from the server. They can rejoin.", {
    defaultPermissions: MEMBER_PERMS.KICK,
    options: [user("user", "Member to kick.", true), str("reason", "Why the member is removed.", { maxLength: REASON_MAX })]
  }),
  module: "moderation",
  async execute(interaction, env) {
    const args = argsOf(interaction);
    const userId = userOption(args);
    const { actors, target, verdict } = await gate(env, interaction, userId, { permission: PERMS.KickMembers, botPermission: PERMS.KickMembers });
    if (!verdict.ok) return fail(verdict.message);
    if (!target) return fail(NO_MEMBER);

    await discord(env, "DELETE", `/guilds/${actors.guildId}/members/${userId}`, { reason: reasonFor(interaction, args.reason) });
    const caseNumber = await recordCase(env, actors.guildId, {
      action: "kick", targetId: userId, targetText: targetText(userId), moderatorId: invoker(interaction).id, reason: args.reason ?? null
    });
    return succeed("MEMBER KICKED", `${targetText(userId)} was removed from the server. Case #${caseNumber}.`);
  }
};

async function voiceMute(env, interaction, { mute }) {
  const args = argsOf(interaction);
  const userId = userOption(args);
  const permission = PERMS.MuteMembers;
  const { actors, target, verdict } = await gate(env, interaction, userId, { permission, botPermission: permission });
  if (!verdict.ok) return fail(verdict.message);
  if (!target) return fail(NO_MEMBER);

  const state = await discordOrNull(env, "GET", `/guilds/${actors.guildId}/voice-states/${userId}`);
  if (!state?.channel_id) {
    return fail(mute
      ? "That member is not in a voice channel. Voice mute only applies to members in voice."
      : "That member is not in a voice channel.");
  }
  if (mute && state.mute) return fail("That member is already server-muted.");
  if (!mute && !state.mute) return fail("That member is not server-muted.");

  const reason = args.reason ?? null;
  await discord(env, "PATCH", `/guilds/${actors.guildId}/members/${userId}`, {
    body: { mute },
    reason: reasonFor(interaction, reason)
  });
  const caseNumber = await recordCase(env, actors.guildId, {
    action: mute ? "mute" : "unmute", targetId: userId, targetText: targetText(userId), moderatorId: invoker(interaction).id, reason
  });
  return mute
    ? succeed("MEMBER MUTED", `${targetText(userId)} is server-muted in voice. Case #${caseNumber}.`)
    : succeed("MEMBER UNMUTED", `${targetText(userId)} can speak in voice again. Case #${caseNumber}.`);
}

const muteCommand = {
  definition: command("mute", "Server-mute a member who is in a voice channel.", {
    defaultPermissions: MEMBER_PERMS.MUTE,
    options: [user("user", "Member to mute.", true), str("reason", "Why the member is muted.", { maxLength: REASON_MAX })]
  }),
  module: "moderation",
  execute: (interaction, env) => voiceMute(env, interaction, { mute: true })
};

const unmuteCommand = {
  definition: command("unmute", "Remove a server mute from a member in voice.", {
    defaultPermissions: MEMBER_PERMS.MUTE,
    options: [user("user", "Member to unmute.", true), str("reason", "Why the mute is removed.", { maxLength: REASON_MAX })]
  }),
  module: "moderation",
  execute: (interaction, env) => voiceMute(env, interaction, { mute: false })
};

const timeoutCommand = {
  definition: command("timeout", "Temporarily stop a member from chatting.", {
    defaultPermissions: MEMBER_PERMS.MODERATE,
    options: [
      user("user", "Member to time out.", true),
      str("duration", "For example 10m, 2h or 3d. Maximum 28d.", { required: true }),
      str("reason", "Why the timeout is applied.", { maxLength: REASON_MAX })
    ]
  }),
  module: "moderation",
  async execute(interaction, env) {
    const args = argsOf(interaction);
    const userId = userOption(args);
    const { actors, target, verdict } = await gate(env, interaction, userId, { permission: PERMS.ModerateMembers, botPermission: PERMS.ModerateMembers });
    if (!verdict.ok) return fail(verdict.message);
    if (!target) return fail(NO_MEMBER);

    const durationMs = parseDuration(args.duration);
    if (durationMs === null || durationMs > TIMEOUT_MAX_MS) return fail("Duration must look like 10m, 2h or 3d, and cannot exceed 28d.");

    const until = new Date(Date.now() + durationMs);
    await discord(env, "PATCH", `/guilds/${actors.guildId}/members/${userId}`, {
      body: { communication_disabled_until: until.toISOString() },
      reason: reasonFor(interaction, args.reason)
    });
    const caseNumber = await recordCase(env, actors.guildId, {
      action: "timeout", targetId: userId, targetText: targetText(userId), moderatorId: invoker(interaction).id,
      reason: args.reason ?? null, details: { until: until.toISOString() }
    });
    return succeed("TIMEOUT APPLIED", `${targetText(userId)} is timed out until ${stamp(until)}. Case #${caseNumber}.`);
  }
};

const untimeoutCommand = {
  definition: command("untimeout", "Remove a member's timeout.", {
    defaultPermissions: MEMBER_PERMS.MODERATE,
    options: [user("user", "Member to release.", true), str("reason", "Why the timeout is removed.", { maxLength: REASON_MAX })]
  }),
  module: "moderation",
  async execute(interaction, env) {
    const args = argsOf(interaction);
    const userId = userOption(args);
    const { actors, target, verdict } = await gate(env, interaction, userId, { permission: PERMS.ModerateMembers, botPermission: PERMS.ModerateMembers });
    if (!verdict.ok) return fail(verdict.message);
    if (!target) return fail(NO_MEMBER);

    const until = target.member.communication_disabled_until;
    if (!until || new Date(until) <= new Date()) return fail("That member is not currently timed out.");

    await discord(env, "PATCH", `/guilds/${actors.guildId}/members/${userId}`, {
      body: { communication_disabled_until: null },
      reason: reasonFor(interaction, args.reason)
    });
    const caseNumber = await recordCase(env, actors.guildId, {
      action: "untimeout", targetId: userId, targetText: targetText(userId), moderatorId: invoker(interaction).id, reason: args.reason ?? null
    });
    return succeed("TIMEOUT REMOVED", `${targetText(userId)} can chat again. Case #${caseNumber}.`);
  }
};

const warnCommand = {
  definition: command("warn", "Record a warning against a member.", {
    defaultPermissions: MEMBER_PERMS.MODERATE,
    options: [user("user", "Member to warn.", true), str("reason", "Why the warning is given.", { required: true, maxLength: REASON_MAX })]
  }),
  module: "moderation",
  async execute(interaction, env) {
    const args = argsOf(interaction);
    const userId = userOption(args);
    const { actors, verdict } = await gate(env, interaction, userId, { permission: PERMS.ModerateMembers });
    if (!verdict.ok) return fail(verdict.message);

    const warnings = await addWarning(env.ORDIS_KV, actors.guildId, userId, {
      moderatorId: invoker(interaction).id, reason: args.reason
    });
    const total = warnings.filter(w => !w.clearedAt).length;
    const caseNumber = await recordCase(env, actors.guildId, {
      action: "warn", targetId: userId, targetText: targetText(userId), moderatorId: invoker(interaction).id, reason: args.reason
    });
    return succeed("WARNING RECORDED", `${targetText(userId)} has been warned. Case #${caseNumber}.`, [
      { name: "ACTIVE WARNINGS", value: String(total), inline: true },
      { name: "REASON", value: args.reason, inline: false }
    ]);
  }
};

const warningsCommand = {
  definition: command("warnings", "List a member's active warnings.", {
    defaultPermissions: MEMBER_PERMS.MODERATE,
    options: [user("user", "Member to check.", true)]
  }),
  module: "moderation",
  ephemeral: () => true,
  async execute(interaction, env) {
    const actors = await loadActors(env, interaction);
    if (!hasPermission(actors.moderator.perms, PERMS.ModerateMembers)) return fail("You do not have the permission needed for this action.");

    const userId = userOption(argsOf(interaction));
    const active = (await listWarnings(env.ORDIS_KV, actors.guildId, userId)).filter(w => !w.clearedAt);
    const latest = active.slice(-10).reverse();
    const name = (await discordOrNull(env, "GET", `/users/${userId}`))?.username ?? userId;
    const lines = latest.map(w => `**#${w.id}** · ${stamp(w.createdAt, "d")} · <@${w.moderatorId}>\n${w.reason}`);

    return {
      embeds: [veylEmbed({
        title: `WARNINGS // ${name.toUpperCase()}`,
        description: active.length === 0
          ? "No active warnings."
          : `${active.length} active warning(s). Showing the latest ${latest.length}.\n\n${lines.join("\n\n")}`.slice(0, 4000)
      })]
    };
  }
};

const clearwarningsCommand = {
  definition: command("clearwarnings", "Clear a member's active warnings. History is kept.", {
    defaultPermissions: MEMBER_PERMS.MODERATE,
    options: [user("user", "Member whose warnings to clear.", true)]
  }),
  module: "moderation",
  async execute(interaction, env) {
    const args = argsOf(interaction);
    const userId = userOption(args);
    const { actors, verdict } = await gate(env, interaction, userId, { permission: PERMS.ModerateMembers });
    if (!verdict.ok) return fail(verdict.message);

    const cleared = await clearWarnings(env.ORDIS_KV, actors.guildId, userId);
    const caseNumber = await recordCase(env, actors.guildId, {
      action: "clearwarnings", targetId: userId, targetText: targetText(userId), moderatorId: invoker(interaction).id, details: { cleared }
    });
    return succeed("WARNINGS CLEARED", `Cleared ${cleared} active warning(s) for ${targetText(userId)}. Case #${caseNumber}.`);
  }
};

const purgeCommand = {
  definition: command("purge", "Delete recent messages from this channel.", {
    defaultPermissions: MEMBER_PERMS.MANAGE_MESSAGES,
    options: [
      int("amount", "How many messages to delete, from the latest 100 scanned.", { required: true, min: 1, max: PURGE_SCAN_LIMIT }),
      user("user", "Only delete messages from this user.")
    ]
  }),
  module: "moderation",
  async execute(interaction, env) {
    const actors = await loadActors(env, interaction);
    const target = await discord(env, "GET", `/channels/${interaction.channel_id}`);
    const problem = await checkChannelAction(env, actors, target, PERMS.ManageMessages);
    if (problem) return fail(problem);

    const args = argsOf(interaction);
    const cutoff = Date.now() - PURGE_MAX_AGE_MS;
    const scanned = await discord(env, "GET", `/channels/${target.id}/messages?limit=${PURGE_SCAN_LIMIT}`);
    const selected = scanned
      .filter(message => new Date(message.timestamp).getTime() > cutoff)
      .filter(message => !args.user || message.author.id === args.user)
      .slice(0, args.amount);
    if (selected.length === 0) return fail("No matching messages from the latest 100 are less than 14 days old.");

    if (selected.length === 1) {
      await discord(env, "DELETE", `/channels/${target.id}/messages/${selected[0].id}`);
    } else {
      await discord(env, "POST", `/channels/${target.id}/messages/bulk-delete`, { body: { messages: selected.map(m => m.id) } });
    }
    const caseNumber = await recordCase(env, actors.guildId, {
      action: "purge", targetId: target.id, targetText: `<#${target.id}>`, moderatorId: invoker(interaction).id,
      details: { deleted: selected.length, scanned: scanned.length, userId: args.user ?? null }
    });
    return succeed("MESSAGES PURGED", `Deleted ${selected.length} message(s) in <#${target.id}>. Case #${caseNumber}.`);
  }
};

const slowmodeCommand = {
  definition: command("slowmode", "Set the message cooldown for a channel.", {
    defaultPermissions: MEMBER_PERMS.MANAGE_CHANNELS,
    options: [
      int("seconds", "Cooldown in seconds. 0 turns slowmode off.", { required: true, min: 0, max: 21600 }),
      channel("channel", "Channel to change. Defaults to this channel.", { types: [0] })
    ]
  }),
  module: "moderation",
  async execute(interaction, env) {
    const actors = await loadActors(env, interaction);
    const args = argsOf(interaction);
    const target = await discord(env, "GET", `/channels/${args.channel ?? interaction.channel_id}`);
    const problem = await checkChannelAction(env, actors, target, PERMS.ManageChannels);
    if (problem) return fail(problem);

    const seconds = args.seconds;
    await discord(env, "PATCH", `/channels/${target.id}`, {
      body: { rate_limit_per_user: seconds },
      reason: `Slowmode ${seconds}s · by ${invoker(interaction).username}`
    });
    const caseNumber = await recordCase(env, actors.guildId, {
      action: "slowmode", targetId: target.id, targetText: `<#${target.id}>`, moderatorId: invoker(interaction).id, details: { seconds }
    });
    return succeed("SLOWMODE UPDATED", seconds === 0
      ? `Slowmode is off in <#${target.id}>. Case #${caseNumber}.`
      : `Slowmode in <#${target.id}> is ${seconds} second(s). Case #${caseNumber}.`);
  }
};

async function setSendPermission(env, interaction, { lock }) {
  const actors = await loadActors(env, interaction);
  const args = argsOf(interaction);
  const target = await discord(env, "GET", `/channels/${args.channel ?? interaction.channel_id}`);
  const problem = await checkChannelAction(env, actors, target, PERMS.ManageChannels);
  if (problem) return fail(problem);

  const overwrites = target.permission_overwrites ?? [];
  const existing = overwrites.find(o => o.id === actors.guildId);
  const send = PERMS.SendMessages;
  const allow = existing ? BigInt(existing.allow) : 0n;
  const deny = existing ? BigInt(existing.deny) : 0n;
  const nextAllow = allow & ~send;
  const nextDeny = lock ? deny | send : deny & ~send;

  if (existing || lock) {
    await discord(env, "PUT", `/channels/${target.id}/permissions/${actors.guildId}`, {
      body: { type: 0, allow: String(nextAllow), deny: String(nextDeny) },
      reason: `${lock ? "Lock" : "Unlock"} · by ${invoker(interaction).username}`
    });
  }
  const caseNumber = await recordCase(env, actors.guildId, {
    action: lock ? "lock" : "unlock", targetId: target.id, targetText: `<#${target.id}>`, moderatorId: invoker(interaction).id
  });
  return succeed(lock ? "CHANNEL LOCKED" : "CHANNEL UNLOCKED", lock
    ? `<#${target.id}> is locked for @everyone. Case #${caseNumber}.`
    : `<#${target.id}> uses its default send permissions again. Case #${caseNumber}.`);
}

const lockCommand = {
  definition: command("lock", "Stop everyone from sending messages in a channel.", {
    defaultPermissions: MEMBER_PERMS.MANAGE_CHANNELS,
    options: [channel("channel", "Channel to lock. Defaults to this channel.", { types: [0] })]
  }),
  module: "moderation",
  execute: (interaction, env) => setSendPermission(env, interaction, { lock: true })
};

const unlockCommand = {
  definition: command("unlock", "Restore the default send permission for @everyone in a channel.", {
    defaultPermissions: MEMBER_PERMS.MANAGE_CHANNELS,
    options: [channel("channel", "Channel to unlock. Defaults to this channel.", { types: [0] })]
  }),
  module: "moderation",
  execute: (interaction, env) => setSendPermission(env, interaction, { lock: false })
};

export const moderationCommands = [
  banCommand, unbanCommand, kickCommand, muteCommand, unmuteCommand,
  timeoutCommand, untimeoutCommand, warnCommand, warningsCommand, clearwarningsCommand,
  purgeCommand, slowmodeCommand, lockCommand, unlockCommand
];
