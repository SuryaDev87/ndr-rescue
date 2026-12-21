// Local-only fake TMS for manual console verification. Uses synthetic data and binds 127.0.0.1.
// This script never loads .env and never calls the real TMS or any LLM.
import { startFakeTms } from './fake-tms.mjs';

const port = Number(process.env.FAKE_TMS_PORT) || 4100;
const fake = await startFakeTms({ port });

const awb = fake.addNdr({
  awb: 'DLVVERIFY0001',
  reason_code: 'CUSTOMER_NOT_REACHABLE',
  preferred_language: 'en',
  city: 'Mumbai',
  phone: '9000000001',
  name: 'Asha Local Test',
  attempted_at: new Date().toISOString(),
  payment_mode: 'COD',
  cod_amount: 499,
  order_value: 499,
  brand: 'LocalTestBrand',
});

console.log(`fake TMS listening on ${fake.url} (127.0.0.1 only)`);
console.log(`synthetic NDR added: ${awb} (fresh at ${new Date().toISOString()})`);
console.log('Use synthetic data only. Press Ctrl+C to stop.');

const stop = async () => {
  try { await fake.close(); } finally { process.exit(0); }
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
