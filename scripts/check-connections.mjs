// Check Gemini and MongoDB connections using values from .env (never printed).
import '../src/env.js';
import { MongoClient } from 'mongodb';
import { costInr } from '../src/llm.js';

const maskErr = e => String(e?.message || e).replace(/key=[^&\s]+/gi, 'key=<hidden>').replace(/mongodb(\+srv)?:\/\/\S+/gi, 'mongodb://<hidden>');

async function checkGemini() {
  const key = process.env.LLM_API_KEY;
  const model = process.env.LLM_MODEL;
  if (!key || !model) return console.log('Gemini: skipped (LLM_API_KEY or LLM_MODEL missing)');
  const base = (process.env.LLM_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/+$/, '');
  const url = `${base}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: 'Reply with JSON {"ok":true} only.' }] }],
        generationConfig: { temperature: 0, responseMimeType: 'application/json' },
      }),
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) {
      const text = await res.text();
      console.log(`Gemini: FAIL status=${res.status} body=${text.slice(0, 200).replace(/key=[^&\s]+/gi, 'key=<hidden>')}`);
      return;
    }
    const json = await res.json();
    const input = Number(json?.usageMetadata?.promptTokenCount) || 0;
    const output = Number(json?.usageMetadata?.candidatesTokenCount) || 0;
    const out = (json?.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('');
    console.log(`Gemini: OK model=${model} reply=${out.trim().slice(0, 60)} tokens_in=${input} tokens_out=${output} cost_inr=${costInr({ input, output }).toFixed(6)}`);
  } catch (e) {
    console.log(`Gemini: FAIL ${maskErr(e)}`);
  }
}

async function checkMongo() {
  const uri = process.env.MONGODB_URI;
  if (!uri) return console.log('MongoDB: skipped (MONGODB_URI missing)');
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 15000 });
  try {
    await client.connect();
    const dbName = client.options.dbName || new URL(uri.replace(/^mongodb(\+srv)?:\/\//, 'http://')).pathname.slice(1).split('?')[0] || 'test';
    await client.db(dbName).command({ ping: 1 });
    const cols = await client.db(dbName).listCollections().toArray();
    console.log(`MongoDB: OK db=${dbName} collections=${cols.map(c => c.name).join(',') || '(none)'}`);
  } catch (e) {
    console.log(`MongoDB: FAIL ${maskErr(e)}`);
  } finally {
    await client.close().catch(() => {});
  }
}

await checkGemini();
await checkMongo();
