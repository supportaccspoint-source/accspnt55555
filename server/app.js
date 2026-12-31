// Next.js API dispatcher: adapts a Web Request to the API router and returns a Web Response.
'use strict';
const { Router, ServerResponse, runRouter, parseCookies } = require('./compat');
const { db, ensureDbReady } = require('./db/init');
const { makeAuth } = require('./lib/auth');
const { makeSettings } = require('./lib/settings');
const { makeAuthRouter } = require('./routes/auth');
const { makePublicRouter } = require('./routes/public');
const { makeUserRouter } = require('./routes/user');
const { makeAdminRouter } = require('./routes/admin');
const { makeChatRouter } = require('./routes/chat');

let appPromise = null;

async function buildApp() {
  await ensureDbReady();
  const settings = makeSettings(db);
  const auth = makeAuth(db);
  await auth.cleanup();
  const root = new Router();
  root.use('/api/auth', makeAuthRouter({ db, auth, settings }));
  root.use('/api/public', makePublicRouter({ db, settings }));
  root.use('/api/chat', makeChatRouter({ db }));
  root.use('/api/user', auth.requireAuth, makeUserRouter({ db, settings }));
  root.use('/api/admin', auth.requireAdmin, makeAdminRouter({ db, settings, auth }));
  return { root, auth, settings };
}

function getApp() {
  if (!appPromise) {
    appPromise = buildApp().catch((err) => { appPromise = null; throw err; });
  }
  return appPromise;
}

function jsonResponse(status, obj, extraHeaders) {
  const headers = new Headers({ 'Content-Type': 'application/json; charset=utf-8' });
  if (extraHeaders) for (const [k, v] of Object.entries(extraHeaders)) headers.set(k, v);
  return new Response(JSON.stringify(obj), { status, headers });
}

function errorResponse(err, req) {
  let status = err.status || 500;
  let message = err.message || 'Internal server error.';
  if (err.code === '23505' || err.code === '23503' || err.code === '23514' || err.code === '23502') {
    status = 409; message = 'That action conflicts with existing data.';
  }
  if (status >= 500) {
    console.error('[error]', req.method, req.originalUrl, err);
    if (process.env.NODE_ENV === 'production') message = 'Internal server error.';
  }
  return jsonResponse(status, { error: message, ...(err.extra || {}) });
}

const JSON_MAX = 2 * 1024 * 1024;
const FORM_MAX = 200 * 1024;
const MULTIPART_MAX = 5 * 1024 * 1024;

async function readBody(request, method) {
  const contentType = String(request.headers.get('content-type') || '').toLowerCase();
  const out = { body: {}, files: {}, error: null };
  if (method === 'GET' || method === 'HEAD') return out;
  const max = contentType.includes('multipart/form-data') ? MULTIPART_MAX : contentType.includes('application/json') ? JSON_MAX : FORM_MAX;
  if ((Number(request.headers.get('content-length')) || 0) > max) {
    out.error = jsonResponse(413, { error: 'Request body is too large.' });
    return out;
  }
  if (contentType.includes('application/json')) {
    const text = await request.text();
    if (Buffer.byteLength(text) > JSON_MAX) { out.error = jsonResponse(413, { error: 'Request body is too large.' }); return out; }
    if (text && text.trim()) {
      try { out.body = JSON.parse(text); } catch (_) { out.error = jsonResponse(400, { error: 'Invalid JSON body.' }); return out; }
    }
    if (out.body === null || typeof out.body !== 'object') out.body = {};
  } else if (contentType.includes('application/x-www-form-urlencoded')) {
    const text = await request.text();
    if (Buffer.byteLength(text) > FORM_MAX) { out.error = jsonResponse(413, { error: 'Request body is too large.' }); return out; }
    const body = {};
    for (const [k, v] of new URLSearchParams(text)) body[k] = v;
    out.body = body;
  } else if (contentType.includes('multipart/form-data')) {
    try {
      const fd = await request.formData();
      for (const [k, v] of fd.entries()) {
        if (typeof v === 'string') out.body[k] = v;
        else {
          const buffer = Buffer.from(await v.arrayBuffer());
          out.files[k] = { fieldname: k, originalname: v.name || '', mimetype: v.type || '', size: buffer.length, buffer };
        }
      }
    } catch (_) {
      out.error = jsonResponse(400, { error: 'Invalid form upload.' });
    }
  }
  return out;
}

async function handleApi(request) {
  const url = new URL(request.url);
  const pathname = url.pathname;
  const method = request.method.toUpperCase();
  try {
    const app = await getApp();

    // CSRF hardening for state-changing API calls (custom header + same-origin check).
    if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) {
      if (request.headers.get('x-requested-with') !== 'XMLHttpRequest') {
        return jsonResponse(403, { error: 'Missing X-Requested-With header.' });
      }
      const origin = request.headers.get('origin');
      const host = request.headers.get('host');
      if (origin) {
        try {
          if (new URL(origin).host !== host) return jsonResponse(403, { error: 'Cross-origin request blocked.' });
        } catch (_) { return jsonResponse(403, { error: 'Invalid Origin header.' }); }
      }
    }

    const parsed = await readBody(request, method);
    if (parsed.error) return parsed.error;

    const headers = {};
    request.headers.forEach((v, k) => { headers[k.toLowerCase()] = v; });
    const query = {};
    for (const [k, v] of url.searchParams) {
      if (Object.prototype.hasOwnProperty.call(query, k)) {
        query[k] = Array.isArray(query[k]) ? query[k].concat(v) : [query[k], v];
      } else query[k] = v;
    }
    const { cookies, signedCookies } = parseCookies(headers.cookie || '', process.env.SESSION_SECRET || '');
    // Match the original TRUST_PROXY switch: only read forwarding headers when a proxy is declared.
    const forwarded = process.env.TRUST_PROXY === '1'
      ? ((typeof headers['x-forwarded-for'] === 'string' && headers['x-forwarded-for'].split(',')[0].trim()) || headers['x-real-ip'] || '')
      : '';
    const ip = forwarded || '127.0.0.1';

    const req = {
      method,
      url: url.pathname + url.search,
      originalUrl: url.pathname + url.search,
      path: pathname,
      headers,
      query,
      params: {},
      body: parsed.body,
      __files: parsed.files,
      cookies,
      signedCookies,
      ip,
      socket: { remoteAddress: ip },
      get(name) { return headers[String(name).toLowerCase()]; }
    };
    const res = new ServerResponse();
    res.secret = process.env.SESSION_SECRET || '';

    // Load the signed-in session (attaches req.user / req.sessionUser).
    await new Promise((resolve, reject) => {
      app.auth.loadSession(req, res, (err) => (err ? reject(err) : resolve()));
    });

    if (pathname === '/api/health') {
      res.json({ ok: true, time: new Date().toISOString() });
      return res.toResponse(method);
    }

    const prefixOk = ['/api/auth', '/api/public', '/api/chat', '/api/user', '/api/admin']
      .some((p) => pathname === p || pathname.startsWith(p + '/'));
    if (!prefixOk) return jsonResponse(404, { error: 'API endpoint not found.' });

    let routedError = null;
    const routed = new Promise((resolve) => {
      runRouter(app.root, req, res, pathname, method, (err) => {
        routedError = err || null;
        resolve();
      });
    });
    await Promise.race([routed, res.whenSent()]);

    if (routedError) return errorResponse(routedError, req);
    if (!res.sent) return jsonResponse(404, { error: 'API endpoint not found.' });
    return res.toResponse(method);
  } catch (err) {
    return errorResponse(err, { method, originalUrl: url.pathname + url.search });
  }
}

module.exports = { handleApi };
