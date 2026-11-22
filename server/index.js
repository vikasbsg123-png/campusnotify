'use strict';
// Minimal dependency-free HTTP server. LOCAL adapter for Cloud Run (container-ready: honours PORT).
const http = require('http'), fs = require('fs'), path = require('path');
const { createCore, HttpError } = require('./core');
const core = createCore({ seed: process.env.SEED !== '0' });
const ADAPTERS = [
  ['Compute / API', 'Cloud Run', 'Local Node HTTP server (same container, PORT env)', 'emulated'],
  ['Scheduler', 'Cloud Scheduler', 'setInterval tick every 5s + POST /api/admin/tick', 'emulated'],
  ['Queue / delivery tasks', 'Pub/Sub + Cloud Tasks', 'In-memory task list with retry/backoff', 'emulated'],
  ['Database', 'Firestore', 'In-memory store (Floci/Firestore emulator can replace it)', 'emulated'],
  ['Logging', 'Cloud Logging', 'Structured JSON on stdout + /api/admin/logs', 'emulated'],
  ['Notifications', 'Email/WhatsApp/SMS providers', 'Simulated previews only - nothing is sent', 'simulated'],
  ['Clock', 'Real time', 'Controllable test clock (admin fast-forward)', 'emulated']].map(([area, native, local, mode]) => ({ area, native, local, mode }));
setInterval(() => core.tick(), 5000).unref();
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const T = { events: 'event', papers: 'paper', notices: 'notice' };
function handle(req, url, body) {
  const q = Object.fromEntries(url.searchParams), p = url.pathname, m = req.method, token = (req.headers.authorization || '').replace('Bearer ', '');
  const A = roles => core.auth(token, roles); let r;
  if (p === '/api/health') return { ok: true, time: new Date(core.now()).toISOString() };
  if (p === '/api/login' && m === 'POST') return core.login(body);
  if (p === '/api/me') return core.pub(A());
  if (p === '/api/profile' && m === 'PUT') return core.saveProfile(A(), body);
  if (p === '/api/adapters') return ADAPTERS;
  if ((r = p.match(/^\/api\/events\/([\w-]+)\/interest$/)) && m === 'POST') return core.setInterest(A(), r[1], !!body.on);
  if ((r = p.match(/^\/api\/(events|papers|notices)(?:\/([\w-]+))?$/))) { const type = T[r[1]], u = A();
    if (!r[2] && m === 'GET') return core.list(type, u, q);
    if (!r[2] && m === 'POST') return core.createItem(type, u, body);
    if (r[2] && m === 'GET') return core.list(type, { ...u, role: 'admin' }).find(i => i.id === r[2]) || core.find(type, r[2]);
    if (r[2] && m === 'PUT') return core.updateItem(type, r[2], u, body); }
  if (p.startsWith('/api/admin/')) { const admin = A(['admin']), s = core.state;
    if (p === '/api/admin/users') return s.users.map(u => ({ ...core.pub(u), email: u.email.replace(/^(.{3}).*@/, '$1***@') }));
    if ((r = p.match(/^\/api\/admin\/users\/([\w-]+)\/role$/)) && m === 'PUT') return core.setRole(admin, r[1], body.role);
    if (p === '/api/admin/logs') return s.logs.slice(-200).reverse();
    if (p === '/api/admin/deliveries') return Object.values(s.deliveries).slice(-100).reverse();
    if (p === '/api/admin/tasks') return { tasks: s.tasks.slice(-100).reverse(), clockOffsetMin: Math.round(s.offsetMs / 60000), failNext: s.failNext, now: new Date(core.now()).toISOString() };
    if (p === '/api/admin/tick') return { processed: core.tick() };
    if (p === '/api/admin/clock') { if (body.reset) core.resetClock(); else core.advance(body.minutes); return { processed: core.tick() }; }
    if (p === '/api/admin/failnext') { core.setFailNext(body.count); return { failNext: s.failNext }; }
    if (p === '/api/admin/trigger') return { result: core.trigger(body.taskId) }; }
  throw new HttpError(404, 'Not found');
}
http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x'); let buf = '';
  req.on('data', c => { buf += c; if (buf.length > 1e5) req.destroy(); });
  req.on('end', () => {
    if (!url.pathname.startsWith('/api/')) { const f = path.join(__dirname, '../public', url.pathname === '/' ? 'index.html' : url.pathname.replace(/\.\./g, ''));
      return fs.readFile(f, (e, d) => { res.writeHead(e ? 404 : 200, { 'Content-Type': MIME[path.extname(f)] || 'text/plain' }); res.end(e ? 'Not found' : d); }); }
    try { let b = {}; if (buf) try { b = JSON.parse(buf); } catch { throw new HttpError(400, 'Invalid JSON'); }
      const out = handle(req, url, b); res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(out)); }
    catch (e) { const st = e.status || 500; if (st === 500) console.error(JSON.stringify({ evt: 'server_error', msg: e.message }));
      res.writeHead(st, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: st === 500 ? 'Internal error' : e.message })); }
  });
}).listen(process.env.PORT || 8080, () => console.log(JSON.stringify({ evt: 'listening', port: process.env.PORT || 8080, mode: 'LOCAL-EMULATED, simulated notifications' })));
