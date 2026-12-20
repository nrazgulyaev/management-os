const store = new Map();
const cookieJar = { get: (k) => (store.has(k) ? { name: k, value: store.get(k) } : undefined), set: (k, v) => { store.set(k, typeof v === "string" ? v : String(v)); }, delete: (k) => { store.delete(k); }, has: (k) => store.has(k), getAll: () => [...store].map(([name, value]) => ({ name, value })) };
module.exports = {
  headers: async () => new Headers({ "x-forwarded-for": "127.0.0.1", "user-agent": "integration-test" }),
  cookies: async () => cookieJar,
  draftMode: async () => ({ isEnabled: false }),
};
