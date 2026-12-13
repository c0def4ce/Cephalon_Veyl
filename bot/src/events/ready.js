import { ActivityType } from "discord.js";

export default {
  name: "clientReady",
  once: true,

  async execute(context, client) {
    client.user.setPresence({
      status: "online",
      activities: [{ name: "the Cephalon relay", type: ActivityType.Watching }]
    });

    for (const guild of client.guilds.cache.values()) {
      context.repositories.guilds.upsertGuild({ id: guild.id, name: guild.name });
    }
    context.logger.info("CEPHALON VEYL relay online", {
      bot: client.user.tag,
      guilds: client.guilds.cache.size,
      commands: client.commands.size
    });

    context.services.market.items().catch(error => {
      context.logger.warn("Market item list not loaded at startup", { error });
    });
    context.services.market.rivenWeapons().catch(error => {
      context.logger.warn("Riven weapon list not loaded at startup", { error });
    });
    context.services.market.rivenAttributes().catch(error => {
      context.logger.warn("Riven attribute list not loaded at startup", { error });
    });
  }
};
