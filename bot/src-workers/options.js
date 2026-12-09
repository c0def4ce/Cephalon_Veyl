export const CONTEXT = Object.freeze({ GUILD: [0], ALL: [0, 1, 2] });

export const MEMBER_PERMS = Object.freeze({
  KICK: String(1n << 1n),
  BAN: String(1n << 2n),
  ADMIN: String(1n << 3n),
  MANAGE_CHANNELS: String(1n << 4n),
  MANAGE_GUILD: String(1n << 5n),
  MANAGE_ROLES: String(1n << 28n),
  MANAGE_MESSAGES: String(1n << 13n),
  MUTE: String(1n << 22n),
  MODERATE: String(1n << 40n)
});

export const CHANNEL_TYPE = Object.freeze({ GUILD_TEXT: 0 });

export function sub(name, description, options = []) {
  return { type: 1, name, description, options };
}

export function str(name, description, { required = false, maxLength, minLength, autocomplete = false } = {}) {
  return {
    type: 3, name, description, required,
    ...(maxLength ? { max_length: maxLength } : {}),
    ...(minLength ? { min_length: minLength } : {}),
    ...(autocomplete ? { autocomplete: true } : {})
  };
}

export function int(name, description, { required = false, min, max, autocomplete = false } = {}) {
  return {
    type: 4, name, description, required,
    ...(min !== undefined ? { min_value: min } : {}),
    ...(max !== undefined ? { max_value: max } : {}),
    ...(autocomplete ? { autocomplete: true } : {})
  };
}

export function user(name, description, required = false) {
  return { type: 6, name, description, required };
}

export function role(name, description, required = false) {
  return { type: 8, name, description, required };
}

export function channel(name, description, { required = false, types = [0] } = {}) {
  return { type: 7, name, description, required, channel_types: types };
}

export function command(name, description, { options = [], contexts = CONTEXT.GUILD, defaultPermissions = null } = {}) {
  return {
    name,
    description,
    type: 1,
    contexts,
    options,
    ...(defaultPermissions ? { default_member_permissions: defaultPermissions } : {})
  };
}

export const REASON_MAX = 400;
