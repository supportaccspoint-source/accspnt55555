// End-to-end smoke test for the Next.js build. Usage: node scripts/smoke.js [baseUrl]
'use strict';
const base = process.argv[2] || process.env.SMOKE_BASE || 'http://127.0.0.1:3000';

let pass = 0, fail = 0;
const failures = [];
function check(name, cond, extra) {
  if (cond) { pass++; }
  else { fail++; failures.push(name + (extra !== undefined ? ' :: ' + JSON.stringify(extra) : '')); console.log('FAIL', name, extra !== undefined ? extra : ''); }
}

class Client {
  constructor() { this.cookie = ''; }
  async req(method, path, body, opts = {}) {
    const headers = { ...(opts.headers || {}) };
    if (this.cookie) headers.cookie = this.cookie;
    let payload;
    if (body !== undefined) {
      if (body instanceof FormData) payload = body;
      else { headers['content-type'] = 'application/json'; payload = JSON.stringify(body); }
    }
    if (method !== 'GET' && method !== 'HEAD' && !headers['x-requested-with']) headers['x-requested-with'] = 'XMLHttpRequest';
    const started = Date.now();
    if (process.env.SMOKE_DEBUG) process.stdout.write('-> ' + method + ' ' + path + '\n');
    const res = await fetch(base + path, { method, headers, body: payload, redirect: 'manual', signal: AbortSignal.timeout(20000) });
    if (process.env.SMOKE_DEBUG) process.stdout.write('<- ' + res.status + ' ' + method + ' ' + path + ' (' + (Date.now() - started) + 'ms)\n');
    const sc = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
    for (const c of sc) {
      const pair = c.split(';')[0];
      if (pair.startsWith('ap_sid=')) this.cookie = pair;
    }
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch (_) {}
    return { status: res.status, json, text, headers: res.headers };
  }
  get(p, o) { return this.req('GET', p, undefined, o); }
  post(p, b, o) { return this.req('POST', p, b, o); }
  put(p, b, o) { return this.req('PUT', p, b, o); }
  patch(p, b, o) { return this.req('PATCH', p, b, o); }
  del(p, o) { return this.req('DELETE', p, undefined, o); }
}

(async () => {
  const anon = new Client();

  // ---- Health + public APIs ----
  const health = await anon.get('/api/health');
  check('health 200 ok', health.status === 200 && health.json && health.json.ok === true, health.status);

  const page = await anon.get('/');
  check('home HTML 200', page.status === 200 && page.text.includes('id="app"') && page.text.includes('/js/app.js'));
  check('home has title', page.text.includes('AccsPoint — Digital Accounts'));

  const spa = await anon.get('/some/unknown/path');
  check('SPA fallback 200', spa.status === 200 && spa.text.includes('id="app"'));
  const dealPage = await anon.get('/deals');
  check('deals shell 200', dealPage.status === 200);

  const cfg = await anon.get('/api/public/config');
  check('config 200', cfg.status === 200 && cfg.json && cfg.json.site_name && cfg.json.content && cfg.json.content.hero);
  check('config notices', cfg.json && cfg.json.notices && 'top_bar' in cfg.json.notices);
  check('config no-store', (cfg.headers.get('cache-control') || '').includes('no-store'));

  const cats = await anon.get('/api/public/categories');
  check('categories 200', cats.status === 200 && Array.isArray(cats.json.categories));
  check('categories counts', cats.json.categories.length > 0 && cats.json.categories[0].product_count > 0);

  const products = await anon.get('/api/public/products?limit=48');
  check('products 200', products.status === 200 && products.json.products.length > 0, products.status);
  check('products pagination', products.json.pagination && products.json.pagination.page === 1);
  check('products hide keys', !JSON.stringify(products.json).includes('key_value'));
  const firstProduct = products.json.products[0];
  check('product serialised', firstProduct && firstProduct.slug && typeof firstProduct.final_cents === 'number' && firstProduct.path);

  const search = await anon.get('/api/public/products?search=' + encodeURIComponent(firstProduct.name.slice(0, 3)));
  check('product search', search.status === 200 && search.json.products.length > 0);

  const pdetail = await anon.get('/api/public/products/' + encodeURIComponent(firstProduct.slug));
  check('product detail 200', pdetail.status === 200 && pdetail.json.product && pdetail.json.product.full_desc !== undefined && pdetail.json.product.warranty_info, pdetail.status);
  check('product detail related', Array.isArray(pdetail.json.related));
  const p404 = await anon.get('/api/public/products/does-not-exist-' + Date.now());
  check('product 404', p404.status === 404 && p404.json.error);

  const deals = await anon.get('/api/public/deals');
  check('deals 200', deals.status === 200 && Array.isArray(deals.json.products));
  check('deals no auctions field', !('auctions' in deals.json));

  const auctions = await anon.get('/api/public/auctions');
  check('auctions 200', auctions.status === 200 && Array.isArray(auctions.json.auctions));

  const wallets = await anon.get('/api/public/wallets');
  check('wallets 200', wallets.status === 200 && wallets.json.wallets.length > 0 && wallets.json.global_min_cents >= 100);

  const blog = await anon.get('/api/public/blog');
  check('blog 200', blog.status === 200 && Array.isArray(blog.json.posts));
  if (blog.json.posts.length) {
    const post = await anon.get('/api/public/blog/' + blog.json.posts[0].slug);
    check('blog post 200', post.status === 200 && post.json.post.title);
  }

  const about = await anon.get('/api/public/pages/about');
  check('page about 200', about.status === 200 && about.json.title);
  const missingPage = await anon.get('/api/public/pages/nope-nope');
  check('page 404', missingPage.status === 404);

  // ---- CSRF ----
  const noHdr = await fetch(base + '/api/auth/logout', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  check('csrf missing header 403', noHdr.status === 403);
  const badOrigin = await fetch(base + '/api/auth/logout', { method: 'POST', headers: { 'content-type': 'application/json', 'x-requested-with': 'XMLHttpRequest', origin: 'http://evil.example' }, body: '{}' });
  check('csrf cross origin 403', badOrigin.status === 403);

  // ---- Unknown API ----
  const api404 = await anon.get('/api/nope');
  check('api 404 JSON', api404.status === 404 && api404.json && api404.json.error === 'API endpoint not found.');

  // ---- Protected guards ----
  const guard1 = await anon.get('/api/user/overview');
  check('user guard 401', guard1.status === 401);
  const guard2 = await anon.get('/api/admin/summary');
  check('admin guard 401', guard2.status === 401);
  const dashGuard = await anon.get('/dashboard');
  check('dashboard page redirect', dashGuard.status === 307 && (dashGuard.headers.get('location') || '').startsWith('/login?next='));
  const adminGuard = await anon.get('/admin');
  check('admin page redirect', adminGuard.status === 307 && (adminGuard.headers.get('location') || '').startsWith('/login?next='));

  // ---- Captcha + auth ----
  const admin = new Client();
  const captcha = await admin.get('/api/auth/captcha');
  check('captcha 200', captcha.status === 200 && captcha.json.question, captcha.status);
  const badLogin = await admin.post('/api/auth/login', { identifier: 'admin@accspoint.io', password: 'wrong-password' });
  check('wrong login 401', badLogin.status === 401 && badLogin.json.error);

  const login = await admin.post('/api/auth/login', { identifier: 'admin@accspoint.io', password: process.env.ADMIN_PASSWORD || 'Admin!2026' });
  check('admin login 200', login.status === 200 && login.json.user && login.json.user.role === 'SUPER_ADMIN', login.status + ' ' + login.text.slice(0, 120));
  const me = await admin.get('/api/auth/me');
  check('me 200', me.status === 200 && me.json.user && me.json.user.email === 'admin@accspoint.io');
  check('no password hash leak', !('password_hash' in me.json.user));

  const dashPage = await admin.get('/dashboard');
  check('dashboard page 200 authed', dashPage.status === 200 && dashPage.text.includes('id="app"'));
  const adminPage = await admin.get('/admin');
  check('admin page 200 authed', adminPage.status === 200 && adminPage.text.includes('id="app"'));

  // ---- Admin APIs ----
  const summary = await admin.get('/api/admin/summary');
  check('admin summary 200', summary.status === 200 && typeof summary.json.total_users === 'number', summary.status);
  const overview = await admin.get('/api/admin/overview');
  check('admin overview 200', overview.status === 200 && overview.json.cards);
  const report = await admin.get('/api/admin/reports?preset=30d');
  check('admin report 200', report.status === 200 && report.json.cards && Array.isArray(report.json.daily));
  const csv = await admin.get('/api/admin/reports/export?preset=7d');
  check('report export CSV', csv.status === 200 && (csv.headers.get('content-type') || '').includes('text/csv') && csv.text.includes('Date,Orders'));
  const ap = await admin.get('/api/admin/products?limit=100');
  check('admin products 200', ap.status === 200 && ap.json.products.length > 0);
  check('admin product has full_desc', ap.json.products[0].full_desc !== undefined);
  const acats = await admin.get('/api/admin/categories');
  check('admin categories 200', acats.status === 200 && Array.isArray(acats.json.categories));
  const adeals = await admin.get('/api/admin/deals');
  check('admin deals 200', adeals.status === 200 && Array.isArray(adeals.json.deals) && Array.isArray(adeals.json.available_products));
  const aorders = await admin.get('/api/admin/orders');
  check('admin orders 200', aorders.status === 200 && Array.isArray(aorders.json.orders));
  const adeps = await admin.get('/api/admin/deposits');
  check('admin deposits 200', adeps.status === 200 && Array.isArray(adeps.json.deposits));
  const awal = await admin.get('/api/admin/wallets');
  check('admin wallets 200', awal.status === 200 && awal.json.wallets.length > 0);
  const acoup = await admin.get('/api/admin/coupons');
  check('admin coupons 200', acoup.status === 200 && acoup.json.coupons.length > 0, acoup.status);
  const ausers = await admin.get('/api/admin/users');
  check('admin users 200', ausers.status === 200 && ausers.json.users.length > 0);
  const athreads = await admin.get('/api/admin/support/threads');
  check('admin threads 200', athreads.status === 200 && Array.isArray(athreads.json.items));
  const ablog = await admin.get('/api/admin/blog');
  check('admin blog 200', ablog.status === 200 && Array.isArray(ablog.json.posts));
  const asettings = await admin.get('/api/admin/settings');
  check('admin settings 200', asettings.status === 200 && asettings.json.settings, asettings.status);
  const anotices = await admin.get('/api/admin/notices');
  check('admin notices 200', anotices.status === 200 && anotices.json.notices);
  const aaudit = await admin.get('/api/admin/audit?limit=10');
  check('admin audit 200', aaudit.status === 200 && Array.isArray(aaudit.json.logs), aaudit.status);
  const apages = await admin.get('/api/admin/pages');
  check('admin pages 200', apages.status === 200 && Array.isArray(apages.json.pages), apages.status);

  // ---- Demo buyer: overview, checkout, deposit, chat ----
  const user = new Client();
  const ulogin = await user.post('/api/auth/login', { identifier: 'demo@accspoint.io', password: process.env.DEMO_PASSWORD || 'Demo!2026' });
  check('demo login 200', ulogin.status === 200 && ulogin.json.user && ulogin.json.user.role === 'BUYER', ulogin.status + ' ' + ulogin.text.slice(0, 120));
  const adminAsBuyer = await admin.get('/api/user/overview');
  check('admin can use user api', adminAsBuyer.status === 200);
  const buyerAsAdmin = await user.get('/api/admin/summary');
  check('buyer blocked from admin 403', buyerAsAdmin.status === 403);

  const uov = await user.get('/api/user/overview');
  check('user overview 200', uov.status === 200 && uov.json.stats && uov.json.user.email === 'demo@accspoint.io', uov.status);
  const uorders = await user.get('/api/user/orders');
  check('user orders 200', uorders.status === 200 && Array.isArray(uorders.json.orders));
  const unotif = await user.get('/api/user/notifications');
  check('user notifications 200', unotif.status === 200 && Array.isArray(unotif.json.notifications));
  const udeps = await user.get('/api/user/deposits');
  check('user deposits 200', udeps.status === 200 && Array.isArray(udeps.json.deposits));
  const uact = await user.get('/api/user/activity');
  check('user activity 200', uact.status === 200 && Array.isArray(uact.json.activity));
  const utic = await user.get('/api/user/support/tickets');
  check('user tickets 200', utic.status === 200 && Array.isArray(utic.json.tickets));
  const ubids = await user.get('/api/user/bids');
  check('user bids 200', ubids.status === 200 && Array.isArray(ubids.json.bids));

  // Checkout preview + coupon validation (non-mutating)
  const co = await user.get('/api/user/checkout/' + encodeURIComponent(firstProduct.slug));
  check('checkout preview 200', co.status === 200 && co.json.product && co.json.total_cents > 0, co.status + ' ' + co.text.slice(0, 100));
  const coup = await user.post('/api/user/coupons/validate', { productId: firstProduct.id, qty: 1, code: 'NOPE-' + Date.now() });
  check('coupon invalid handled', coup.status === 200 && coup.json.ok === false);
  const coupValid = await user.post('/api/user/coupons/validate', { productId: firstProduct.id, qty: 1, code: 'WELCOME10' });
  check('coupon valid handled', coupValid.status === 200 && typeof coupValid.json.ok === 'boolean', coupValid.status);

  // Duplicate deposit TXID check (existing pending deposit tx from seed, if any)
  const depList = await user.get('/api/user/deposits?limit=50');
  if (depList.json.deposits.length) {
    const existingDep = depList.json.deposits[0];
    const dup = await user.post('/api/user/deposits', { network: existingDep.network, amount: 10, txHash: existingDep.tx_hash });
    check('duplicate TX rejected 409', dup.status === 409 && dup.json.error === 'This TX ID has already been claimed. Please paste your new deposit transaction ID.', dup.status + ' ' + dup.text.slice(0, 120));
  }
  const badAmount = await user.post('/api/user/deposits', { network: 'USDT_TRC20', amount: 0.01, txHash: '0xabc' + Date.now() });
  check('deposit below min 400', badAmount.status === 400);

  // Live chat (guest + registered)
  const guest = new Client();
  const gboot = await guest.get('/api/chat/bootstrap');
  check('guest chat bootstrap 200', gboot.status === 200 && gboot.json.token && gboot.json.thread && gboot.json.messages && gboot.json.messages.length >= 1, gboot.status + ' ' + gboot.text.slice(0, 120));
  check('guest greeting exact', gboot.json.messages && gboot.json.messages[0].body === 'Hi! 👋 Can we help you? Login for purchase. For any kind of info, let us know.');
  const chatToken = gboot.json.token;
  if (chatToken) {
    const gmsg = await guest.post('/api/chat/messages', { body: 'Smoke test message', chat_token: chatToken });
    check('guest chat send 201', gmsg.status === 201 && gmsg.json.message && gmsg.json.message.body === 'Smoke test message', gmsg.status + ' ' + gmsg.text.slice(0, 120));
    const gstatus = await guest.get('/api/chat/status', { headers: { 'x-chat-token': chatToken } });
    check('guest chat status 200', gstatus.status === 200 && gstatus.json.thread);
  }
  const uboot = await user.get('/api/chat/bootstrap');
  check('user chat bootstrap 200', uboot.status === 200 && uboot.json.thread, uboot.status + ' ' + uboot.text.slice(0, 100));

  // Contact form validation
  const contactBad = await anon.post('/api/public/contact', { email: 'bad', subject: 'hi', message: 'x' });
  check('contact validation 400', contactBad.status === 400);

  // Admin uploads validation
  const fd = new FormData();
  fd.append('file', new Blob([Buffer.from('not an image')], { type: 'image/png' }), 'bad.png');
  const up = await admin.req('POST', '/api/admin/upload?type=image', fd);
  check('upload invalid image 400', up.status === 400, up.status + ' ' + up.text.slice(0, 120));

  // ================= FLOWS: deposit + approval, checkout, admin edits, settings save =================
  function productPayload(p, overrides) {
    const body = {
      name: p.name, categoryId: p.category_id, slug: p.slug,
      price_cents: p.price_cents, discountPercent: p.discount_percent, emoji: p.emoji,
      imageUrl: p.image_url || '', shortDesc: p.short_desc || '', fullDesc: p.full_desc || '',
      descIsCode: p.desc_is_code, format: p.format, warranty: p.warranty, region: p.region, delivery: p.delivery,
      isInstant: p.is_instant, isPinned: p.is_pinned, isFeatured: p.is_featured, isActive: p.is_active,
      warrantyCustomEnabled: p.warranty_custom_enabled, warrantyHeading: p.warranty_heading,
      warrantyMessage: p.warranty_message, warrantyInstructions: p.warranty_instructions,
      warrantyKeySecurity: p.warranty_key_security, warrantyReplacement: p.warranty_replacement
    };
    if (p.subcategory_id) body.subcategoryId = p.subcategory_id;
    return Object.assign(body, overrides || {});
  }

  const flow = {
    auditBefore: 0, notifBefore: 0, balanceBefore: null, demoUserId: null,
    depositId: null, orderId: null,
    productId: null, productOriginal: null,
    dealOriginal: null, createdDealId: null,
    settingsOriginal: null
  };
  let flowErr = null;
  try {
    const auditBase = await admin.get('/api/admin/audit?limit=1');
    flow.auditBefore = auditBase.json && auditBase.json.logs && auditBase.json.logs[0] ? auditBase.json.logs[0].id : 0;
    const notifBase = await user.get('/api/user/notifications');
    flow.notifBefore = notifBase.json && notifBase.json.notifications && notifBase.json.notifications[0] ? notifBase.json.notifications[0].id : 0;
    const ovBefore = await user.get('/api/user/overview');
    flow.demoUserId = ovBefore.json.user ? ovBefore.json.user.id : null;
    flow.balanceBefore = ovBefore.json.user ? ovBefore.json.user.balance_cents : null;
    check('flow baseline has demo user', typeof flow.balanceBefore === 'number' && flow.demoUserId > 0, ovBefore.text.slice(0, 100));

    // ---- 1. Deposit submission + admin approval ----
    const pubWallets = await anon.get('/api/public/wallets');
    const depWallet = pubWallets.json.wallets.find((w) => w.network === 'USDT_TRC20') || pubWallets.json.wallets[0];
    const depCents = Math.max(depWallet.min_amount_cents || 100, 1000); // $10 or the wallet minimum
    const txHash = 'smoke' + Date.now() + 'abcdef';
    const depPost = await user.post('/api/user/deposits', { network: depWallet.network, amount: depCents / 100, txHash });
    check('deposit submit 201 pending', depPost.status === 201 && depPost.json.deposit && depPost.json.deposit.status === 'PENDING' && depPost.json.deposit.amount_cents === depCents, depPost.status + ' ' + depPost.text.slice(0, 120));
    const depId = depPost.json.deposit ? depPost.json.deposit.id : null;
    flow.depositId = depId;
    const ovPending = await user.get('/api/user/overview');
    check('deposit pending not credited', ovPending.json.user && ovPending.json.user.balance_cents === flow.balanceBefore, ovPending.json.user && ovPending.json.user.balance_cents);
    check('deposit pending counted', ovPending.json.stats && ovPending.json.stats.pending_deposits_cents >= depCents);

    const adminPending = await admin.get('/api/admin/deposits?status=PENDING&limit=100');
    const foundPending = adminPending.json.deposits.find((d) => d.id === depId);
    check('admin sees pending deposit', adminPending.status === 200 && !!foundPending, adminPending.status);
    const approve = await admin.post('/api/admin/deposits/' + depId + '/approve', { note: 'Smoke test approval' });
    const expectedBalance = flow.balanceBefore + depCents;
    check('deposit approve 200 approved', approve.status === 200 && approve.json.deposit && approve.json.deposit.status === 'APPROVED' && approve.json.new_balance_cents === expectedBalance, approve.status + ' ' + approve.text.slice(0, 140));
    const ovAfterApprove = await user.get('/api/user/overview');
    check('deposit credited to buyer', ovAfterApprove.json.user && ovAfterApprove.json.user.balance_cents === expectedBalance, ovAfterApprove.json.user && ovAfterApprove.json.user.balance_cents);
    const approveAgain = await admin.post('/api/admin/deposits/' + depId + '/approve', {});
    check('deposit double approve 409', approveAgain.status === 409, approveAgain.status);

    // ---- 2. Checkout purchase ----
    const buyable = products.json.products.filter((p) => p.stock > 0 && p.final_cents <= expectedBalance).sort((a, b) => a.final_cents - b.final_cents)[0];
    check('checkout has affordable product', !!buyable, { balance: expectedBalance });
    if (buyable) {
      const coPrev = await user.get('/api/user/checkout/' + encodeURIComponent(buyable.slug) + '?qty=1');
      check('checkout preview sufficient', coPrev.status === 200 && coPrev.json.sufficient === true && coPrev.json.total_cents === buyable.final_cents, coPrev.status + ' ' + coPrev.text.slice(0, 120));
      const coBad = await user.post('/api/user/checkout', { slug: buyable.slug, qty: 0 });
      check('checkout qty 0 rejected 400', coBad.status === 400, coBad.status);
      const buy = await user.post('/api/user/checkout', { slug: buyable.slug, qty: 1 });
      const order = buy.json && buy.json.order;
      flow.orderId = order ? order.id : null;
      check('checkout 201 completed', buy.status === 201 && order && order.status === 'COMPLETED', buy.status + ' ' + buy.text.slice(0, 140));
      check('checkout order matches preview', !!order && order.total_cents === coPrev.json.total_cents && order.product_slug === buyable.slug && order.qty === 1, order && { total: order.total_cents, slug: order.product_slug });
      check('checkout delivered key', !!order && Array.isArray(order.keys) && order.keys.length === 1 && typeof order.keys[0].key_value === 'string' && order.keys[0].key_value.length > 0, order && order.keys);
      check('checkout balance debited', order && order.balance_after_cents === expectedBalance - coPrev.json.total_cents, order && { after: order.balance_after_cents });
      const ovAfterBuy = await user.get('/api/user/overview');
      check('checkout balance in overview', ovAfterBuy.json.user && ovAfterBuy.json.user.balance_cents === expectedBalance - coPrev.json.total_cents, ovAfterBuy.json.user && ovAfterBuy.json.user.balance_cents);
      if (order) {
        const ordDetail = await user.get('/api/user/orders/' + order.id);
        check('purchased order readable', ordDetail.status === 200 && ordDetail.json.order && ordDetail.json.order.keys.length === 1 && ordDetail.json.order.order_code === order.order_code, ordDetail.status);
      }
    }

    // ---- 3. Admin product edit ----
    const adminProductId = ap.json.products[0].id;
    const pGet = await admin.get('/api/admin/products/' + adminProductId);
    check('admin product detail 200', pGet.status === 200 && pGet.json.product && pGet.json.product.full_desc !== undefined, pGet.status);
    flow.productId = adminProductId;
    flow.productOriginal = pGet.json.product;
    const smokeDesc = 'Smoke test edit ' + Date.now();
    const pPut = await admin.put('/api/admin/products/' + adminProductId, productPayload(flow.productOriginal, { shortDesc: smokeDesc }));
    check('admin product edit 200', pPut.status === 200 && pPut.json.product && pPut.json.product.short_desc === smokeDesc, pPut.status + ' ' + pPut.text.slice(0, 140));
    const pReget = await admin.get('/api/admin/products/' + adminProductId);
    check('admin product edit persisted', pReget.status === 200 && pReget.json.product.short_desc === smokeDesc && pReget.json.product.name === flow.productOriginal.name, pReget.status);
    const pBad = await admin.put('/api/admin/products/' + adminProductId, productPayload(flow.productOriginal, { name: 'x' }));
    check('admin product invalid 400', pBad.status === 400, pBad.status);

    // ---- 4. Admin deal edits ----
    const dealsNow = await admin.get('/api/admin/deals');
    if (dealsNow.json.deals && dealsNow.json.deals.length) {
      const d = dealsNow.json.deals[0];
      flow.dealOriginal = { id: d.id, title: d.title, deal_price_cents: d.deal_price_cents };
      const editTitle = 'Smoke deal edit ' + Date.now();
      const dPut = await admin.put('/api/admin/deals/' + d.id, { title: editTitle, dealPriceCents: d.deal_price_cents });
      check('admin deal edit 200', dPut.status === 200 && dPut.json.deal && dPut.json.deal.title === editTitle, dPut.status + ' ' + dPut.text.slice(0, 140));
      const dRestore = await admin.put('/api/admin/deals/' + d.id, { title: d.title, dealPriceCents: d.deal_price_cents });
      check('admin deal edit restored', dRestore.status === 200 && dRestore.json.deal && dRestore.json.deal.title === (d.title || ''), dRestore.status);
      if (dRestore.status === 200) flow.dealOriginal = null;
    } else {
      check('admin has a deal to edit', false, dealsNow.status);
    }
    const candidate = (dealsNow.json.available_products || []).find((p) => p.is_active && p.stock > 0 && p.price_cents > 0);
    if (candidate) {
      const dealPrice = Math.min(candidate.final_cents || candidate.price_cents, candidate.price_cents);
      const dPost = await admin.post('/api/admin/deals', { productId: candidate.id, title: 'Smoke deal', dealPriceCents: dealPrice, active: true });
      const createdDeal = dPost.json && dPost.json.deal;
      flow.createdDealId = createdDeal ? createdDeal.id : null;
      check('admin deal create 201', dPost.status === 201 && createdDeal && createdDeal.deal_price_cents === dealPrice, dPost.status + ' ' + dPost.text.slice(0, 140));
      if (createdDeal) {
        const newTitle = 'Smoke deal edited';
        const newPrice = Math.max(1, dealPrice - 10);
        const dUpd = await admin.put('/api/admin/deals/' + createdDeal.id, { title: newTitle, dealPriceCents: newPrice });
        check('admin deal update 200', dUpd.status === 200 && dUpd.json.deal && dUpd.json.deal.title === newTitle && dUpd.json.deal.deal_price_cents === newPrice, dUpd.status + ' ' + dUpd.text.slice(0, 140));
        const dDel = await admin.del('/api/admin/deals/' + createdDeal.id);
        check('admin deal delete 200', dDel.status === 200 && dDel.json.ok === true && dDel.json.product_deleted === false, dDel.status + ' ' + dDel.text.slice(0, 140));
        if (dDel.status === 200) flow.createdDealId = null;
      }
    }

    // ---- 5. Settings save ----
    const sGet = await admin.get('/api/admin/settings');
    const origSite = sGet.json.settings.site_name;
    flow.settingsOriginal = origSite;
    const newSite = origSite + ' Smoke';
    const sPut = await admin.put('/api/admin/settings', { site_name: newSite });
    check('settings save 200', sPut.status === 200 && sPut.json.settings && sPut.json.settings.site_name === newSite && Array.isArray(sPut.json.changed) && sPut.json.changed.includes('site_name') && sPut.json.message === 'Settings saved.', sPut.status + ' ' + sPut.text.slice(0, 140));
    const cfgSmoke = await anon.get('/api/public/config');
    check('settings save visible publicly', cfgSmoke.status === 200 && cfgSmoke.json.site_name === newSite, cfgSmoke.json && cfgSmoke.json.site_name);
    const sRestore = await admin.put('/api/admin/settings', { site_name: origSite });
    check('settings restored 200', sRestore.status === 200 && sRestore.json.settings && sRestore.json.settings.site_name === origSite, sRestore.status);
    if (sRestore.status === 200) flow.settingsOriginal = null;
    const sBad = await admin.put('/api/admin/settings', { min_deposit: '0' });
    check('settings invalid value 400', sBad.status === 400, sBad.status);
    const sEmpty = await admin.put('/api/admin/settings', {});
    check('settings empty 400', sEmpty.status === 400, sEmpty.status);
  } catch (e) {
    flowErr = e;
  }

  // ---- Cleanup: restore admin-edited data via API ----
  try {
    if (flow.productOriginal) {
      const r = await admin.put('/api/admin/products/' + flow.productId, productPayload(flow.productOriginal));
      check('cleanup product restored', r.status === 200 && r.json.product && r.json.product.short_desc === (flow.productOriginal.short_desc || ''), r.status);
    }
    if (flow.dealOriginal) {
      const r = await admin.put('/api/admin/deals/' + flow.dealOriginal.id, { title: flow.dealOriginal.title, dealPriceCents: flow.dealOriginal.deal_price_cents });
      check('cleanup deal restored', r.status === 200 && r.json.deal && r.json.deal.title === (flow.dealOriginal.title || ''), r.status);
    }
    if (flow.settingsOriginal !== null && flow.settingsOriginal !== undefined) {
      const r = await admin.put('/api/admin/settings', { site_name: flow.settingsOriginal });
      check('cleanup settings restored', r.status === 200 && r.json.settings && r.json.settings.site_name === flow.settingsOriginal, r.status);
    }
  } catch (e) {
    check('cleanup API restore', false, e.message);
  }

  // ---- Cleanup: remove test rows and restore balance/stock directly in PostgreSQL ----
  let dbCleaned = false;
  try {
    if (!process.env.DATABASE_URL && typeof process.loadEnvFile === 'function') process.loadEnvFile('.env');
    const pgmod = require('../server/db/pg');
    const db = pgmod.db;
    const stamp = new Date().toISOString();
    if (flow.orderId) {
      const oks = await db.prepare('SELECT product_key_id FROM order_keys WHERE order_id = ?').all(flow.orderId);
      for (const k of oks) {
        if (k.product_key_id) await db.prepare("UPDATE product_keys SET status = 'UNSOLD', order_id = NULL, updated_at = ? WHERE id = ?").run(stamp, k.product_key_id);
      }
      await db.prepare('DELETE FROM order_keys WHERE order_id = ?').run(flow.orderId);
      await db.prepare('DELETE FROM orders WHERE id = ?').run(flow.orderId);
    }
    if (flow.depositId) await db.prepare('DELETE FROM deposits WHERE id = ?').run(flow.depositId);
    if (flow.createdDealId) await db.prepare('DELETE FROM special_deals WHERE id = ?').run(flow.createdDealId);
    if (flow.demoUserId) await db.prepare('DELETE FROM notifications WHERE user_id = ? AND id > ?').run(flow.demoUserId, flow.notifBefore);
    await db.prepare('DELETE FROM audit_logs WHERE id > ?').run(flow.auditBefore);
    if (flow.demoUserId && typeof flow.balanceBefore === 'number') {
      await db.prepare('UPDATE users SET balance_cents = ? WHERE id = ?').run(flow.balanceBefore, flow.demoUserId);
    }
    await pgmod.close();
    dbCleaned = true;
  } catch (e) {
    check('cleanup database', false, e.message);
  }
  check('cleanup database ran', dbCleaned);

  // ---- Verify cleanup state over HTTP ----
  try {
    check('flow completed without exception', flowErr === null, flowErr ? String(flowErr && flowErr.message || flowErr) : undefined);
    if (flow.demoUserId) {
      const ovFinal = await user.get('/api/user/overview');
      check('cleanup balance restored', ovFinal.json.user && ovFinal.json.user.balance_cents === flow.balanceBefore, ovFinal.json.user && ovFinal.json.user.balance_cents);
      if (flow.orderId) {
        const oGone = await user.get('/api/user/orders/' + flow.orderId);
        check('cleanup order removed', oGone.status === 404, oGone.status);
      }
      if (flow.depositId) {
        const depGone = await user.get('/api/user/deposits?limit=50');
        check('cleanup deposit removed', depGone.status === 200 && !depGone.json.deposits.some((d) => d.id === flow.depositId));
      }
      if (flow.createdDealId) {
        const dealGone = await admin.get('/api/admin/deals');
        check('cleanup deal removed', dealGone.status === 200 && !dealGone.json.deals.some((d) => d.id === flow.createdDealId));
      }
      if (flow.productId && flow.productOriginal) {
        const pFinal = await admin.get('/api/admin/products/' + flow.productId);
        check('cleanup product edit reverted', pFinal.status === 200 && pFinal.json.product.short_desc === (flow.productOriginal.short_desc || '') && pFinal.json.product.name === flow.productOriginal.name, pFinal.status);
      }
      if (flow.settingsOriginal) {
        const cfgFinal = await anon.get('/api/public/config');
        check('cleanup settings reverted publicly', cfgFinal.status === 200 && cfgFinal.json.site_name === flow.settingsOriginal, cfgFinal.json && cfgFinal.json.site_name);
      }
    }
  } catch (e) {
    check('cleanup verification', false, e.message);
  }

  // Logout
  const logout = await admin.post('/api/auth/logout', {});
  check('logout 200', logout.status === 200 && logout.json.ok === true);
  const meAfter = await admin.get('/api/auth/me');
  check('me after logout null', meAfter.status === 200 && meAfter.json.user === null);

  console.log('\nPASS ' + pass + '  FAIL ' + fail);
  if (fail) { console.log('Failures:\n' + failures.join('\n')); process.exit(1); }
})().catch((err) => { console.error('SMOKE CRASH', err); process.exit(1); });
