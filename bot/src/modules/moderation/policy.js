export const REASON_MAX_LENGTH = 400;
export const TIMEOUT_MAX_MS = 28 * 24 * 60 * 60 * 1000;
export const PURGE_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;

const UNIT_MS = { s: 1000, m: 60 * 1000, h: 60 * 60 * 1000, d: 24 * 60 * 60 * 1000 };

export function parseDuration(input) {
  const match = /^(\d{1,4})\s*([smhd])$/i.exec(String(input).trim());
  if (!match) return null;
  const ms = Number(match[1]) * UNIT_MS[match[2].toLowerCase()];
  return ms > 0 ? ms : null;
}

function verdict(ok, message = null) {
  return ok ? { ok: true } : { ok: false, message };
}

export function evaluateModeration({
  moderatorId,
  moderatorTop,
  moderatorHasPermission,
  botId,
  botTop,
  botHasPermission,
  ownerId,
  targetId,
  targetTop
}) {
  if (!moderatorHasPermission) {
    return verdict(false, "You do not have the permission needed for this action.");
  }
  if (botHasPermission === false) {
    return verdict(false, "CEPHALON VEYL lacks the Discord permission needed for this action.");
  }
  if (targetId === moderatorId) {
    return verdict(false, "You cannot moderate yourself.");
  }
  if (targetId === botId) {
    return verdict(false, "CEPHALON VEYL cannot moderate itself.");
  }
  if (targetId === ownerId) {
    return verdict(false, "The server owner cannot be moderated.");
  }
  if (targetTop !== null && targetTop !== undefined) {
    if (moderatorId !== ownerId && moderatorTop <= targetTop) {
      return verdict(false, "Your highest role must be above the target's highest role.");
    }
    if (botTop <= targetTop) {
      return verdict(false, "CEPHALON VEYL's highest role must be above the target's highest role.");
    }
  }
  return verdict(true);
}
