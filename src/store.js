import { createHash } from 'node:crypto';

// Small async storage interface. Step 3 can replace this with MongoDB.
export function createMemoryStore() {
  const conversations = new Map();
  const optOuts = new Set();
  return {
    async getConversation(id) {
      return conversations.get(id) || null;
    },
    async saveConversation(c) {
      conversations.set(c.id, c);
    },
    async listConversations() {
      return [...conversations.values()];
    },
    async isOptedOut(key) {
      return optOuts.has(key);
    },
    async addOptOut(key) {
      optOuts.add(key);
    },
    async clear() {
      conversations.clear();
      optOuts.clear();
    },
  };
}

export const store = createMemoryStore();

// Phone numbers are stored only as a hash, never as raw text.
export const phoneKey = phone =>
  createHash('sha256').update('opt:' + String(phone ?? '').replace(/\D/g, '')).digest('hex');
