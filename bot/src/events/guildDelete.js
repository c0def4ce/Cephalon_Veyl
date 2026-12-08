export default {
  name: "guildDelete",

  async execute(context, guild) {
    context.repositories.guilds.markGuildLeft(guild.id);
    context.logger.info("Left guild", { guildId: guild.id });
  }
};
