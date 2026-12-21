import { createHash } from 'node:crypto';

// Storage interface shared by the memory store (tests, eval) and the MongoDB store (server).
export function createMemoryStore() {
  const conversations = new Map();
  const optOuts = new Set();
  const ndrEvents = new Map();
  const shipments = new Map();

  return {
    kind: 'memory',
    async getConversation(id) {
      return conversations.get(id) || null;
    },
    async saveConversation(c) {
      conversations.set(c.id, c);
    },
    async listConversations() {
      return [...conversations.values()];
    },
    async listConversationsByAwb(awb) {
      return [...conversations.values()].filter(c => c.awb === awb);
    },
    async isOptedOut(key) {
      return optOuts.has(key);
    },
    async addOptOut(key) {
      optOuts.add(key);
    },
    // Atomic dedupe claim for an NDR event (poll or webhook).
    async claimNdr(eventId, info) {
      if (ndrEvents.has(eventId)) return { created: false, event: ndrEvents.get(eventId) };
      const event = { eventId, ...info, receivedAt: new Date().toISOString() };
      ndrEvents.set(eventId, event);
      return { created: true, event };
    },
    async attachNdrConversation(eventId, conversationId) {
      const e = ndrEvents.get(eventId);
      if (e) e.conversationId = conversationId;
    },
    async getNdrEvent(eventId) {
      return ndrEvents.get(eventId) || null;
    },
    async appendShipmentEvent(awb, event) {
      let s = shipments.get(awb);
      if (!s) { s = { awb, events: [] }; shipments.set(awb, s); }
      s.events.push({ at: new Date().toISOString(), ...event });
    },
    async getShipmentEvents(awb) {
      return shipments.get(awb)?.events || [];
    },
    // Atomic reminder claim so a timer and the restart sweeper never double-send.
    async claimReminder(id, now = Date.now()) {
      const c = conversations.get(id);
      if (!c || c.status !== 'open' || c.reminderSent || c.reminderClaimed) return null;
      if (!c.reminderDueAt || c.reminderDueAt > now + 25) return null;
      c.reminderClaimed = true;
      return c;
    },
    async listDueReminders(now = Date.now()) {
      return [...conversations.values()]
        .filter(c => c.status === 'open' && !c.reminderSent && !c.reminderClaimed && c.reminderDueAt && c.reminderDueAt <= now)
        .map(c => c.id);
    },
    async clear() {
      conversations.clear();
      optOuts.clear();
      ndrEvents.clear();
      shipments.clear();
    },
    async close() {},
  };
}

let store = createMemoryStore();
export function setStore(next) {
  store = next;
}
export { store };

// Phone numbers are stored only as a hash, never as raw text.
export const phoneKey = phone =>
  createHash('sha256').update('opt:' + String(phone ?? '').replace(/\D/g, '')).digest('hex');
