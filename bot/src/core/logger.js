const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };

function serialiseValue(_key, value) {
  if (value instanceof Error) {
    return { name: value.name, message: value.message, stack: value.stack };
  }
  return value;
}

export function createLogger({
  level = "info",
  secrets = [],
  output = process.stdout,
  errorOutput = process.stderr,
  now = () => new Date()
} = {}) {
  if (!(level in LEVELS)) {
    throw new Error(`Unknown log level: ${level}`);
  }

  const threshold = LEVELS[level];
  const knownSecrets = secrets.filter(Boolean);
  const redact = text => knownSecrets.reduce((out, secret) => out.split(secret).join("[REDACTED]"), text);

  function write(severity, message, fields = {}) {
    if (LEVELS[severity] < threshold) return;
    const line = redact(JSON.stringify({ time: now().toISOString(), level: severity, msg: message, ...fields }, serialiseValue));
    const target = LEVELS[severity] >= LEVELS.warn ? errorOutput : output;
    target.write(`${line}\n`);
  }

  return {
    debug: (message, fields) => write("debug", message, fields),
    info: (message, fields) => write("info", message, fields),
    warn: (message, fields) => write("warn", message, fields),
    error: (message, fields) => write("error", message, fields)
  };
}
