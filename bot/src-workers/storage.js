export async function getKV(namespace) {
  // Will be injected by wrangler
  return {
    async get(key, defaultValue = null) {
      // Placeholder - wrangler injects the actual KV namespace
      return defaultValue;
    },
    async set(key, value) {
      // Placeholder - wrangler injects the actual KV namespace
    },
    async delete(key) {
      // Placeholder - wrangler injects the actual KV namespace
    }
  };
}