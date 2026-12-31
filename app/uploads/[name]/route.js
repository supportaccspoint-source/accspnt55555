import initDb from '../../../server/db/init.js';
import uploadLib from '../../../server/lib/upload.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request, ctx) {
  const { name } = await ctx.params;
  const clean = String(name || '');
  const { db, ensureDbReady } = initDb;
  await ensureDbReady();
  const img = await uploadLib.loadImage(db, clean);
  if (!img) return new Response('Not found', { status: 404, headers: { 'Content-Type': 'text/plain' } });
  const ext = clean.split('.').pop().toLowerCase();
  const mime = img.mime || (ext === 'png' ? 'image/png' : ext === 'gif' ? 'image/gif' : ext === 'webp' ? 'image/webp' : 'image/jpeg');
  return new Response(img.data, {
    status: 200,
    headers: {
      'Content-Type': String(mime).replace('image/jpg', 'image/jpeg'),
      'Cache-Control': 'public, max-age=604800, immutable'
    }
  });
}
