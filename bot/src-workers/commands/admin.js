import { veylEmbed, errorEmbed, WARNING_COLOUR } from "./embeds.js";
import { command, channel, str, CONTEXT, MEMBER_PERMS } from "../options.js";
import { subcommandOf, argsOf } from "../parse.js";
import { discord } from "../discord.js";
import { getGuildSettings, setLogChannel } from "../storage.js";
import { PERMS, channelPermissions, hasPermission, loadActors, checkAdminRole } from "../moderation.js";

const LOG_CHANNEL_REQUIRED = [PERMS.ViewChannel, PERMS.SendMessages, PERMS.EmbedLinks];

const configCommand = {
  definition: command("config", "View or change CEPHALON VEYL settings for this server.", {
    defaultPermissions: MEMBER_PERMS.MANAGE_GUILD,
    options: [
      { type: 1, name: "show", description: "Show this server's CEPHALON VEYL settings.", options: [] },
      {
        type: 1, name: "logchannel", description: "Set or clear the channel used for moderation logs.",
        options: [channel("channel", "Text channel for logs. Leave empty to clear.", { types: [0] })]
      }
    ]
  }),
  module: "admin",
  ephemeral: () => true,
  async execute(interaction, env) {
    if (!hasPermission(BigInt(interaction.member.permissions || 0), PERMS.ManageGuild)) {
      return { embeds: [errorEmbed("You need the Manage Server permission to change CEPHALON VEYL settings.")] };
    }

    const guildId = interaction.guild_id;
    const sub = subcommandOf(interaction);
    const args = argsOf(interaction);
    const settings = await getGuildSettings(env.ORDIS_KV, guildId);

    if (sub === "show") {
      return {
        embeds: [veylEmbed({
          title: "SERVER CONFIGURATION",
          fields: [{ name: "MODERATION LOG CHANNEL", value: settings.logChannelId ? `<#${settings.logChannelId}>` : "Not set", inline: false }]
        })]
      };
    }

    if (!args.channel) {
      await setLogChannel(env.ORDIS_KV, guildId, null);
      return { embeds: [veylEmbed({ title: "SETTINGS SAVED", description: "Moderation log channel cleared." })] };
    }

    const actors = await loadActors(env, interaction);
    const target = await discord(env, "GET", `/channels/${args.channel}`);
    const botPerms = channelPermissions({
      guildId,
      memberId: actors.bot.id,
      roleIds: actors.bot.roleIds,
      guildBits: actors.bot.perms,
      overwrites: target.permission_overwrites
    });
    const missing = LOG_CHANNEL_REQUIRED.some(flag => (botPerms & flag) !== flag);
    if (missing) {
      return {
        embeds: [veylEmbed({
          title: "CHANNEL NOT USABLE",
          description: `CEPHALON VEYL needs View Channel, Send Messages and Embed Links in <#${target.id}> before it can log there.`,
          colour: WARNING_COLOUR
        })]
      };
    }

    await setLogChannel(env.ORDIS_KV, guildId, target.id);
    return { embeds: [veylEmbed({ title: "SETTINGS SAVED", description: `Moderation logs will be sent to <#${target.id}>.` })] };
  }
};

const announceCommand = {
  definition: command("announce", "Send a message to a channel (Admin/Founder only)", {
    defaultPermissions: MEMBER_PERMS.ADMIN,
    options: [
      channel("channel", "Channel to send the message to", { required: true, types: [0] }),
      str("message", "Message to send", { required: true })
    ]
  }),
  module: "admin",
  async execute(interaction, env) {
    const actors = await loadActors(env, interaction);
    const denied = checkAdminRole(actors);
    if (denied) return { embeds: [errorEmbed(denied)] };

    const args = argsOf(interaction);
    const username = interaction.member.user.username;
    try {
      await discord(env, "POST", `/channels/${args.channel}/messages`, {
        body: {
          allowed_mentions: { parse: [] },
          embeds: [veylEmbed({
            title: "CEPHALON VEYL // ANNOUNCE",
            description: `**${username}** issued an announcement:`,
            fields: [{ name: "MESSAGE", value: args.message, inline: false }]
          })]
        }
      });
      return { embeds: [veylEmbed({ title: "ANNOUNCEMENT SENT", description: `Message sent to <#${args.channel}>.` })] };
    } catch {
      return { embeds: [errorEmbed("Failed to send message to the selected channel.")] };
    }
  }
};

export const adminCommands = [configCommand, announceCommand];
