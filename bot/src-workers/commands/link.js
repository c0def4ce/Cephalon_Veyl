import { veylEmbed, errorEmbed, WARNING_COLOUR } from "./embeds.js";
import { command, sub, str } from "../options.js";
import { subcommandOf, argsOf } from "../parse.js";
import { createClanStore, platformLabel, isValidIgn, normalizePlatform } from "../clan.js";
import { fetchPublicProfileSnapshot, normalizeWarframeAccountId } from "../warframe-profile.js";
import { stamp } from "./utility.js";

const PLATFORM_CHOICES = [
  { name: "PC", value: "pc" },
  { name: "PlayStation", value: "psn" },
  { name: "Xbox", value: "xbox" },
  { name: "Nintendo Switch", value: "switch" },
  { name: "Mobile", value: "mobile" }
];

function ensureGuild(interaction) {
  if (!interaction.guild_id) return "This command can only be used in a server.";
  return null;
}

const linkCommand = {
  definition: command("link", "Link your Discord account to your Warframe identity.", {
    options: [
      sub("start", "Start Warframe account verification (in-game challenge).", [
        str("ign", "Your Warframe in-game name (exact).", { required: true, minLength: 2, maxLength: 32 }),
        { type: 3, name: "platform", description: "Your Warframe platform.", required: true, choices: PLATFORM_CHOICES },
        str("account_id", "Optional public Warframe account/player ID (for profile lookup/sync).", { required: false, minLength: 3, maxLength: 128 })
      ]),
      sub("status", "Show your current Warframe link/verification status."),
      sub("code", "Generate a loadout-name verification code (main method).", [
        { type: 3, name: "platform", description: "Your Warframe platform.", required: true, choices: PLATFORM_CHOICES }
      ]),
      sub("cancel", "Cancel your pending link challenge."),
      sub("unlink", "Remove your verified Warframe link (requires re-verification to restore).", [
        str("reason", "Optional reason for unlinking.", { maxLength: 200 })
      ])
    ]
  }),
  module: "clan",
  ephemeral: () => true,
  async execute(interaction, env) {
    const guildErr = ensureGuild(interaction);
    if (guildErr) return { embeds: [errorEmbed(guildErr)] };
    if (!env.CLAN_DB) {
      return { embeds: [errorEmbed("Clan database (CLAN_DB) is not configured. A server admin must provision the D1 database.")] };
    }

    const store = createClanStore(env.CLAN_DB);
    const guildId = interaction.guild_id;
    const userId = interaction.member?.user?.id ?? interaction.user?.id;
    const subName = subcommandOf(interaction);
    const args = argsOf(interaction);

    if (subName === "status") {
      const status = await store.getLinkStatus(guildId, userId);
      const fields = [];
      if (status.linked) {
        fields.push({ name: "LINKED ACCOUNT", value: `**${status.linked.warframe_ign}** (${platformLabel(status.linked.platform)})`, inline: false });
        fields.push({ name: "VERIFIED", value: status.linked.verified_at ? stamp(status.linked.verified_at) : "Yes", inline: true });
      } else {
        fields.push({ name: "LINKED ACCOUNT", value: "None", inline: false });
      }
      if (status.pending) {
        fields.push({ name: "PENDING CHALLENGE", value: `IGN: **${status.pending.warframeIgn}** (${platformLabel(status.pending.platform)})\nExpires: ${stamp(status.pending.expiresAt, "R")}`, inline: false });
        fields.push({ name: "NEXT STEP", value: "Post the challenge code shown when you ran `/link start` in your in-game clan chat, then ask an authorised officer to run `/clan verify`.", inline: false });
      }
      return {
        embeds: [veylEmbed({
          title: "WARFRAME LINK // STATUS",
          description: "Cephalon Veyl only records links that were confirmed by an authorised officer who witnessed your in-game challenge.",
          fields
        })]
      };
    }

    if (subName === "cancel") {
      const result = await store.cancelLinkChallenge(guildId, userId);
      if (!result.ok) return { embeds: [errorEmbed(result.message)] };
      return {
        embeds: [veylEmbed({
          title: "LINK CHALLENGE CANCELLED",
          description: "Your pending Warframe link challenge was cancelled. Run `/link start` when you are ready to try again."
        })]
      };
    }

    if (subName === "unlink") {
      const reason = String(args.reason ?? "").trim() || "unlinked_by_member";
      const result = await store.unlinkWarframeAccount(guildId, userId, userId, reason);
      if (!result.ok) return { embeds: [errorEmbed(result.message)] };
      return {
        embeds: [veylEmbed({
          title: "WARFRAME LINK // UNLINKED",
          description: "Your Discord account is no longer linked to a Warframe account in this server. Clan access returns to pending until you verify again.",
          fields: [
            { name: "PREVIOUS ACCOUNT", value: `**${result.account.warframeIgn}** (${platformLabel(result.account.platform)})`, inline: true },
            { name: "REASON", value: result.account.unlinkReason || "none", inline: false },
            { name: "RESTORE ACCESS", value: "Run `/link code` (main method) or `/link start` (officer-witnessed fallback).", inline: false }
          ]
        })]
      };
    }

    if (subName === "code") {
      const platform = args.platform ? String(args.platform) : null;
      const result = await store.createLoadoutVerification(guildId, userId, { platform });
      if (!result.ok) return { embeds: [errorEmbed(result.message)] };
      const verifyUrl = "https://cephalon-veyl.c0def4ce.workers.dev/link-verify.html";
      return {
        embeds: [veylEmbed({
          title: "WARFRAME LINK // LOADOUT CODE (MAIN METHOD)",
          description: [
            "This verifies ownership without a password. **Do not share your Warframe password or full account JSON.**",
            "",
            `**Code:** \`${result.code}\``,
            `**Expires:** <t:${Math.floor(new Date(result.expiresAt).getTime() / 1000)}:R>`,
            "",
            "1. Put this code into any Warframe **loadout name** (in-game), then save.",
            "2. Sign in at https://www.warframe.com (same browser).",
            "3. While logged in, open https://www.warframe.com/api/user-data and copy the JSON. (If it 404s, use a clean/incognito login session or the console fetch shown below.)",
            `4. Open ${verifyUrl} and paste the JSON. The page extracts only account ID + display name + loadout names in your browser and submits only that minimal proof.`,
            "",
            "If `user-data` 404s while logged in, use `/link start` (officer-witnessed in-game fallback) instead."
          ].join("\n"),
          fields: [
            { name: "PLATFORM", value: platformLabel(result.platform), inline: true },
            { name: "VERIFY PAGE", value: verifyUrl, inline: false },
            { name: "WHAT IS SENT", value: "Only account ID, display name, platform, and matching loadout name. Never password, never full JSON.", inline: false }
          ]
        })]
      };
    }

    // start
    let ign = String(args.ign ?? "").trim();
    const platform = String(args.platform ?? "").trim().toLowerCase();
    const accountIdRaw = String(args.account_id ?? "").trim();
    const accountId = accountIdRaw ? normalizeWarframeAccountId(accountIdRaw) : null;
    if (accountIdRaw && !accountId) {
      return { embeds: [errorEmbed("That Warframe account/player ID is not valid. Use the public ID only (no password/email).")] };
    }
    if (!isValidIgn(ign)) {
      return { embeds: [errorEmbed("That Warframe IGN does not look valid. Use 2-32 characters (letters, numbers, spaces, . _ -).")] };
    }
    if (!normalizePlatform(platform)) {
      return { embeds: [errorEmbed("Please choose a valid platform.")] };
    }

    let profileNote = null;
    if (accountId) {
      try {
        const fetched = await fetchPublicProfileSnapshot({ platform, accountId });
        if (fetched?.snapshot?.displayName && !ign) ign = fetched.snapshot.displayName;
        profileNote = `Public profile found: **${fetched?.snapshot?.displayName || "unknown"}**${fetched?.snapshot?.masteryRank != null ? ` (MR ${fetched.snapshot.masteryRank})` : ""}.`;
      } catch (e) {
        profileNote = `Public profile lookup failed (${String(e?.message || e).slice(0, 120)}). The challenge can still proceed with the IGN you provided.`;
      }
    }

    const result = await store.createLinkChallenge(guildId, userId, { warframeIgn: ign, platform, warframeAccountId: accountId });
    if (!result.ok) {
      if (result.error === "pending_exists" && result.pending) {
        return {
          embeds: [veylEmbed({
            title: "LINK CHALLENGE ALREADY PENDING",
            colour: WARNING_COLOUR,
            description: "You already have a pending verification challenge. Post the code you were shown in in-game clan chat, then ask an authorised officer to run `/clan verify`.",
            fields: [
              { name: "WARFRAME IGN", value: `**${result.pending.warframeIgn}**`, inline: true },
              { name: "PLATFORM", value: platformLabel(result.pending.platform), inline: true },
              { name: "EXPIRES", value: stamp(result.pending.expiresAt, "R"), inline: true },
              { name: "CANCEL", value: "Use `/link cancel` if you need to start over.", inline: false }
            ]
          })]
        };
      }
      return { embeds: [errorEmbed(result.message)] };
    }

    return {
      embeds: [veylEmbed({
        title: "WARFRAME LINK // CHALLENGE",
        description: [
          "To verify ownership, post the challenge code below in **Warframe clan chat** (in-game).",
          "An authorised clan officer must witness it in-game, then confirm it in Discord with `/clan verify`.",
          "",
          "**Do not share Warframe passwords or account credentials. Cephalon Veyl never asks for them.**"
        ].join("\n"),
        fields: [
          { name: "CHALLENGE CODE (post in clan chat)", value: `\`${result.code}\``, inline: false },
          { name: "WARFRAME IGN", value: `**${result.challenge.warframeIgn}**`, inline: true },
          { name: "PLATFORM", value: platformLabel(result.challenge.platform), inline: true },
          { name: "EXPIRES", value: stamp(result.expiresAt, "R"), inline: true },
          ...(profileNote ? [{ name: "PUBLIC PROFILE", value: profileNote, inline: false }] : []),
          ...(accountId ? [{ name: "ACCOUNT ID (PUBLIC)", value: `\`${accountId}\``, inline: false }] : []),
          { name: "OFFICER CONFIRMATION", value: "Officer: after witnessing the code in clan chat, run `/clan verify member:@user ign:<exact IGN> platform:<platform>`.", inline: false }
        ]
      })]
    };
  }
};

export const linkCommands = [linkCommand];
