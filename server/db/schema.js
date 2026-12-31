// PostgreSQL schema for AccsPoint, loaded by server/db/init.js.
'use strict';
const fs = require('fs');
const path = require('path');

// Prefer the project-root path so bundlers can trace the one file statically.
let sql = null;
try { sql = fs.readFileSync(path.join(process.cwd(), 'server', 'db', 'schema.pg.sql'), 'utf8'); } catch (_) {}
if (sql === null) {
  // Fallback for a different working directory (source layout next to this file).
  try { sql = fs.readFileSync(/* turbopackIgnore: true */ path.join(__dirname, 'schema.pg.sql'), 'utf8'); } catch (_) {}
}
if (sql === null) throw new Error('Schema file server/db/schema.pg.sql was not found.');
module.exports = sql;
