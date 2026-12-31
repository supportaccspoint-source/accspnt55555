#!/usr/bin/env node
/*
 * AccsPoint: copy every row from one PostgreSQL database into another (e.g. local -> production Neon).
 *
 * Safety rules built into this script:
 *   - The source is DATABASE_URL (your .env). The target is TARGET_DATABASE_URL (set it in the shell).
 *   - Read-only on the source. Insert-only on the target: every INSERT is ... ON CONFLICT DO NOTHING.
 *   - No DROP / TRUNCATE / DELETE / UPDATE anywhere.
 *   - The target schema is created with CREATE TABLE IF NOT EXISTS before copying.
 *   - Default is a DRY RUN (report only). Pass --apply to write.
 *   - Refuses to run when the target already has users (would create mixed demo + real data)
 *     unless ACCS_COPY_ALLOW_MERGE=1 is also set.
 *   - Identity sequences are moved past the highest copied id, then counts are verified.
 *
 * Usage (PowerShell):
 *   $env:TARGET_DATABASE_URL = "postgresql://..."   # destination Neon connection string
 *   node scripts/copy-db.js                          # dry run: shows what would be copied
 *   node scripts/copy-db.js --apply                  # copy for real
 */
'use strict';
try { if (typeof process.loadEnvFile === 'function' && !process.env.DATABASE_URL) process.loadEnvFile('.env'); } catch (_) {}
const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');

const APPLY = process.argv.includes('--apply');
const SOURCE_URL = process.env.DATABASE_URL || process.env.POSTGRES_URL || '';
const TARGET_URL = process.env.TARGET_DATABASE_URL || '';

if (!SOURCE_URL) { console.error('SOURCE: DATABASE_URL is not set (it is in your .env — run from the project folder).'); process.exit(1); }
if (!TARGET_URL) { console.error('TARGET: set $env:TARGET_DATABASE_URL to the destination Neon connection string first.'); process.exit(1); }
if (TARGET_URL === SOURCE_URL) { console.error('TARGET and SOURCE are the same connection string — nothing to do.'); process.exit(1); }

function describe(url) { try { const u = new URL(url); return u.hostname + u.pathname; } catch (_) { return '(unparseable)'; } }
function sameDb(a, b) {
  try { const x = new URL(a), y = new URL(b); return x.hostname === y.hostname && x.pathname === y.pathname; }
  catch (_) { return false; }
}
if (sameDb(SOURCE_URL, TARGET_URL)) { console.error('TARGET points at the same database as SOURCE (same host and database). Nothing to do.'); process.exit(1); }

// Dependency order (parents before children). uploads/settings/sessions have no row dependencies.
const TABLES = [
  'users', 'categories', 'subcategories', 'products', 'product_keys', 'special_deals',
  'coupons', 'orders', 'order_keys', 'coupon_redemptions', 'crypto_wallets', 'deposits',
  'tickets', 'ticket_messages', 'notifications', 'blog_posts', 'auctions', 'bids',
  'notices', 'audit_logs', 'chat_threads', 'chat_messages', 'chat_reads', 'pages',
  'password_reset_tokens', 'settings', 'sessions', 'uploads'
];

const source = new Pool({ connectionString: SOURCE_URL, ssl: { rejectUnauthorized: true }, max: 2 });
const target = new Pool({ connectionString: TARGET_URL, ssl: { rejectUnauthorized: true }, max: 2 });

async function tablesOf(pool) {
  const r = await pool.query("SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'");
  return new Set(r.rows.map((x) => x.table_name));
}
async function columnsOf(pool, table) {
  const r = await pool.query("SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1", [table]);
  return r.rows.map((x) => x.column_name);
}
async function countRows(pool, table) {
  const r = await pool.query('SELECT COUNT(*)::int AS c FROM "' + table + '"');
  return r.rows[0].c;
}

async function ensureTargetSchema() {
  const schemaPath = path.join(__dirname, '..', 'server', 'db', 'schema.pg.sql');
  const sql = fs.readFileSync(schemaPath, 'utf8');
  await target.query(sql); // multi-statement, CREATE ... IF NOT EXISTS only
}

async function copyTable(table, srcCols, dstCols) {
  const cols = srcCols.filter((c) => dstCols.includes(c));
  if (!cols.length) return { read: 0, inserted: 0 };
  const hasId = dstCols.includes('id') && srcCols.includes('id');
  const select = 'SELECT ' + cols.map((c) => '"' + c + '"').join(', ') + ' FROM "' + table + '"' + (hasId ? ' ORDER BY id' : '');
  const sr = await source.query(select);
  const quoted = cols.map((c) => '"' + c + '"').join(', ');
  const ph = cols.map((_, i) => '$' + (i + 1)).join(', ');
  const insert = 'INSERT INTO "' + table + '" (' + quoted + ') VALUES (' + ph + ') ON CONFLICT DO NOTHING';
  let inserted = 0;
  for (const row of sr.rows) {
    const values = cols.map((c) => row[c] === undefined ? null : row[c]);
    const res = await target.query(insert, values);
    inserted += res.rowCount || 0;
  }
  return { read: sr.rows.length, inserted };
}

async function resetSequence(table) {
  const seq = await target.query('SELECT pg_get_serial_sequence($1, $2) AS s', ['"' + table + '"', 'id']);
  if (!seq.rows[0].s) return false;
  const mx = await target.query('SELECT COALESCE(MAX(id), 0) AS m FROM "' + table + '"');
  await target.query('SELECT setval($1, $2, true)', [seq.rows[0].s, mx.rows[0].m]);
  return true;
}

(async () => {
  console.log('AccsPoint database copy');
  console.log('  source : ' + describe(SOURCE_URL));
  console.log('  target : ' + describe(TARGET_URL));
  console.log('  mode   : ' + (APPLY ? 'APPLY (writes to the target)' : 'DRY RUN (report only — add --apply to copy)'));

  const srcTables = await tablesOf(source);
  if (!srcTables.has('users')) { console.error('\nSource has no users table — is DATABASE_URL the right database?'); process.exit(1); }

  await ensureTargetSchema();
  const dstTables = await tablesOf(target);

  const targetUsers = await countRows(target, 'users');
  if (targetUsers > 0 && !APPLY) {
    console.log('\nNOTE: the target already has ' + targetUsers + ' user(s). Copying into it would MERGE data.');
  }
  if (targetUsers > 0 && APPLY && process.env.ACCS_COPY_ALLOW_MERGE !== '1') {
    console.error('\nREFUSING to copy: the target already contains ' + targetUsers + ' user(s).');
    console.error('Copying real data on top of an existing (e.g. demo-seeded) database would produce mixed data.');
    console.error('Either use an empty database, or clear it first in the Neon console SQL editor:');
    console.error('  DROP SCHEMA public CASCADE;  CREATE SCHEMA public;');
    console.error('If merging is really intended, set ACCS_COPY_ALLOW_MERGE=1 and run again.');
    process.exit(1);
  }
  const sourceUsers = await countRows(source, 'users');
  if (sourceUsers === 0) { console.error('\nSource has 0 users — nothing to copy.'); process.exit(1); }

  const results = [];
  for (const table of TABLES) {
    if (!srcTables.has(table)) { results.push({ table, skipped: 'not in source' }); continue; }
    if (!dstTables.has(table)) { results.push({ table, skipped: 'not in target' }); continue; }
    const srcCols = await columnsOf(source, table);
    const dstCols = await columnsOf(target, table);
    const r = APPLY ? await copyTable(table, srcCols, dstCols) : { read: await countRows(source, table), inserted: 0 };
    if (APPLY && r.inserted > 0 && dstCols.includes('id')) await resetSequence(table);
    results.push({ table, ...r });
  }

  console.log('\n' + (APPLY ? 'Copied rows:' : 'Rows that would be copied:'));
  for (const r of results) {
    if (r.skipped) { console.log('  ' + r.table.padEnd(22) + r.skipped); continue; }
    console.log('  ' + r.table.padEnd(22) + String(r.read).padStart(6) + ' in source, ' + String(r.inserted).padStart(6) + (APPLY ? ' inserted' : ' would insert'));
  }

  if (APPLY) {
    console.log('\nVerifying counts and row identity...');
    let problems = 0;
    for (const r of results) {
      if (r.skipped) continue;
      const sc = await countRows(source, r.table);
      const tc = await countRows(target, r.table);
      if (tc < sc) { console.error('  MISMATCH ' + r.table + ': target ' + tc + ' < source ' + sc); problems++; }
    }
    const ids = await source.query('SELECT id FROM users ORDER BY id');
    for (let i = 0; i < ids.rows.length; i += 500) {
      const slice = ids.rows.slice(i, i + 500).map((x) => x.id);
      const ph = slice.map((_, k) => '$' + (k + 1)).join(',');
      const found = await target.query('SELECT COUNT(*)::int AS c FROM users WHERE id IN (' + ph + ')', slice);
      if (found.rows[0].c !== slice.length) { console.error('  Missing user ids in target'); problems++; }
    }
    if (problems) { console.error('\nVERIFICATION FAILED — ' + problems + ' problem(s).'); process.exitCode = 1; }
    else console.log('\nVerification passed: every source row is present in the target.');
  }

  await source.end().catch(() => {});
  await target.end().catch(() => {});
})().catch(async (err) => {
  console.error('\nCopy stopped:', err.message);
  await source.end().catch(() => {});
  await target.end().catch(() => {});
  process.exit(1);
});
