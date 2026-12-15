// Local Node.js runner for Free Lelo.
// Emulates the Cloudflare Worker (fetch + scheduled), D1 and ASSETS bindings
// on plain Node.js so the app can be tested without workerd (which does not
// run on Android arm64 devices with a 39-bit address space).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { build } from 'esbuild';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.join(ROOT, 'dist');
const LOCAL_DIR = path.join(ROOT, '.local');
const DB_FILE = path.join(LOCAL_DIR, 'free-lelo.sqlite');
const PORT = Number(process.env.PORT || 8790);
const HOST = process.env.HOST || '0.0.0.0';

fs.mkdirSync(LOCAL_DIR, { recursive: true });

function parseEnvFile(file) {
  const out = {};
  if (!fs.existsSync(file)) return out;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq < 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

function parseWranglerVars(file) {
  const out = {};
  if (!fs.existsSync(file)) return out;
  const text = fs.readFileSync(file, 'utf8');
  let inVars = false;
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed.startsWith('[')) {
      inVars = trimmed === '[vars]';
      continue;
    }
    if (!inVars) continue;
    const m = trimmed.match(/^([A-Za-z0-9_]+)\s*=\s*["']?([^"']*)["']?$/);
    if (m) out[m[1]] = m[2];
  }
  return out;
}

const env = {
  ...parseWranglerVars(path.join(ROOT, 'wrangler.toml')),
  ...parseEnvFile(path.join(ROOT, '.dev.vars')),
};

// ---- D1 shim backed by node:sqlite -----------------------------------------
const sqlite = new DatabaseSync(DB_FILE);
sqlite.exec('PRAGMA foreign_keys = ON;');
// Re-apply the initial migration (all statements are idempotent). Track applied files properly.
sqlite.exec('CREATE TABLE IF NOT EXISTS _local_migrations (name TEXT PRIMARY KEY);');
const migrationsDir = path.join(ROOT, 'migrations');
const applied = new Set(sqlite.prepare('SELECT name FROM _local_migrations').all().map((r) => r.name));
for (const file of fs.readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort()) {
  if (applied.has(file)) continue;
  sqlite.exec(fs.readFileSync(path.join(migrationsDir, file), 'utf8'));
  sqlite.prepare('INSERT INTO _local_migrations(name) VALUES (?)').run(file);
  console.log(`[db] applied migration ${file}`);
}

function normalizeParam(value) {
  if (value === undefined) return null;
  if (typeof value === 'boolean') return value ? 1 : 0;
  return value;
}

class LocalStatement {
  constructor(sql, params = []) {
    this.sql = sql;
    this.params = params;
  }
  bind(...params) {
    return new LocalStatement(this.sql, params.map(normalizeParam));
  }
  _stmt() {
    const stmt = sqlite.prepare(this.sql);
    return stmt;
  }
  async first(column) {
    const row = this._stmt().get(...this.params);
    if (!row) return null;
    if (column !== undefined) return row[column];
    return { ...row };
  }
  async all() {
    const rows = this._stmt().all(...this.params).map((r) => ({ ...r }));
    return { results: rows, success: true, meta: {} };
  }
  async run() {
    const info = this._stmt().run(...this.params);
    return {
      results: [],
      success: true,
      meta: { changes: Number(info.changes || 0), last_row_id: Number(info.lastInsertRowid || 0), duration: 0, served_by: 'local-node-sqlite' },
    };
  }
  async raw() {
    return this._stmt().all(...this.params).map((row) => Object.values(row));
  }
  _execForBatch() {
    const info = this._stmt().run(...this.params);
    return { results: [], success: true, meta: { changes: Number(info.changes || 0), last_row_id: Number(info.lastInsertRowid || 0) } };
  }
}

const DB = {
  prepare(sql) {
    return new LocalStatement(sql);
  },
  async batch(statements) {
    sqlite.exec('BEGIN');
    try {
      const out = statements.map((stmt) => stmt._execForBatch());
      sqlite.exec('COMMIT');
      return out;
    } catch (error) {
      sqlite.exec('ROLLBACK');
      throw error;
    }
  },
  async exec(sql) {
    sqlite.exec(sql);
    return { count: 0, duration: 0 };
  },
  async dump() {
    return new Uint8Array();
  },
};

// ---- ASSETS shim serving dist/ ---------------------------------------------
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

function fileResponse(filePath) {
  const data = fs.readFileSync(filePath);
  const type = MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
  return new Response(data, { status: 200, headers: { 'Content-Type': type, 'Cache-Control': 'no-cache' } });
}

const ASSETS = {
  async fetch(request) {
    const url = new URL(request.url);
    let pathname;
    try { pathname = decodeURIComponent(url.pathname); } catch { return new Response('Bad request', { status: 400 }); }
    const rel = pathname.replace(/^\/+/, '');
    const target = path.resolve(DIST, rel || 'index.html');
    if (!target.startsWith(DIST)) return new Response('Forbidden', { status: 403 });
    if (fs.existsSync(target) && fs.statSync(target).isFile()) return fileResponse(target);
    const indexFile = path.join(DIST, 'index.html');
    if (!fs.existsSync(indexFile)) {
      return new Response('dist/index.html not found. Run the build first.', { status: 503 });
    }
    // SPA fallback for client-side routes
    if (!path.extname(rel)) return fileResponse(indexFile);
    return new Response('Not found', { status: 404 });
  },
};

env.DB = DB;
env.ASSETS = ASSETS;

// ---- bundle the Worker source and boot the server --------------------------
const workerOut = path.join(LOCAL_DIR, 'worker.mjs');
await build({
  entryPoints: [path.join(ROOT, 'src/worker.ts')],
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node22',
  outfile: workerOut,
  logLevel: 'silent',
  define: { 'process.env.NODE_ENV': '"production"' },
});
const workerModule = await import(pathToFileURL(workerOut).href + `?t=${Date.now()}`);
const worker = workerModule.default;

function makeCtx() {
  return {
    waitUntil(promise) { Promise.resolve(promise).catch(() => undefined); },
    passThroughOnException() {},
    props: {},
  };
}

const server = http.createServer(async (req, res) => {
  try {
    const host = req.headers.host || `localhost:${PORT}`;
    const url = `http://${host}${req.url || '/'}`;
    const headers = new Headers();
    for (const [key, value] of Object.entries(req.headers)) {
      if (Array.isArray(value)) for (const v of value) headers.append(key, v);
      else if (value !== undefined) headers.set(key, value);
    }

    const method = (req.method || 'GET').toUpperCase();
    let body;
    if (method !== 'GET' && method !== 'HEAD') {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      body = Buffer.concat(chunks);
    }
    const request = new Request(url, { method, headers, body });

    if (new URL(url).pathname === '/cdn-cgi/local/scheduled') {
      await worker.scheduled({}, env, makeCtx());
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, scheduled: 'completed' }));
      return;
    }

    const response = await worker.fetch(request, env, makeCtx());
    const outHeaders = {};
    response.headers.forEach((value, key) => {
      if (key.toLowerCase() === 'set-cookie') return;
      outHeaders[key] = value;
    });
    const cookies = typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie() : [];
    if (cookies.length) outHeaders['set-cookie'] = cookies;
    res.writeHead(response.status, outHeaders);
    if (method === 'HEAD') {
      res.end();
      return;
    }
    const buf = Buffer.from(await response.arrayBuffer());
    res.end(buf);
  } catch (error) {
    console.error('[server error]', error);
    if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: 'Local server error', detail: error instanceof Error ? error.message : String(error) }));
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Free Lelo local preview running at http://localhost:${PORT}`);
  console.log(`- DB: ${DB_FILE}`);
  console.log(`- Scheduled test: http://localhost:${PORT}/cdn-cgi/local/scheduled`);
});
