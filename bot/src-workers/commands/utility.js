import { veylEmbed } from "./embeds.js";
import { discord } from "../discord.js";
import { command, user, role, channel } from "../options.js";

const TYPE_LABELS = {
  0: "Text",
  2: "Voice",
  4: "Category",
  5: "Announcement",
  13: "Stage",
  15: "Forum",
  11: "Public thread",
  12: "Private thread"
};

const SNOWFLAKE_EPOCH = 1420070400000n;

export function snowflakeDate(id) {
  return new Date(Number((BigInt(id) >> 22n) + SNOWFLAKE_EPOCH));
}

export function stamp(value, style = "F") {
  return `<t:${Math.floor(new Date(value).getTime() / 1000)}:${style}>`;
}

function resolvedOf(interaction, kind, id) {
  return interaction.data?.resolved?.[kind]?.[id] ?? null;
}

function optionValue(interaction, name) {
  return interaction.data?.options?.find(option => option.name === name)?.value ?? null;
}

function truncate(text, max = 1024) {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

function avatarUrl(u, size = 1024) {
  if (u.avatar) return `https://cdn.discordapp.com/avatars/${u.id}/${u.avatar}.png?size=${size}`;
  return `https://cdn.discordapp.com/embed/avatars/${Number((BigInt(u.id) >> 22n) % 6n)}.png`;
}

const pingCommand = {
  definition: command("ping", "Check the CEPHALON VEYL relay connection."),
  module: "utility",
  async execute() {
    return {
      embeds: [veylEmbed({
        title: "RELAY ONLINE",
        description: "Cephalon link is stable.",
        fields: [{ name: "INTERACTION PATH", value: "Cloudflare edge", inline: true }]
      })]
    };
  }
};

const botinfoCommand = {
  definition: command("botinfo", "Show CEPHALON VEYL runtime information."),
  module: "utility",
  async execute(interaction, env) {
    return {
      embeds: [veylEmbed({
        title: "CEPHALON VEYL // SYSTEM STATUS",
        fields: [
          { name: "RUNTIME", value: "Cloudflare Workers", inline: true },
          { name: "STORAGE", value: "Cloudflare KV", inline: true },
          { name: "INTERACTIONS", value: "HTTP endpoint", inline: true },
          { name: "LOG LEVEL", value: env.LOG_LEVEL || "info", inline: true }
        ]
      })]
    };
  }
};

const serverinfoCommand = {
  definition: command("serverinfo", "Show information about this server."),
  module: "utility",
  async execute(interaction, env) {
    const guildId = interaction.guild_id;
    const [guild, channels] = await Promise.all([
      discord(env, "GET", `/guilds/${guildId}?with_counts=true`),
      discord(env, "GET", `/guilds/${guildId}/channels`)
    ]);
    const icon = guild.icon ? `https://cdn.discordapp.com/icons/${guildId}/${guild.icon}.png?size=256` : null;
    return {
      embeds: [veylEmbed({
        title: guild.name.toUpperCase(),
        fields: [
          { name: "SERVER ID", value: guild.id, inline: true },
          { name: "OWNER", value: `<@${guild.owner_id}>`, inline: true },
          { name: "MEMBERS", value: String(guild.approximate_member_count ?? "Unknown"), inline: true },
          { name: "CHANNELS", value: String(channels.length), inline: true },
          { name: "ROLES", value: String(guild.roles?.length ?? "Unknown"), inline: true },
          { name: "BOOST TIER", value: String(guild.premium_tier), inline: true },
          { name: "CREATED", value: stamp(snowflakeDate(guild.id)), inline: false },
          ...(icon ? [{ name: "ICON", value: `[View](${icon})`, inline: false }] : [])
        ]
      })]
    };
  }
};

const userinfoCommand = {
  definition: command("userinfo", "Show information about a user.", {
    options: [user("user", "The user to inspect. Defaults to you.")]
  }),
  module: "utility",
  async execute(interaction) {
    const userId = optionValue(interaction, "user") ?? interaction.member.user.id;
    const target = resolvedOf(interaction, "users", userId) ?? interaction.member.user;
    const member = resolvedOf(interaction, "members", userId);
    const roles = (member?.roles ?? []).map(id => `<@&${id}>`);
    const timedOut = member?.communication_disabled_until && new Date(member.communication_disabled_until) > new Date();

    return {
      embeds: [veylEmbed({
        title: target.username.toUpperCase(),
        fields: [
          { name: "USER ID", value: target.id, inline: true },
          { name: "BOT", value: target.bot ? "Yes" : "No", inline: true },
          { name: "TIMED OUT", value: timedOut ? `Until ${stamp(member.communication_disabled_until, "R")}` : "No", inline: true },
          { name: "ACCOUNT CREATED", value: stamp(snowflakeDate(target.id)), inline: false },
          { name: "JOINED SERVER", value: member?.joined_at ? stamp(member.joined_at) : "Not a member of this server", inline: false },
          { name: `ROLES (${roles.length})`, value: truncate(roles.join(" ") || "None"), inline: false }
        ]
      })]
    };
  }
};

const avatarCommand = {
  definition: command("avatar", "Show a user's avatar.", {
    options: [user("user", "The user whose avatar to show. Defaults to you.")]
  }),
  module: "utility",
  async execute(interaction) {
    const userId = optionValue(interaction, "user") ?? interaction.member.user.id;
    const target = resolvedOf(interaction, "users", userId) ?? interaction.member.user;
    const url = avatarUrl(target);
    const embed = veylEmbed({
      title: `${target.username.toUpperCase()} // AVATAR`,
      description: `[Open full size](${url})`
    });
    embed.image = { url };
    return { embeds: [embed] };
  }
};

const roleinfoCommand = {
  definition: command("roleinfo", "Show information about a role.", {
    options: [role("role", "The role to inspect.", true)]
  }),
  module: "utility",
  async execute(interaction) {
    const roleId = optionValue(interaction, "role");
    const target = resolvedOf(interaction, "roles", roleId);
    if (!target) return { content: "That role could not be found.", flags: 64 };

    const bits = BigInt(target.permissions || 0);
    let granted = 0;
    for (let bit = 0n; bit < 62n; bit++) if ((bits >> bit) & 1n) granted++;
    const isAdmin = (bits & (1n << 3n)) !== 0n;
    const hex = target.color ? `#${target.color.toString(16).padStart(6, "0")}` : "#000000";

    return {
      embeds: [veylEmbed({
        title: target.name.toUpperCase(),
        colour: target.color || undefined,
        fields: [
          { name: "ROLE ID", value: target.id, inline: true },
          { name: "COLOUR", value: hex, inline: true },
          { name: "POSITION", value: String(target.position), inline: true },
          { name: "MENTIONABLE", value: target.mentionable ? "Yes" : "No", inline: true },
          { name: "DISPLAYED SEPARATELY", value: target.hoist ? "Yes" : "No", inline: true },
          { name: "MANAGED BY INTEGRATION", value: target.managed ? "Yes" : "No", inline: true },
          { name: "ADMINISTRATOR", value: isAdmin ? "Yes" : "No", inline: true },
          { name: "PERMISSIONS GRANTED", value: String(granted), inline: true },
          { name: "CREATED", value: stamp(snowflakeDate(target.id)), inline: false }
        ]
      })]
    };
  }
};

const channelinfoCommand = {
  definition: command("channelinfo", "Show information about a channel.", {
    options: [channel("channel", "The channel to inspect. Defaults to this channel.")]
  }),
  module: "utility",
  async execute(interaction, env) {
    const channelId = optionValue(interaction, "channel") ?? interaction.channel_id;
    const target = resolvedOf(interaction, "channels", channelId) ?? await discord(env, "GET", `/channels/${channelId}`);
    const parent = target.parent_id ? await discord(env, "GET", `/channels/${target.parent_id}`).catch(() => null) : null;

    const fields = [
      { name: "CHANNEL ID", value: target.id, inline: true },
      { name: "TYPE", value: TYPE_LABELS[target.type] ?? "Other", inline: true },
      { name: "CATEGORY", value: parent?.name ?? "None", inline: true },
      { name: "CREATED", value: stamp(snowflakeDate(target.id)), inline: false }
    ];
    if (typeof target.nsfw === "boolean") fields.push({ name: "NSFW", value: target.nsfw ? "Yes" : "No", inline: true });
    if ("topic" in target) fields.push({ name: "TOPIC", value: truncate(target.topic || "None"), inline: false });

    return { embeds: [veylEmbed({ title: `#${target.name ?? "unknown"}`.toUpperCase(), fields })] };
  }
};

export const utilityCommands = [
  pingCommand,
  botinfoCommand,
  serverinfoCommand,
  userinfoCommand,
  avatarCommand,
  roleinfoCommand,
  channelinfoCommand
];
