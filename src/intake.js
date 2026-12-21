// Shared NDR intake for the poller and the webhook: dedupe, timeline event, contact now.
import { createHash } from 'node:crypto';
import { tms } from './tms.js';
import { store } from './store.js';
import { start } from './agent.js';

export const keyFingerprint = key => createHash('sha256').update(String(key ?? '')).digest('hex').slice(0, 12);

export function ndrEventKey(key, ndr) {
  const id = ndr?.ndr_id || [ndr?.awb, ndr?.attempted_at || '', ndr?.reason_code || ''].join('|');
  return `${keyFingerprint(key)}:${id}`;
}

export function tmsKeys() {
  const raw = process.env.TMS_API_KEYS || process.env.TMS_API_KEY || '';
  return [...new Set(raw.split(/[,\s]+/).map(s => s.trim()).filter(Boolean))];
}

export const defaultTmsKey = () => tmsKeys()[0] || null;
export const CONTACT_SLA_MS = 30 * 60 * 1000;

// Create one conversation per NDR event. Poll and webhook can both deliver the same event.
export async function intakeNdr({ key, ndr, source = 'poll', now = Date.now() }) {
  const apiKey = key || defaultTmsKey();
  if (!apiKey) throw new Error('TMS API key is not configured');
  const awb = ndr?.awb;
  if (!awb) throw new Error('NDR event has no awb');

  // Complete a partial webhook payload from the TMS NDR feed (one GET through tms.js).
  let full = ndr;
  if (!full.reason_code || !full.customer || !full.address) {
    const r = await tms(apiKey, `/v1/ndr?awb=${encodeURIComponent(awb)}`);
    full = (r.data || [])[0] || ndr;
  }

  const eventId = ndrEventKey(apiKey, full);
  const { created, event } = await store.claimNdr(eventId, {
    awb,
    ndrId: full.ndr_id || null,
    keyFingerprint: keyFingerprint(apiKey),
    reason: full.reason_code || null,
    attemptedAt: full.attempted_at || null,
    source,
  });
  if (!created) {
    return { created: false, conversationId: event?.conversationId || null, eventId };
  }

  await store.appendShipmentEvent(awb, {
    type: 'ndr_received',
    source,
    ndr_id: full.ndr_id || null,
    reason_code: full.reason_code || null,
    attempted_at: full.attempted_at || null,
  });

  const started = await start(awb, apiKey, { ndr: full, source, eventId });
  await store.attachNdrConversation(eventId, started.conversation_id);
  const conv = await store.getConversation(started.conversation_id);
  await store.appendShipmentEvent(awb, {
    type: 'conversation_started',
    conversation_id: started.conversation_id,
    source,
    contacted: started.messages.length > 0,
    contacted_within_30m: Boolean(conv?.contactedWithin30m),
  });
  return { created: true, conversationId: started.conversation_id, eventId };
}
