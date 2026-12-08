export async function createKVStorage(kvNamespace, envKV) {
  // If envKV is provided (injected by wrangler), use it directly
  if (envKV) {
    return {
      async get(key, defaultValue = null) {
        const value = await envKV.get(key, { type: "json" });
        if (value === undefined) return defaultValue;
        return value;
      },
      async set(key, value) {
        await envKV.put(key, JSON.stringify(value), { type: "json" });
      },
      async delete(key) {
        await envKV.delete(key);
      },
    };
  }

  // Fallback for development without KV binding
  const store = {};
  return {
    async get(key, defaultValue = null) {
      return store[key] || defaultValue;
    },
    async set(key, value) {
      store[key] = value;
    },
    async delete(key) {
      delete store[key];
    },
  };
}