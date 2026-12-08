export const DISCORD_API = "https://discord.com/api/v10";

// Basic REST API calls for Discord
export async function fetchGuild(guildId, token) {
  const res = await fetch(`${DISCORD_API}/guilds/${guildId}`, {
    headers: { Authorization: `Bot ${token}` }
  });
  if (!res.ok) throw new Error(`Guild fetch failed: ${res.status}`);
  return res.json();
}

export async function fetchMember(guildId, userId, token) {
  const res = await fetch(`${DISCORD_API}/guilds/${guildId}/members/${userId}`, {
    headers: { Authorization: `Bot ${token}` }
  });
  if (!res.ok) throw new Error(`Member fetch failed: ${res.status}`);
  return res.json();
}

export async function createInteractionResponse(token, interactionId, interactionToken, data) {
  const res = await fetch(`https://discord.com/api/interactions/${interactionId}/${interactionToken}/callback`, {
    method: "POST",
    headers: {
      "Authorization": `Bot ${token}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(data)
  });
  if (!res.ok) throw new Error(`Interaction callback failed: ${res.status}`);
  return res.json();
}

export async function fetchChannelMessages(channelId, token, limit = 10) {
  const res = await fetch(`${DISCORD_API}/channels/${channelId}/messages?limit=${limit}`, {
    headers: { Authorization: `Bot ${token}` }
  });
  if (!res.ok) throw new Error(`Messages fetch failed: ${res.status}`);
  return res.json();
}