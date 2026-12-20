module.exports = {
  getSupabaseServer: async () => null,
  getCurrentAuthUser: async () => globalThis.__TEST_AUTH_USER ?? null,
};
