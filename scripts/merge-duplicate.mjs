// Merge or remove an old duplicate conversation for one AWB in MongoDB.
// Dry-run is the default. Mutating requires --apply.
// Never prints the connection string, secrets, or customer PII.
import '../src/env.js';
import { MongoClient } from 'mongodb';

const usage = `Usage: node scripts/merge-duplicate.mjs [options]

Options:
  --awb <AWB>          Shipment AWB (default: DLV14A7100003)
  --mode <merge|remove>  merge keeps the newest conversation and moves old timeline entries into it;
                         remove deletes the old duplicates and keeps the newest. Default: merge
  --keep <id>          Conversation id to keep (default: newest by last activity)
  --dry-run            Show the plan and change nothing (default)
  --apply              Run the change (otherwise dry-run)
  --help               Show this help

The script reads MONGODB_URI and optional MONGO_PREFIX from the environment or .env.
It never prints MONGODB_URI.`;

function parseArgs(argv) {
  const opts = { awb: 'DLV14A7100003', mode: 'merge', keep: null, apply: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') opts.help = true;
    else if (a === '--apply') opts.apply = true;
    else if (a === '--dry-run') opts.apply = false;
    else if (a === '--awb') opts.awb = String(argv[++i] ?? '').trim();
    else if (a.startsWith('--awb=')) opts.awb = a.slice('--awb='.length).trim();
    else if (a === '--mode') opts.mode = String(argv[++i] ?? '').trim().toLowerCase();
    else if (a.startsWith('--mode=')) opts.mode = a.slice('--mode='.length).trim().toLowerCase();
    else if (a === '--keep') opts.keep = String(argv[++i] ?? '').trim();
    else if (a.startsWith('--keep=')) opts.keep = a.slice('--keep='.length).trim();
    else throw new Error(`unknown option: ${a}`);
  }
  if (!opts.awb) throw new Error('awb is required');
  if (opts.mode !== 'merge' && opts.mode !== 'remove') throw new Error('mode must be merge or remove');
  return opts;
}

const redact = s => String(s ?? '').replace(/mongodb(\+srv)?:\/\/\S+/gi, 'mongodb://<hidden>');

function activityTime(c) {
  let best = 0;
  const consider = v => {
    if (!v) return;
    const t = new Date(v).getTime();
    if (Number.isFinite(t) && t > best) best = t;
  };
  consider(c.startedAt);
  consider(c.endedAt);
  consider(c.takenOverAt);
  consider(c.releasedAt);
  for (const e of c.timeline || []) consider(e.at);
  return best;
}

function timeIso(c) {
  const t = activityTime(c);
  return t ? new Date(t).toISOString() : '—';
}

function summarize(doc) {
  return {
    id: doc._id,
    startedAt: doc.startedAt ? new Date(doc.startedAt).toISOString() : '—',
    lastActivity: timeIso(doc),
    status: doc.status || '—',
    outcome: doc.outcome || '—',
    lastAction: doc.lastAction || '—',
    timeline: Array.isArray(doc.timeline) ? doc.timeline.length : 0,
  };
}

function dbNameFrom(source, client) {
  if (client.options.dbName) return client.options.dbName;
  try {
    const u = new URL(source.replace(/^mongodb(\+srv)?:\/\//, 'http://'));
    return decodeURIComponent(u.pathname.slice(1).split('/')[0]) || 'test';
  } catch {
    return 'test';
  }
}

function mergeTimeline(kept, olds) {
  const seen = new Set();
  const out = [];
  for (const entry of [...(kept.timeline || []), ...olds.flatMap(o => o.timeline || [])]) {
    const key = JSON.stringify([entry.at, entry.from, entry.type, entry.text]);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(entry);
  }
  out.sort((a, b) => String(a.at || '').localeCompare(String(b.at || '')));
  return out;
}

function earliestStart(docs) {
  let best = null;
  for (const d of docs) {
    if (!d.startedAt) continue;
    const t = new Date(d.startedAt).getTime();
    if (Number.isFinite(t) && (best === null || t < best)) best = t;
  }
  return best === null ? null : new Date(best).toISOString();
}

async function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error(e.message);
    console.error(usage);
    process.exit(1);
  }
  if (opts.help) {
    console.log(usage);
    return;
  }

  const source = process.env.MONGODB_URI;
  if (!source) {
    console.error('MONGODB_URI is not set. Nothing was changed.');
    process.exit(1);
  }
  const prefix = process.env.MONGO_PREFIX || '';
  const client = new MongoClient(source, { serverSelectionTimeoutMS: 15000 });
  try {
    await client.connect();
    const db = client.db(dbNameFrom(source, client));
    const conversations = db.collection(`${prefix}conversations`);
    const ndrEvents = db.collection(`${prefix}ndr_events`);

    const docs = await conversations.find({ awb: opts.awb }).toArray();
    console.log(`${opts.apply ? '[apply]' : '[dry-run]'} AWB ${opts.awb}: ${docs.length} conversation(s) found`);
    if (!docs.length) {
      console.log('Nothing to do.');
      return;
    }
    docs.sort((a, b) => activityTime(b) - activityTime(a) || String(b._id).localeCompare(String(a._id)));
    for (const d of docs) {
      const s = summarize(d);
      console.log(`  - id=${s.id} started=${s.startedAt} last=${s.lastActivity} status=${s.status} outcome=${s.outcome} lastAction=${s.lastAction} timeline=${s.timeline}`);
    }
    if (docs.length === 1) {
      console.log('Only one conversation exists. Nothing to do.');
      return;
    }

    let keep;
    if (opts.keep) {
      keep = docs.find(d => String(d._id) === opts.keep);
      if (!keep) throw new Error(`keep id not found for this AWB: ${opts.keep}`);
    } else {
      keep = docs[0];
    }
    const oldDocs = docs.filter(d => String(d._id) !== String(keep._id));
    const oldIds = oldDocs.map(d => d._id);
    console.log(`${opts.apply ? 'Applying' : 'Plan'}: keep=${keep._id}; ${opts.mode === 'merge' ? 'merge and delete' : 'delete'} old=${oldIds.join(', ')}`);

    if (opts.mode === 'merge') {
      const timeline = mergeTimeline(keep, oldDocs);
      const startedAt = earliestStart(docs) || keep.startedAt;
      const mergedFrom = [...new Set([...(keep.mergedFrom || []), ...oldIds])];
      console.log(`  merge timeline: ${keep.timeline?.length || 0} + ${oldDocs.reduce((n, d) => n + (d.timeline?.length || 0), 0)} entries -> ${timeline.length} entries (duplicates skipped)`);
      if (opts.apply) {
        await conversations.updateOne(
          { _id: keep._id },
          {
            $set: {
              timeline,
              ...(startedAt ? { startedAt } : {}),
              mergedFrom,
              mergedAt: new Date().toISOString(),
            },
          },
        );
      }
    }

    const ndrFilter = { conversationId: { $in: oldIds } };
    const ndrCount = await ndrEvents.countDocuments(ndrFilter);
    console.log(`  retarget NDR events from old conversation ids to ${keep._id}: ${ndrCount}`);
    if (opts.apply) {
      if (ndrCount) await ndrEvents.updateMany(ndrFilter, { $set: { conversationId: keep._id } });
      const del = await conversations.deleteMany({ _id: { $in: oldIds }, awb: opts.awb });
      console.log(`  deleted conversations: ${del.deletedCount}`);
    } else {
      console.log('Dry-run only. Re-run with --apply to make these changes.');
    }
  } catch (e) {
    console.error('Error: ' + redact(e?.message || 'unknown'));
    process.exitCode = 1;
  } finally {
    await client.close().catch(() => {});
  }
}

main();
