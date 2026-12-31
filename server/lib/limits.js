// In-memory fixed-window rate limiter used by auth, deposits and support routes.
'use strict';
const { clientIp } = require('./util');

function makeLimiter({ windowMs, limit, message }) {
  const buckets = new Map();
  return function limiter(req, res, next) {
    const now = Date.now();
    const key = clientIp(req) || 'anon';
    let entry = buckets.get(key);
    if (!entry || now >= entry.resetAt) {
      entry = { count: 0, resetAt: now + windowMs };
      buckets.set(key, entry);
    }
    entry.count += 1;
    if (buckets.size > 5000) {
      for (const [k, e] of buckets) if (now >= e.resetAt) buckets.delete(k);
    }
    const remaining = Math.max(0, limit - entry.count);
    res.setHeader('RateLimit-Limit', String(limit));
    res.setHeader('RateLimit-Remaining', String(remaining));
    res.setHeader('RateLimit-Reset', String(Math.ceil((entry.resetAt - now) / 1000)));
    if (entry.count > limit) {
      const retryAfter = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfter));
      return res.status(429).json({ error: message || 'Too many requests. Please slow down and try again later.', retryAfter });
    }
    next();
  };
}

const MINUTE = 60 * 1000;
const SIGN_IN = { windowMs: 5 * MINUTE, limit: 30, message: 'Too many sign-in attempts. Please wait 5 minutes and try again.' };

const limiters = {
  login: makeLimiter(SIGN_IN),
  register: makeLimiter({ windowMs: 5 * MINUTE, limit: 20, message: 'Too many registration attempts. Please wait 5 minutes and try again.' }),
  captcha: makeLimiter({ windowMs: 10 * MINUTE, limit: 80, message: 'Too many captcha requests. Please slow down.' }),
  coupon: makeLimiter({ windowMs: MINUTE, limit: 30, message: 'Too many coupon attempts. Please wait a minute.' }),
  deposit: makeLimiter({ windowMs: 60 * MINUTE, limit: 15, message: 'Too many deposit submissions. Please contact support.' }),
  contact: makeLimiter({ windowMs: 60 * MINUTE, limit: 10, message: 'Too many messages sent. Please try again later.' }),
  google: makeLimiter(SIGN_IN),
  forgot: makeLimiter({ windowMs: MINUTE, limit: 5, message: 'Too many password recovery attempts. Please wait a minute and try again.' })
};

module.exports = { makeLimiter, limiters };
