// MongoDB implementation of the storage interface in store.js.
import { MongoClient } from 'mongodb';

export async function createMongoStore({ uri, prefix = '' } = {}) {
  const source = uri || process.env.MONGODB_URI;
  if (!source) throw new Error('MONGODB_URI is missing');
  const client = new MongoClient(source, { serverSelectionTimeoutMS: 15000 });
  await client.connect();
  let dbName = client.options.dbName;
  if (!dbName) {
    try {
      const u = new URL(source.replace(/^mongodb(\+srv)?:\/\//, 'http://'));
      dbName = decodeURIComponent(u.pathname.slice(1).split('/')[0]) || 'test';
    } catch { dbName = 'test'; }
  }
  const db = client.db(dbName);
  const conversations = db.collection(`${prefix}conversations`);
  const optOuts = db.collection(`${prefix}opt_outs`);
  const ndrEvents = db.collection(`${prefix}ndr_events`);
  const shipments = db.collection(`${prefix}shipments`);

  await Promise.all([
    conversations.createIndex({ awb: 1 }),
    conversations.createIndex({ status: 1, reminderDueAt: 1 }),
    ndrEvents.createIndex({ awb: 1 }),
  ]);

  return {
    kind: 'mongo',
    dbName,
    async getConversation(id) {
      return conversations.findOne({ _id: id });
    },
    async saveConversation(c) {
      const doc = { ...c, _id: c.id };
      await conversations.replaceOne({ _id: c.id }, doc, { upsert: true });
    },
    async listConversations() {
      return conversations.find({}).sort({ startedAt: 1 }).toArray();
    },
    async listConversationsByAwb(awb) {
      return conversations.find({ awb }).sort({ startedAt: 1 }).toArray();
    },
    async isOptedOut(key) {
      return Boolean(await optOuts.findOne({ _id: key }));
    },
    async addOptOut(key) {
      await optOuts.updateOne({ _id: key }, { $setOnInsert: { key, at: new Date().toISOString() } }, { upsert: true });
    },
    async claimNdr(eventId, info) {
      const before = await ndrEvents.findOneAndUpdate(
        { _id: eventId },
        { $setOnInsert: { eventId, ...info, receivedAt: new Date().toISOString() } },
        { upsert: true, returnDocument: 'before' },
      );
      if (before) return { created: false, event: before };
      return { created: true, event: { eventId, ...info } };
    },
    async attachNdrConversation(eventId, conversationId) {
      await ndrEvents.updateOne({ _id: eventId }, { $set: { conversationId } });
    },
    async getNdrEvent(eventId) {
      return ndrEvents.findOne({ _id: eventId });
    },
    async appendShipmentEvent(awb, event) {
      await shipments.updateOne(
        { _id: awb },
        { $push: { events: { at: new Date().toISOString(), ...event } } },
        { upsert: true },
      );
    },
    async getShipmentEvents(awb) {
      const s = await shipments.findOne({ _id: awb });
      return s?.events || [];
    },
    async claimReminder(id, now = Date.now()) {
      return conversations.findOneAndUpdate(
        {
          _id: id, status: 'open', reminderSent: { $ne: true }, reminderClaimed: { $ne: true },
          reminderDueAt: { $type: 'number', $lte: now + 25 },
        },
        { $set: { reminderClaimed: true } },
        { returnDocument: 'after' },
      );
    },
    async listDueReminders(now = Date.now()) {
      const docs = await conversations.find(
        {
          status: 'open', reminderSent: { $ne: true }, reminderClaimed: { $ne: true },
          reminderDueAt: { $type: 'number', $lte: now },
        },
        { projection: { _id: 1 } },
      ).toArray();
      return docs.map(d => d._id);
    },
    async clear() {
      await Promise.all([
        conversations.deleteMany({}),
        optOuts.deleteMany({}),
        ndrEvents.deleteMany({}),
        shipments.deleteMany({}),
      ]);
    },
    async close() {
      await client.close();
    },
  };
}
