import { redirect, notFound } from 'next/navigation';
import { cookies } from 'next/headers';
import initDb from '../../server/db/init.js';
import compat from '../../server/compat.js';

export const dynamic = 'force-dynamic';

async function currentUser() {
  try {
    const cookieStore = await cookies();
    const raw = cookieStore.get('ap_sid');
    if (!raw || !raw.value) return null;
    let decoded = raw.value;
    try { decoded = decodeURIComponent(decoded); } catch (_) {}
    const token = decoded.startsWith('s:') ? compat.unsign(decoded.slice(2), process.env.SESSION_SECRET || '') : compat.unsign(decoded, process.env.SESSION_SECRET || '');
    if (!token || typeof token !== 'string' || token.length > 200) return null;
    const { db, ensureDbReady } = initDb;
    await ensureDbReady();
    const row = await db.prepare('SELECT * FROM sessions WHERE token = ?').get(token);
    if (!row) return null;
    if (new Date(row.expires_at).getTime() <= Date.now()) {
      await db.prepare('DELETE FROM sessions WHERE id = ?').run(row.id);
      return null;
    }
    if (!row.user_id) return null;
    const user = await db.prepare('SELECT * FROM users WHERE id = ?').get(row.user_id);
    return user || null;
  } catch (_) {
    return null;
  }
}

export default async function SpaShell({ params, searchParams }) {
  const p = await params;
  const sp = await searchParams;
  const segments = Array.isArray(p.slug) ? p.slug : [];
  const path = '/' + segments.join('/');
  const query = new URLSearchParams();
  if (sp && typeof sp === 'object') {
    for (const [k, v] of Object.entries(sp)) {
      if (Array.isArray(v)) v.forEach((x) => query.append(k, String(x)));
      else if (v !== undefined) query.append(k, String(v));
    }
  }
  const qs = query.toString();
  const fullUrl = path + (qs ? '?' + qs : '');

  if (/\.(?:js|css|map|png|jpe?g|gif|webp|svg|ico|woff2?|ttf|txt|json|xml)$/i.test(path)) notFound();

  const isAdmin = path === '/admin' || path.startsWith('/admin/');
  const isDashboard = path === '/dashboard';
  if (isAdmin || isDashboard) {
    const user = await currentUser();
    if (!user) redirect('/login?next=' + encodeURIComponent(fullUrl));
    if (user.status === 'PENDING') redirect('/pending-approval');
    if (isDashboard) {
      if (user.status === 'BANNED') redirect('/login');
    } else {
      if (user.status !== 'ACTIVE' || user.role !== 'SUPER_ADMIN') redirect('/');
    }
  }
  return null;
}
