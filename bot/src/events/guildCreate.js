export default {
  name: "guildCreate",

  async execute(context, guild) {
    context.repositories.guilds.upsertGuild({ id: guild.id, name: guild.name });
    context.logger.info("Joined guild", { guildId: guild.id });
  }
};
