import app from '../../../server/app.js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function handler(request) {
  return app.handleApi(request);
}

export { handler as GET, handler as POST, handler as PUT, handler as PATCH, handler as DELETE, handler as HEAD, handler as OPTIONS };
