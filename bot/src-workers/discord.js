const API = "https://discord.com/api/v10";

export class DiscordError extends Error {
  constructor(status, body) {
    super(`Discord API responded with HTTP ${status}`);
    this.name = "DiscordError";
    this.status = status;
    this.body = body;
  }
}

export async function discord(env, method, path, { body, reason } = {}) {
  const headers = { Authorization: `Bot ${env.DISCORD_TOKEN}` };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (reason) headers["X-Audit-Log-Reason"] = encodeURIComponent(reason.slice(0, 400));

  const response = await fetch(`${API}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(10_000)
  });
  if (!response.ok) throw new DiscordError(response.status, await response.text());
  if (response.status === 204) return undefined;
  return response.json();
}

export async function discordOrNull(env, method, path, options) {
  try {
    return await discord(env, method, path, options);
  } catch (error) {
    if (error instanceof DiscordError && error.status === 404) return null;
    throw error;
  }
}

export function interactionFollowUp(interaction, data) {
  return fetch(`${API}/webhooks/${interaction.application_id}/${interaction.token}/messages/@original`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data)
  });
}
