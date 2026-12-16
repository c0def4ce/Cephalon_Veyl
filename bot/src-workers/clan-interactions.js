import { CLAN_PERMS, createClanStore, isValidIgn, normalizePlatform, platformLabel } from "./clan.js";
import { actorIdOf, applyDefaultRankAfterVerify, hasClanAuthority } from "./clan-helpers.js";
import { veylEmbed } from "./commands/embeds.js";

const NO_STORE = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" };
const CUSTOM_ID = /^cv\.(link|app)\.(verify|reject|approve)(?:\.(modal))?\.(\d{17,20})\.(\d{17,20})\.(\d{1,12})$/;

function response(data) {
  return new Response(JSON.stringify(data), { headers: NO_STORE });
}

function ephemeral(content) {
  return response({ type: 4, data: { content, flags: 64 } });
}

export function parseClanCustomId(customId) {
  const match = CUSTOM_ID.exec(String(customId || ""));
  if (!match) return null;
  const kind = match[1] === "app" ? "application" : "link";
  const id = Number(match[6]);
  return {
    kind,
    action: match[2],
    stage: match[3] ? "modal" : "button",
    guildId: match[4],
    targetUserId: match[5],
    challengeId: kind === "link" ? id : undefined,
    applicationId: kind === "application" ? id : undefined
  };
}

export function clanButtonCustomId(action, guildId, targetUserId, challengeId) {
  return `cv.link.${action}.${guildId}.${targetUserId}.${challengeId}`;
}

export function clanApplicationButtonCustomId(action, guildId, targetUserId, applicationId) {
  return `cv.app.${action}.${guildId}.${targetUserId}.${applicationId}`;
}

function modalCustomId(parsed) {
  if (parsed.kind === "application") {
    return `cv.app.${parsed.action}.modal.${parsed.guildId}.${parsed.targetUserId}.${parsed.applicationId}`;
  }
  return `cv.link.${parsed.action}.modal.${parsed.guildId}.${parsed.targetUserId}.${parsed.challengeId}`;
}

function modalFor(parsed) {
  if (parsed.kind === "application") {
    const approving = parsed.action === "approve";
    return {
      type: 9,
      data: {
        custom_id: modalCustomId(parsed),
        title: approving ? "Approve clan application" : "Reject clan application",
        submit_label: approving ? "Approve application" : "Reject application",
        components: [{
          type: 1,
          components: [{
            type: 4,
            custom_id: "reason",
            label: "Review note (optional)",
            style: 2,
            max_length: 300,
            required: false,
            placeholder: approving ? "Why this applicant was approved" : "Why this application was rejected"
          }]
        }]
      }
    };
  }
  if (parsed.action === "verify") {
    return {
      type: 9,
      data: {
        custom_id: modalCustomId(parsed),
        title: "Confirm Warframe link",
        submit_label: "Confirm witness",
        components: [
          {
            type: 1,
            components: [{
              type: 4,
              custom_id: "ign",
              label: "Witnessed Warframe IGN",
              style: 1,
              min_length: 2,
              max_length: 32,
              required: true,
              placeholder: "Exact name seen in clan chat"
            }]
          },
          {
            type: 1,
            components: [{
              type: 4,
              custom_id: "platform",
              label: "Platform",
              style: 1,
              min_length: 2,
              max_length: 10,
              required: true,
              placeholder: "pc, psn, xbox, switch or mobile"
            }]
          }
        ]
      }
    };
  }
  return {
    type: 6,
    data: {
      custom_id: modalCustomId(parsed),
      title: "Reject Warframe link",
      submit_label: "Reject link",
      components: [{
        type: 1,
        components: [{
          type: 4,
          custom_id: "reason",
          label: "Reason (optional)",
          style: 2,
          max_length: 200,
          required: false,
          placeholder: "Why this link challenge is being rejected"
        }]
      }]
    }
  };
}

function modalValue(interaction, customId) {
  for (const row of interaction.data?.components ?? []) {
    for (const component of row.components ?? []) {
      if (component.custom_id === customId) return String(component.value ?? "");
    }
  }
  return "";
}

async function authorizeModalAction(interaction, env, parsed, stage) {
  const actorId = actorIdOf(interaction);
  if (!env.CLAN_DB) return { error: ephemeral("Clan database (CLAN_DB) is not configured.") };
  if (!actorId) return { error: ephemeral("Your Discord identity could not be confirmed.") };
  if (actorId === parsed.targetUserId) {
    return { error: ephemeral("You cannot approve or reject your own Warframe link challenge. Another authorised officer must witness it.") };
  }
  if (interaction.guild_id !== parsed.guildId) {
    return { error: ephemeral("That link challenge belongs to a different server.") };
  }

  const store = createClanStore(env.CLAN_DB);
  const allowed = await hasClanAuthority(interaction, store, parsed.guildId, actorId, "clan.verify");
  if (!allowed) {
    return { error: ephemeral("You do not have permission to review Warframe links. Requires Manage Server/Manage Roles or clan.verify permission.") };
  }

  const challenge = await store.getChallengeById(parsed.guildId, parsed.challengeId);
  if (!challenge || challenge.discordUserId !== parsed.targetUserId) {
    return { error: ephemeral("That link challenge was not found.") };
  }
  if (challenge.status !== "pending") {
    return { error: ephemeral("That link challenge is no longer pending.") };
  }
  if (new Date(challenge.expiresAt).getTime() <= Date.now()) {
    return { error: ephemeral("That link challenge has expired. Ask the member to run /link start again.") };
  }
  return { actorId, store, challenge, stage };
}

async function authorizeApplicationAction(interaction, env, parsed) {
  const actorId = actorIdOf(interaction);
  if (!env.CLAN_DB) return { error: ephemeral("Clan database (CLAN_DB) is not configured.") };
  if (!actorId) return { error: ephemeral("Your Discord identity could not be confirmed.") };
  if (actorId === parsed.targetUserId) {
    return { error: ephemeral("You cannot review your own clan application. Another authorised officer must review it.") };
  }
  if (interaction.guild_id !== parsed.guildId) {
    return { error: ephemeral("That clan application belongs to a different server.") };
  }

  const store = createClanStore(env.CLAN_DB);
  const allowed = await hasClanAuthority(interaction, store, parsed.guildId, actorId, CLAN_PERMS.MANAGE_MEMBERS);
  if (!allowed) {
    return { error: ephemeral("You do not have permission to review clan applications. Requires Manage Server/Manage Roles or clan.manage_members permission.") };
  }

  const application = await store.getApplication(parsed.guildId, parsed.applicationId);
  if (!application || application.discordUserId !== parsed.targetUserId) {
    return { error: ephemeral("That clan application was not found.") };
  }
  if (application.status !== "open") {
    return { error: ephemeral("That clan application is no longer open.") };
  }
  return { actorId, store, application };
}

export async function handleClanComponent(interaction, env) {
  const parsed = parseClanCustomId(interaction.data?.custom_id);
  if (!parsed || parsed.stage !== "button") return ephemeral("That interaction is no longer available.");
  if (parsed.kind === "application") {
    const setup = await authorizeApplicationAction(interaction, env, parsed);
    if (setup.error) return setup.error;
    return response(modalFor(parsed));
  }
  const setup = await authorizeModalAction(interaction, env, parsed, "button");
  if (setup.error) return setup.error;
  return response(modalFor(parsed));
}

export async function handleClanModal(interaction, env) {
  const parsed = parseClanCustomId(interaction.data?.custom_id);
  if (!parsed || parsed.stage !== "modal") return ephemeral("That form is no longer available.");
  if (parsed.kind === "application") {
    const setup = await authorizeApplicationAction(interaction, env, parsed);
    if (setup.error) return setup.error;
    const reason = modalValue(interaction, "reason");
    const result = await setup.store.reviewApplication(parsed.guildId, setup.actorId, {
      applicationId: parsed.applicationId,
      action: parsed.action,
      reason
    });
    if (!result.ok) return ephemeral(result.message);
    const approved = result.application.status === "approved";
    return response({
      type: 4,
      data: {
        flags: 64,
        embeds: [veylEmbed({
          title: approved ? "CLAN APPLICATION // APPROVED" : "CLAN APPLICATION // REJECTED",
          description: `Application #${result.application.id} for <@${result.application.discordUserId}> was ${approved ? "approved" : "rejected"} by <@${setup.actorId}>.`,
          fields: [
            { name: "STATUS", value: result.application.status, inline: true },
            { name: "REVIEWER", value: `<@${setup.actorId}>`, inline: true },
            { name: "REVIEW NOTE", value: result.application.reviewNote || "none", inline: false },
            { name: "VERIFICATION", value: "Approval is not Warframe account verification. Verification still requires an in-game challenge witnessed by an officer.", inline: false }
          ]
        })]
      }
    });
  }
  const setup = await authorizeModalAction(interaction, env, parsed, "modal");
  if (setup.error) return setup.error;
  const { actorId, store } = setup;

  if (parsed.action === "reject") {
    const reason = modalValue(interaction, "reason");
    const result = await store.rejectLinkChallenge(parsed.guildId, actorId, parsed.challengeId, reason || "rejected_by_officer");
    if (!result.ok) return ephemeral(result.message);
    return ephemeral(`Warframe link challenge rejected for <@${result.discordUserId}>.`);
  }

  const observedIgn = modalValue(interaction, "ign");
  const observedPlatform = modalValue(interaction, "platform").toLowerCase();
  if (!isValidIgn(observedIgn) || !normalizePlatform(observedPlatform)) {
    return ephemeral("Provide the exact witnessed Warframe IGN and a valid platform.");
  }
  const result = await store.verifyLinkChallenge(parsed.guildId, actorId, {
    targetDiscordUserId: parsed.targetUserId,
    observedIgn,
    observedPlatform
  });
  if (!result.ok) return ephemeral(result.message);

  let roleNote;
  try {
    roleNote = await applyDefaultRankAfterVerify(
      env,
      interaction,
      store,
      parsed.guildId,
      actorId,
      parsed.targetUserId,
      "Cephalon Veyl: verified link challenge (officer witness)"
    );
  } catch (error) {
    roleNote = `Verification saved, but default rank/role sync failed: ${String(error?.message || error).slice(0, 200)}`;
  }

  return response({
    type: 4,
    data: {
      flags: 64,
      embeds: [veylEmbed({
        title: "WARFRAME LINK // VERIFIED",
        description: "The in-game challenge was confirmed by an authorised officer.",
        fields: [
          { name: "DISCORD MEMBER", value: `<@${result.linked.discordUserId}>`, inline: true },
          { name: "WARFRAME IGN", value: `**${result.linked.warframeIgn}**`, inline: true },
          { name: "PLATFORM", value: platformLabel(result.linked.platform), inline: true },
          { name: "WITNESSED BY", value: `<@${actorId}>`, inline: true },
          { name: "RANK / ROLE", value: roleNote, inline: false },
          { name: "METHOD", value: "In-game clan chat challenge (officer-witnessed modal)", inline: false }
        ]
      })]
    }
  });
}
