// Desk-cat server. Mac runs it; the old iPhone opens http://<mac-ip>:3000 to see the cat.
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const ir = require('./ir');

const PORT = process.env.PORT || 3000;
// The real Ukkei (on the Windows PC, over Tailscale) may press the lamp and run focus sessions if it sends the secret token.
// The token lives in cat-token.local (git-ignored). Only Tailscale addresses (100.64.0.0/10) are accepted.
let CAT_TOKEN = '';
try { CAT_TOKEN = fs.readFileSync(path.join(__dirname, 'cat-token.local'), 'utf8').trim(); } catch {}
// Bedroom SkyShade follows the desk lamp: red and white are mirrored to the real Ukkei (on the Windows PC) over Tailscale.
const SYNC_URL = process.env.UKKEI_SYNC_URL || 'http://cl0ud:4180';
async function syncBulb(color) {
  if (!CAT_TOKEN || (color !== 'red' && color !== 'white')) return false;
  for (let attempt = 0; attempt < 2; attempt++) {   // one retry: a restart or a hiccup should not strand the bedroom light
    try {
      const r = await fetch(SYNC_URL + '/api/desk/sync', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Cat-Token': CAT_TOKEN }, body: JSON.stringify({ color }), signal: AbortSignal.timeout(8000) });
      if (r.ok) { state.bulbOk = true; return true; }
      console.log('bulb sync refused:', r.status);
    } catch (e) { console.log('bulb sync failed:', e.message); }
    await new Promise((res) => setTimeout(res, 1500));
  }
  state.bulbOk = false;
  return false;
}
// Phones on the same wifi (private addresses) may start and stop a focus session from the pet page. Nothing else.
function lanDevice(req) {
  const p = (req.socket.remoteAddress || '').replace('::ffff:', '').split('.').map(Number);
  return p.length === 4 && (p[0] === 10 || (p[0] === 192 && p[1] === 168) || (p[0] === 172 && p[1] >= 16 && p[1] <= 31));
}
function tailnetOk(req) {
  const a = (req.socket.remoteAddress || '').replace('::ffff:', '');
  const p = a.split('.').map(Number);
  const inTailnet = p.length === 4 && p[0] === 100 && p[1] >= 64 && p[1] <= 127;
  const t = String(req.headers['x-cat-token'] || '');
  return !!CAT_TOKEN && CAT_TOKEN.length >= 24 && inTailnet && t.length === CAT_TOKEN.length && require('crypto').timingSafeEqual(Buffer.from(t), Buffer.from(CAT_TOKEN));
}
const PUBLIC = path.join(__dirname, 'public');
const MOODS = ['chill', 'angry', 'staring', 'sleepy', 'yawn', 'happy', 'startled', 'swipe', 'curious', 'groom', 'belly'];
const LAMP = ir.BUTTONS;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.jpg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml', '.mp4': 'video/mp4', '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.task': 'application/octet-stream', '.webp': 'image/webp', '.mp3': 'audio/mpeg' };

const state = { mood: 'chill', lastLamp: null, attention: null, say: null, focusActive: false, focusStartedAt: null };
// Focus session: the Ukkei app starts and stops it, the camera page fills it in from attention reports.
const focus = { active: false, startedAt: null, focusedMs: 0, driftMs: 0, lostMs: 0, distractions: 0, events: [], lastAt: 0, history: [] };
function focusView() {
  const now = Date.now(), total = focus.focusedMs + focus.driftMs + focus.lostMs;
  const watching = !!(state.attention && now - state.attention.at < 4000 && state.attention.status !== 'error');
  return {
    active: focus.active, watching, elapsedMs: focus.active ? now - focus.startedAt : 0,
    focusedMs: focus.focusedMs, lostMs: focus.lostMs, distractions: focus.distractions,
    focusedPct: total ? Math.round((100 * focus.focusedMs) / total) : 0,
    status: state.attention ? state.attention.status : null, reason: state.attention ? state.attention.reason : null,
    events: focus.events.slice(-6), history: focus.history.slice(-5).reverse(),
  };
}
// A session started from chat or the Ukkei page needs the camera page. If it is not already reporting, open it on this Mac (background tab).
let watcherOpenedAt = 0;
function openWatcher() {
  const live = state.attention && Date.now() - state.attention.at < 4000 && state.attention.status !== 'error';
  if (live || process.platform !== 'darwin' || Date.now() - watcherOpenedAt < 30000) return;
  watcherOpenedAt = Date.now();
  require('child_process').execFile('open', ['-g', '-a', 'Google Chrome', `http://localhost:${PORT}/watch`], (e) => { if (e) console.log('could not open the watcher:', e.message); });
}
function focusEnd() {
  if (!focus.active) return;
  const total = focus.focusedMs + focus.driftMs + focus.lostMs;
  focus.history.push({ at: focus.startedAt, minutes: Math.round((Date.now() - focus.startedAt) / 6000) / 10, focusedPct: total ? Math.round((100 * focus.focusedMs) / total) : 0, distractions: focus.distractions });
  focus.active = false;
}
let lastReactionAt = 0;   // when the cat last reacted to focus; the bedroom light follows only then
let baseMood = 'chill';      // the lasting mood; taps and holds are brief and return to it
let transientId = 0;
const MEDIAPIPE = path.join(__dirname, 'node_modules', '@mediapipe', 'tasks-vision');
const clients = new Set();

function broadcast() {
  const msg = `data: ${JSON.stringify(state)}\n\n`;
  for (const c of clients) c.write(msg);
}

function readBody(req) {
  return new Promise((resolve) => {
    let b = '';
    req.on('data', (d) => { b += d; if (b.length > 10000) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(b || '{}')); } catch { resolve({}); } });
  });
}

function json(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(obj));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  // The lamp, the camera page and the control page only work from this Mac. The pet page works for anyone on the wifi.
  const local = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
  if (url.pathname === '/control') url.pathname = '/control.html';
  if (url.pathname === '/watch') url.pathname = '/watch.html';
  const remoteOk = !local && tailnetOk(req);   // real Ukkei on the tailnet, with the token
  if (!local && !(remoteOk && ['/api/lamp', '/api/focus'].includes(url.pathname)) && ['/api/lamp', '/api/attention', '/api/say', '/voice-config.local.json', '/control.html', '/watch.html'].includes(url.pathname)) {
    res.writeHead(403, { 'Content-Type': 'text/plain' });
    return res.end('This only works on the computer running the cat.');
  }

  if (url.pathname === '/events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    res.write(`data: ${JSON.stringify(state)}\n\n`);
    clients.add(res);
    req.on('close', () => clients.delete(res));
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/state') return json(res, 200, state);

  if (req.method === 'POST' && url.pathname === '/api/mood') {
    const { mood, revert } = await readBody(req);   // revert: optional ms; the cat then goes back to its lasting mood
    if (!MOODS.includes(mood)) return json(res, 400, { error: 'mood must be one of ' + MOODS.join(', ') });
    const id = ++transientId;
    if (mood === 'angry' || mood === 'happy') lastReactionAt = Date.now();
    state.mood = mood;
    if (!(Number(revert) > 0)) baseMood = mood;
    broadcast();
    if (Number(revert) > 0) {
      setTimeout(() => { if (id === transientId) { state.mood = baseMood; broadcast(); } }, Math.min(Number(revert), 30000));
    }
    return json(res, 200, state);
  }

  if (req.method === 'POST' && url.pathname === '/api/attention') {
    const b = await readBody(req);
    const prev = state.attention && state.attention.status;
    const nowMs = Date.now();
    if (focus.active && state.attention && focus.lastAt) {
      const d = Math.min(nowMs - focus.lastAt, 3000), st = String(b.status || '');
      if (st === 'focused') focus.focusedMs += d; else if (st === 'lost') focus.lostMs += d; else if (st === 'drifting') focus.driftMs += d;
    }
    if (focus.active && String(b.status) === 'lost' && prev !== 'lost') {
      focus.distractions++;
      focus.events.push({ at: nowMs, text: 'Lost focus' + (b.reason ? ': ' + String(b.reason).slice(0, 40) : '') });
    }
    focus.lastAt = nowMs;
    state.attention = { status: String(b.status || '').slice(0, 20), reason: String(b.reason || '').slice(0, 40), at: Date.now() };
    if (prev !== state.attention.status) console.log('attention:', state.attention.status, state.attention.reason);
    return json(res, 200, state.attention);
  }

  if (url.pathname === '/api/focus') {
    if (req.method === 'GET') { res.setHeader('Access-Control-Allow-Origin', '*'); return json(res, 200, focusView()); }
    if (req.method === 'POST') {
      if (!local && !remoteOk && !lanDevice(req)) { res.writeHead(403, { 'Content-Type': 'text/plain' }); return res.end('This only works on the computer running the cat.'); }
      const { action } = await readBody(req);
      if (action === 'start' && !focus.active) {
        Object.assign(focus, { active: true, startedAt: Date.now(), focusedMs: 0, driftMs: 0, lostMs: 0, distractions: 0, events: [], lastAt: 0 });
        focus.events.push({ at: Date.now(), text: 'Focus session started' });
        state.focusActive = true; state.focusStartedAt = focus.startedAt; broadcast();
        openWatcher();
      } else if (action === 'stop') { focusEnd(); state.focusActive = false; state.focusStartedAt = null; broadcast(); }
      else if (action === 'distracted') {   // the person said so (voice or Ukkei chat): counts like a camera-seen distraction
        if (focus.active) { focus.distractions++; focus.events.push({ at: Date.now(), text: 'You said you were distracted' }); }
      }
      else if (action !== 'start') return json(res, 400, { error: 'action must be start, stop or distracted' });
      return json(res, 200, focusView());
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/say') {
    const b = await readBody(req);
    state.say = { text: String(b.text || '').slice(0, 200), at: Date.now() };
    broadcast();
    return json(res, 200, state.say);
  }

  if (req.method === 'POST' && url.pathname === '/api/lamp') {
    const { action } = await readBody(req);
    if (!LAMP.includes(action)) return json(res, 400, { error: 'action must be one of ' + LAMP.join(', ') });
    state.lastLamp = action;
    let sent = false, error = null;
    // The bedroom light follows the desk lamp only in focus mode: during a focus session, or right after the cat reacted
    // (face tracker, voice, "I'm distracted"). Plain lamp commands from the chat or buttons change the desk lamp alone.
    const inFocusMode = focus.active || Date.now() - lastReactionAt < 5000;
    const bulb = inFocusMode ? syncBulb(action) : Promise.resolve(false);   // runs alongside the infrared press
    try { await ir.send(action); sent = true; }
    catch (e) { error = e.message; console.log('lamp send failed:', e.message); }
    if (sent && state.mood === 'chill') {
      state.mood = 'startled';
      setTimeout(() => { if (state.mood === 'startled') { state.mood = 'chill'; broadcast(); } }, 1400);
    }
    broadcast();
    return json(res, sent ? 200 : 502, { ...state, sent, error, bulb: await bulb, focusMode: inFocusMode });
  }

  // static files
  let file = url.pathname === '/' ? '/index.html' : url.pathname;
  let root = PUBLIC;
  if (file.startsWith('/vendor/mediapipe/')) { root = MEDIAPIPE; file = file.slice('/vendor/mediapipe'.length); }
  const full = path.normalize(path.join(root, file));
  if (!full.startsWith(root)) { res.writeHead(403); return res.end(); }
  fs.readFile(full, (err, data) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(full)] || 'application/octet-stream' });
    res.end(data);
  });
});

server.listen(PORT, '0.0.0.0', () => {
  ir.open().then(() => console.log('IR hub ready')).catch((e) => console.log('IR hub not found:', e.message));
  console.log(`Cat server on port ${PORT}`);
  console.log(`  Mac:   http://localhost:${PORT}/control`);
  for (const list of Object.values(os.networkInterfaces()))
    for (const i of list) if (i.family === 'IPv4' && !i.internal) console.log(`  Phone: http://${i.address}:${PORT}/`);
});
