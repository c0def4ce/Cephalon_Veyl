import { veylEmbed } from "./embeds.js";
import { command, user, role, str, channel, MEMBER_PERMS } from "../options.js";
import { subcommandOf, argsOf } from "../parse.js";
import { discord, discordOrNull } from "../discord.js";
import { setGuildSetting, getGuildSettings } from "../storage.js";
import {
  PERMS,
  hasPermission,
  loadActors,
  loadTarget,
  recordCase,
  reasonFor,
  succeed,
  fail,
  NO_MEMBER
} from "../moderation.js";
import { grantRole, revokeRole, parseEmoji, emojiPathSegment, emojiKey, setReactionRole, removeReactionRole, getReactionRoles } from "../roles.js";

const SNOWFLAKE = /^\d{17,20}$/;

function roleProblem(actors, roleId, { checkModerator }) {
  const target = actors.roles.get(roleId);
  if (!target) return "That role does not exist in this server.";
  if (roleId === actors.guildId) return "The @everyone role cannot be assigned.";
  if (target.managed) return "That role is managed by an integration and cannot be assigned.";
  if (target.position >= actors.bot.top) return "CEPHALON VEYL's highest role must be above that role.";
  if (checkModerator && actors.moderator.id !== actors.guild.owner_id && target.position >= actors.moderator.top) {
    return "Your highest role must be above that role.";
  }
  return null;
}

function requireManageRoles(actors) {
  if (!hasPermission(actors.moderator.perms, PERMS.ManageRoles)) return "You do not have the permission needed for this action.";
  if (!hasPermission(actors.bot.perms, PERMS.ManageRoles)) return "CEPHALON VEYL lacks the Manage Roles permission.";
  return null;
}

const roleCommand = {
  definition: command("role", "Give or remove a role from a member.", {
    defaultPermissions: MEMBER_PERMS.MANAGE_ROLES,
    options: [
      { type: 1, name: "add", description: "Give a role to a member.", options: [user("user", "Member to receive the role.", true), role("role", "Role to give.", true)] },
      { type: 1, name: "remove", description: "Remove a role from a member.", options: [user("user", "Member to lose the role.", true), role("role", "Role to remove.", true)] }
    ]
  }),
  module: "roles",
  async execute(interaction, env) {
    const actors = await loadActors(env, interaction);
    const denied = requireManageRoles(actors);
    if (denied) return fail(denied);

    const sub = subcommandOf(interaction);
    const args = argsOf(interaction);
    const problem = roleProblem(actors, args.role, { checkModerator: true });
    if (problem) return fail(problem);

    const target = await loadTarget(env, actors, args.user);
    if (!target) return fail(NO_MEMBER);
    const reason = reasonFor(interaction, `Role ${sub}`);

    if (sub === "add") {
      if (target.member.roles.includes(args.role)) return fail("That member already has that role.");
      await grantRole(env, actors.guildId, args.user, args.role, reason);
      await recordCase(env, actors.guildId, { action: "role-add", targetId: args.user, targetText: `<@${args.user}>`, moderatorId: interaction.member.user.id, details: { roleId: args.role } });
      return succeed("ROLE GIVEN", `<@&${args.role}> was given to <@${args.user}>.`);
    }

    if (!target.member.roles.includes(args.role)) return fail("That member does not have that role.");
    await revokeRole(env, actors.guildId, args.user, args.role, reason);
    await recordCase(env, actors.guildId, { action: "role-remove", targetId: args.user, targetText: `<@${args.user}>`, moderatorId: interaction.member.user.id, details: { roleId: args.role } });
    return succeed("ROLE REMOVED", `<@&${args.role}> was removed from <@${args.user}>.`);
  }
};

const joinroleCommand = {
  definition: command("joinrole", "Set the role CEPHALON VEYL gives to new members.", {
    defaultPermissions: MEMBER_PERMS.MANAGE_ROLES,
    options: [
      { type: 1, name: "set", description: "Give this role to every new member.", options: [role("role", "Role to give on join.", true)] },
      { type: 1, name: "clear", description: "Stop giving a role on join.", options: [] },
      { type: 1, name: "show", description: "Show the current join role.", options: [] }
    ]
  }),
  module: "roles",
  ephemeral: () => true,
  async execute(interaction, env) {
    const actors = await loadActors(env, interaction);
    const sub = subcommandOf(interaction);
    if (sub === "show") {
      const settings = await getGuildSettings(env.ORDIS_KV, actors.guildId);
      return { embeds: [veylEmbed({ title: "JOIN ROLE", description: settings.joinRoleId ? `<@&${settings.joinRoleId}>` : "Not set" })] };
    }

    const denied = requireManageRoles(actors);
    if (denied) return fail(denied);

    if (sub === "clear") {
      await setGuildSetting(env.ORDIS_KV, actors.guildId, "joinRoleId", null);
      return succeed("JOIN ROLE CLEARED", "New members will no longer receive a role automatically.");
    }

    const roleId = argsOf(interaction).role;
    const problem = roleProblem(actors, roleId, { checkModerator: true });
    if (problem) return fail(problem);
    await setGuildSetting(env.ORDIS_KV, actors.guildId, "joinRoleId", roleId);
    return succeed("JOIN ROLE SET", `New members will receive <@&${roleId}>.`);
  }
};

async function reactionAdd(interaction, env, actors, args) {
  if (!SNOWFLAKE.test(args.message_id)) return fail("Message ID must be a numeric Discord ID.");
  const problem = roleProblem(actors, args.role, { checkModerator: true });
  if (problem) return fail(problem);

  const channelId = args.channel ?? interaction.channel_id;
  const message = await discordOrNull(env, "GET", `/channels/${channelId}/messages/${args.message_id}`);
  if (!message) return fail("That message was not found in the chosen channel.");

  const emoji = parseEmoji(args.emoji);
  try {
    await discord(env, "PUT", `/channels/${channelId}/messages/${args.message_id}/reactions/${emojiPathSegment(emoji)}/@me`);
  } catch {
    return fail("CEPHALON VEYL could not use that emoji. Use a standard emoji or one from this server.");
  }

  await setReactionRole(env.ORDIS_KV, actors.guildId, args.message_id, emojiKey(emoji), { roleId: args.role, channelId });
  return succeed("REACTION ROLE ADDED", `Reacting with ${args.emoji} on that message gives <@&${args.role}>.`);
}

const reactionroleCommand = {
  definition: command("reactionrole", "Manage roles given by reacting to a message.", {
    defaultPermissions: MEMBER_PERMS.MANAGE_ROLES,
    options: [
      {
        type: 1, name: "add", description: "Give a role when members react with an emoji.",
        options: [
          str("message_id", "ID of the message to watch.", { required: true }),
          str("emoji", "Emoji to react with, such as 🔥 or a custom emoji.", { required: true }),
          role("role", "Role to give.", true),
          channel("channel", "Channel the message is in. Defaults to this channel.", { types: [0] })
        ]
      },
      {
        type: 1, name: "remove", description: "Stop a reaction from giving a role.",
        options: [str("message_id", "ID of the message.", { required: true }), str("emoji", "Emoji to stop tracking.", { required: true })]
      },
      { type: 1, name: "list", description: "List reaction roles on a message.", options: [str("message_id", "ID of the message.", { required: true })] }
    ]
  }),
  module: "roles",
  async execute(interaction, env) {
    const actors = await loadActors(env, interaction);
    const sub = subcommandOf(interaction);
    const args = argsOf(interaction);
    const denied = requireManageRoles(actors);
    if (denied) return fail(denied);

    if (sub === "add") return reactionAdd(interaction, env, actors, args);

    if (!SNOWFLAKE.test(args.message_id)) return fail("Message ID must be a numeric Discord ID.");

    if (sub === "remove") {
      const removed = await removeReactionRole(env.ORDIS_KV, actors.guildId, args.message_id, emojiKey(parseEmoji(args.emoji)));
      return removed
        ? succeed("REACTION ROLE REMOVED", `${args.emoji} no longer gives a role on that message.`)
        : fail("No reaction role uses that emoji on that message.");
    }

    const map = await getReactionRoles(env.ORDIS_KV, actors.guildId, args.message_id);
    const lines = Object.entries(map).map(([key, entry]) => `${key} → <@&${entry.roleId}>`);
    return {
      embeds: [veylEmbed({
        title: "REACTION ROLES",
        description: lines.length ? lines.join("\n") : "No reaction roles on that message."
      })]
    };
  }
};

export const roleCommands = [roleCommand, joinroleCommand, reactionroleCommand];
