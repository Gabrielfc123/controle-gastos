const { isIP } = require('node:net');

const minute = 60_000;
const rules = {
  login: { limit:20, windowMs:minute },
  register: { limit:8, windowMs:10 * minute },
  'forgot-password': { limit:8, windowMs:10 * minute },
  'reset-password': { limit:12, windowMs:minute },
};
const buckets = new Map();
const maxBuckets = 4096;

function authRetryAfter(action, req, now = Date.now()) {
  if (req.method !== 'POST' || !Object.hasOwn(rules, action)) return 0;
  const address = process.env.VERCEL === '1' ? req.headers['x-vercel-forwarded-for'] : req.remoteAddress;
  if (typeof address !== 'string' || !isIP(address)) return 0;

  const key = `${action}:${address}`;
  const rule = rules[action];
  let bucket = buckets.get(key);
  if (!bucket || bucket.expires <= now) {
    buckets.delete(key);
    if (buckets.size >= maxBuckets) buckets.delete(buckets.keys().next().value);
    bucket = { attempts:0, expires:now + rule.windowMs };
    buckets.set(key, bucket);
  }
  if (bucket.attempts >= rule.limit) return Math.ceil((bucket.expires - now) / 1000);
  bucket.attempts++;
  return 0;
}

module.exports = { authRetryAfter };
