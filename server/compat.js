// Minimal request/response router used by the Next.js route handlers.
// Keeps the familiar Router / (req, res, next) shape of the API route modules.
'use strict';
const crypto = require('crypto');

function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

function compile(path, prefix) {
  const keys = [];
  if (path === '*' || path === '/*') return { re: /^\/.*$/, keys };
  let pattern = String(path).split('/').map((seg, idx) => {
    if (idx === 0 && seg === '') return '';
    if (seg === '') return '';
    if (seg === '*') return '.*';
    if (seg[0] === ':') { keys.push(seg.slice(1)); return '([^/]+)'; }
    return escapeRe(seg);
  }).join('/');
  if (pattern.length > 1 && pattern.endsWith('/')) pattern = pattern.slice(0, -1);
  if (prefix) {
    if (pattern === '/') pattern = '';
    return { re: new RegExp('^' + pattern + '(?=/|$)'), keys };
  }
  return { re: new RegExp('^' + pattern + '/?$'), keys };
}

function compilePrefix(path) {
  return compile(path, true);
}

function flatten(arr) {
  const out = [];
  for (const item of arr) {
    if (Array.isArray(item)) out.push(...flatten(item));
    else out.push(item);
  }
  return out;
}

function dec(v) { try { return decodeURIComponent(v); } catch (_) { return v; } }

class Router {
  constructor() { this.stack = []; }
  _add(method, path, handlers) {
    this.stack.push({ method, isUse: false, path, matcher: compile(path), handlers: flatten(handlers) });
    return this;
  }
  get(path, ...h) { return this._add('GET', path, h); }
  post(path, ...h) { return this._add('POST', path, h); }
  put(path, ...h) { return this._add('PUT', path, h); }
  patch(path, ...h) { return this._add('PATCH', path, h); }
  delete(path, ...h) { return this._add('DELETE', path, h); }
  use(a, ...rest) {
    if (typeof a === 'string') {
      this.stack.push({ method: null, isUse: true, path: a, matcher: compilePrefix(a), handlers: flatten(rest) });
    } else {
      this.stack.push({ method: null, isUse: true, path: '/', matcher: compilePrefix('/'), handlers: flatten([a, ...rest]) });
    }
    return this;
  }
}

function executeHandlers(handlers, req, res, path, method, done) {
  let i = 0;
  const next = (err) => {
    if (err) return done(err);
    if (res.sent) return done();
    while (i < handlers.length) {
      const h = handlers[i++];
      if (h instanceof Router) {
        runRouter(h, req, res, path, method, next);
        return;
      }
      if (typeof h !== 'function') continue;
      let called = false;
      const step = (e) => { if (called) return; called = true; next(e); };
      const finish = () => { if (called) return; called = true; done(); };
      try {
        const r = h(req, res, step);
        if (r && typeof r.then === 'function') {
          r.then(() => { if (!called && res.sent) finish(); }).catch(step);
        } else if (res.sent) {
          finish();
        }
      } catch (e) { step(e); return; }
      return;
    }
    done();
  };
  next();
}

function runRouter(router, req, res, path, method, done) {
  let idx = 0;
  const next = (err) => {
    if (err) return done(err);
    if (res.sent) return done();
    while (idx < router.stack.length) {
      const layer = router.stack[idx++];
      // Like Express, a GET route also answers HEAD requests (the body is dropped when sent).
      if (layer.method && layer.method !== method && !(method === 'HEAD' && layer.method === 'GET')) continue;
      if (layer.isUse) {
        const m = layer.matcher.re.exec(path);
        if (!m) continue;
        let subPath = path;
        if (layer.path !== '/' && layer.path !== '*') {
          const consumed = m[0].replace(/\/+$/, '');
          subPath = path.slice(consumed.length) || '/';
          if (subPath[0] !== '/') subPath = '/' + subPath;
        }
        const prevParams = req.params;
        const params = { ...prevParams };
        layer.matcher.keys.forEach((k, i) => { params[k] = dec(m[i + 1]); });
        req.params = params;
        executeHandlers(layer.handlers, req, res, subPath, method, (e) => {
          req.params = prevParams;
          next(e);
        });
        return;
      }
      const m = layer.matcher.re.exec(path);
      if (!m) continue;
      const prevParams = req.params;
      const params = {};
      layer.matcher.keys.forEach((k, i) => { params[k] = dec(m[i + 1]); });
      req.params = params;
      executeHandlers(layer.handlers, req, res, path, method, (e) => {
        req.params = prevParams;
        next(e);
      });
      return;
    }
    done();
  };
  next();
}

// ---------------- cookies ----------------
function serializeCookie(name, val, opts) {
  const o = opts || {};
  const parts = [name + '=' + encodeURIComponent(String(val))];
  if (o.maxAge != null) parts.push('Max-Age=' + Math.floor(o.maxAge / 1000));
  if (o.expires) parts.push('Expires=' + new Date(o.expires).toUTCString());
  parts.push('Path=' + (o.path || '/'));
  if (o.domain) parts.push('Domain=' + o.domain);
  if (o.httpOnly) parts.push('HttpOnly');
  if (o.secure) parts.push('Secure');
  if (o.sameSite) parts.push('SameSite=' + (o.sameSite === true ? 'Strict' : String(o.sameSite).charAt(0).toUpperCase() + String(o.sameSite).slice(1)));
  return parts.join('; ');
}

function sign(value, secret) {
  const mac = crypto.createHmac('sha256', secret).update(String(value)).digest('base64').replace(/=+$/, '');
  return value + '.' + mac;
}

function unsign(signed, secret) {
  if (typeof signed !== 'string') return false;
  const idx = signed.lastIndexOf('.');
  if (idx === -1) return false;
  const value = signed.slice(0, idx);
  const expect = sign(value, secret).split('.')[1];
  const given = signed.slice(idx + 1);
  const a = Buffer.from(given);
  const b = Buffer.from(expect);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;
  return value;
}

function parseCookies(header, secret) {
  const cookies = {};
  const signed = {};
  if (!header) return { cookies, signedCookies: signed };
  for (const part of String(header).split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const k = part.slice(0, eq).trim();
    let v = part.slice(eq + 1).trim();
    if (!k) continue;
    try { v = decodeURIComponent(v); } catch (_) {}
    cookies[k] = v;
    if (v.slice(0, 2) === 's:') {
      const raw = unsign(v.slice(2), secret);
      if (raw !== false) signed[k] = raw;
    }
  }
  return { cookies, signedCookies: signed };
}

// ---------------- response ----------------
class ServerResponse {
  constructor() {
    this.statusCode = 200;
    this.headers = new Map();
    this.cookies = [];
    this.body = '';
    this.sent = false;
    this._sentResolvers = [];
  }
  _markSent() {
    this.sent = true;
    const rs = this._sentResolvers;
    this._sentResolvers = [];
    for (const fn of rs) { try { fn(); } catch (_) {} }
  }
  whenSent() {
    if (this.sent) return Promise.resolve();
    return new Promise((resolve) => this._sentResolvers.push(resolve));
  }
  status(code) { this.statusCode = code; return this; }
  setHeader(name, value) { this.headers.set(String(name).toLowerCase(), value); }
  getHeader(name) { return this.headers.get(String(name).toLowerCase()); }
  set(name, value) {
    if (name && typeof name === 'object') { for (const k of Object.keys(name)) this.setHeader(k, name[k]); }
    else this.setHeader(name, value);
    return this;
  }
  json(obj) {
    if (!this.getHeader('content-type')) this.setHeader('Content-Type', 'application/json; charset=utf-8');
    this.body = JSON.stringify(obj);
    this._markSent();
    return this;
  }
  send(data) {
    if (data === undefined || data === null) data = '';
    if (typeof data === 'object' && !Buffer.isBuffer(data)) return this.json(data);
    if (typeof data === 'string' && !this.getHeader('content-type')) this.setHeader('Content-Type', 'text/html; charset=utf-8');
    this.body = data;
    this._markSent();
    return this;
  }
  cookie(name, val, opts) {
    const o = { ...(opts || {}) };
    let value = String(val);
    if (o.signed && this.secret) value = 's:' + sign(value, this.secret);
    const clean = { ...o };
    delete clean.signed;
    this.cookies.push(serializeCookie(name, value, clean));
    return this;
  }
  clearCookie(name, opts) {
    this.cookies.push(serializeCookie(name, '', { ...(opts || {}), maxAge: undefined, expires: new Date(0) }));
    return this;
  }
  toResponse(method) {
    const headers = new Headers();
    for (const [k, v] of this.headers) {
      if (v === undefined || v === null) continue;
      headers.set(k, Array.isArray(v) ? v.join(', ') : String(v));
    }
    if (this.cookies.length) {
      // Headers.set supports only one Set-Cookie; append all.
      headers.delete('set-cookie');
      for (const c of this.cookies) headers.append('Set-Cookie', c);
    }
    if (method === 'HEAD') return new Response(null, { status: this.statusCode, headers });
    return new Response(this.body, { status: this.statusCode, headers });
  }
}

module.exports = { Router, ServerResponse, runRouter, parseCookies, unsign };
