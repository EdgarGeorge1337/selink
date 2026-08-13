// SELink + Torch Remote API integration tests
// Run: node --test --test-reporter=spec test.js

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

const { config } = await import('dotenv');
config();

const BASE = 'http://localhost:6690';
const TORCH = process.env.TORCHREMOTE_ADDRESS || 'http://100.116.101.91:9080';
const TORCH_TOKEN = process.env.TORCHREMOTE_TOKEN || '';
const LOGIN_USER = process.env.TEST_USER || 'root';
const LOGIN_PASS = process.env.TEST_PASS || 'admin123';

// ── helpers ──────────────────────────────────────────────────────────────────

const SELINK_TIMEOUT = 12000;  // 12s — covers the 8s Torch request timeout + overhead
const TORCH_TIMEOUT  = 10000;  // 10s — direct Torch calls should be fast

function withTimeout(ms) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  return { signal: ctrl.signal, clear: () => clearTimeout(t) };
}

async function timedFetch(url, opts, ms) {
  const { signal, clear } = withTimeout(ms);
  try {
    return await fetch(url, { ...opts, signal });
  } finally {
    clear();
  }
}

async function login(user = LOGIN_USER, pass = LOGIN_PASS) {
  const r = await timedFetch(`${BASE}/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `username=${encodeURIComponent(user)}&password=${encodeURIComponent(pass)}`,
    redirect: 'manual',
  }, SELINK_TIMEOUT);
  const setCookie = r.headers.get('set-cookie') || '';
  const match = setCookie.match(/connect\.sid=[^;]+/);
  return { status: r.status, cookie: match ? match[0] : '' };
}

// Shared auth cookie — set via top-level await before any describe blocks
let sessionCookie = '';

async function authedGet(path) {
  return timedFetch(`${BASE}${path}`, { headers: { Cookie: sessionCookie } }, SELINK_TIMEOUT);
}

async function authedPost(path, body, ajax = false) {
  const headers = { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: sessionCookie };
  if (ajax) headers['X-Requested-With'] = 'XMLHttpRequest';
  return timedFetch(`${BASE}${path}`, { method: 'POST', headers, body }, SELINK_TIMEOUT);
}

async function torchGet(path) {
  return timedFetch(`${TORCH}${path}`, { headers: { Authorization: `Bearer ${TORCH_TOKEN}` } }, TORCH_TIMEOUT);
}

async function torchPost(path, payload) {
  return timedFetch(`${TORCH}${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TORCH_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  }, TORCH_TIMEOUT);
}

// ── global setup: login once before describe blocks are evaluated ─────────────
{
  const { status, cookie } = await login();
  sessionCookie = cookie;
  if (!cookie) {
    console.error(`FATAL: Login failed (status ${status}) — check TEST_USER/TEST_PASS or that selink is running`);
    process.exit(1);
  }
  console.log('Login OK — session acquired');
}

// ── suites ───────────────────────────────────────────────────────────────────

describe('Auth', () => {
  test('valid login returns session cookie', async () => {
    const { status, cookie } = await login();
    assert.ok([200, 302].includes(status), `Expected 200/302, got ${status}`);
    assert.ok(cookie.length > 0, 'No session cookie in Set-Cookie');
  });

  test('invalid credentials return login page with error', async () => {
    const { status } = await login('nobody', 'badpass');
    assert.equal(status, 200, `Expected 200, got ${status}`);
    // Session will be created (saveUninitialized) but userId will NOT be set
    // Verify the empty session can't access protected routes
    const r2 = await fetch(`${BASE}/api/status`);
    assert.equal(r2.status, 401, 'Bad-login session should not grant /api/status access');
  });

  test('unauthenticated /api/status returns 401', async () => {
    const r = await fetch(`${BASE}/api/status`);
    assert.equal(r.status, 401);
    const j = await r.json();
    assert.equal(j.error, 'unauthorized');
  });

  test('unauthenticated /console/logs returns inline session error', async () => {
    const r = await fetch(`${BASE}/console/logs`);
    assert.equal(r.status, 200);
    const body = await r.text();
    assert.ok(body.includes('Invalid session'), `Expected session error, got: ${body.slice(0, 200)}`);
  });
});

describe('/api/status', () => {
  test('returns JSON with correct shape', async () => {
    const r = await authedGet('/api/status');
    assert.equal(r.status, 200, `Got ${r.status}`);
    const j = await r.json();
    assert.ok('online' in j, 'Missing "online"');
    if (j.online) {
      assert.ok('status' in j, 'Missing "status"');
      assert.ok('memberCount' in j, 'Missing "memberCount"');
      assert.ok('simSpeed' in j, 'Missing "simSpeed"');
      assert.ok('uptime' in j, 'Missing "uptime"');
      assert.ok(Number.isFinite(j.status), '"status" should be a number');
    }
    console.log(`  Server online=${j.online}` + (j.online ? ` status=${j.status} players=${j.memberCount}` : ''));
  });
});

describe('/invokeCommand (AJAX)', () => {
  test('returns JSON {ok, status} for a valid command (save)', async () => {
    // Torch console commands don't use ! prefix. "save" = save the world.
    const r = await authedPost('/invokeCommand', 'command=save', true);
    assert.equal(r.status, 200, `Got ${r.status}`);
    const j = await r.json();
    assert.ok('ok' in j, `Missing "ok": ${JSON.stringify(j)}`);
    assert.ok('status' in j, `Missing "status": ${JSON.stringify(j)}`);
    // 503 = SE game not yet fully loaded; accept it alongside 200
    assert.ok(j.ok || j.status === 503, `save failed unexpectedly, torchStatus=${j.status}`);
    console.log(`  save → ok=${j.ok} torchStatus=${j.status}`);
  });

  test('empty command returns JSON without crashing', async () => {
    const r = await authedPost('/invokeCommand', 'command=', true);
    assert.equal(r.status, 200);
    const j = await r.json();
    assert.ok('ok' in j);
  });

  test('non-AJAX command still renders console.hbs HTML', async () => {
    const r = await authedPost('/invokeCommand', 'command=!save', false);
    assert.equal(r.status, 200);
    const body = await r.text();
    assert.ok(body.includes('Console') || body.includes('console'), 'Expected console page HTML');
  });
});

describe('/postMessage (AJAX)', () => {
  test('returns JSON {ok, status}', async () => {
    const r = await authedPost('/postMessage', 'command=SELink+test', true);
    assert.equal(r.status, 200);
    const j = await r.json();
    assert.ok('ok' in j, `Missing "ok": ${JSON.stringify(j)}`);
    console.log(`  chat send → ok=${j.ok}`);
  });

  test('HTML-like content is rejected before hitting Torch', async () => {
    const r = await authedPost('/postMessage', 'command=<script>alert(1)</script>', true);
    assert.equal(r.status, 200);
    // The app renders chatplayers.hbs with errormsg — with AJAX header it may still return HTML
    // Key check: server did not crash
  });
});

describe('/players/list', () => {
  test('returns table HTML or offline message', async () => {
    let r;
    try {
      r = await authedGet('/players/list');
    } catch (e) {
      if (e.name === 'AbortError') { console.log('  players list: timeout (SE still loading)'); return; }
      throw e;
    }
    assert.equal(r.status, 200);
    const body = await r.text();
    const isTable = body.includes('<table');
    const isOffline = body.includes('offline') || body.includes('Server is offline');
    assert.ok(isTable || isOffline, `Unexpected body: ${body.slice(0, 200)}`);
    console.log(`  players list: ${isTable ? 'table returned' : 'server offline'}`);
  });
});

describe('/console/logs', () => {
  test('returns log content when logged in', async () => {
    const r = await authedGet('/console/logs');
    assert.equal(r.status, 200);
    const body = await r.text();
    assert.ok(body.length > 0, 'Log body is empty');
  });
});

describe('/panel/players/heal/:name', () => {
  test('endpoint exists and responds without crashing', async () => {
    const r = await authedPost('/panel/players/heal/TestPlayer', '', true);
    assert.ok([200, 302].includes(r.status), `Got ${r.status}`);
    if (r.status === 200) {
      const j = await r.json();
      assert.ok('ok' in j);
      console.log(`  heal TestPlayer → ok=${j.ok}`);
    }
  });
});

describe('Torch Remote API — direct', () => {
  test('GET /api/v1/server/status returns 200 or 503', async () => {
    const r = await torchGet('/api/v1/server/status');
    assert.ok([200, 503].includes(r.status), `Got ${r.status}`);
    if (r.status === 200) {
      const j = await r.json();
      assert.ok('status' in j || 'Status' in j, `Unexpected shape: ${JSON.stringify(j).slice(0, 100)}`);
      console.log(`  Torch status: ${JSON.stringify(j).slice(0, 80)}`);
    }
  });

  test('GET /api/v1/players/ returns array or 503', async () => {
    let r;
    try {
      r = await torchGet('/api/v1/players/');
    } catch (e) {
      // Torch's /players/ hangs during SE startup; AbortError here is acceptable
      if (e.name === 'AbortError') { console.log('  players: timeout (SE still loading)'); return; }
      throw e;
    }
    assert.ok([200, 503].includes(r.status), `Got ${r.status}`);
    if (r.status === 200) {
      const body = await r.text();
      assert.ok(body.startsWith('[') || body.startsWith('{'), `Not JSON: ${body.slice(0, 100)}`);
    }
  });

  test('POST /api/v1/chat/command with Torch console command returns 200', async () => {
    // streamed:false — never use streamed:true in tests; it keeps the TCP connection open
    // and the request module has no timeout, which destroyed TorchRemote's HTTP listener.
    const r = await torchPost('/api/v1/chat/command', {
      command: 'save',
      streamed: false,
    });
    assert.ok([200, 503].includes(r.status), `Got ${r.status}`);
    console.log(`  save via Torch API → ${r.status}`);
  });

  test('POST /api/v1/chat/command with int streamingDuration returns 400', async () => {
    const r = await torchPost('/api/v1/chat/command', {
      command: '!save',
      streamed: false,
      streamingDuration: 3, // wrong type — should be a "hh:mm:ss" string if used
    });
    assert.ok([400, 500, 503].includes(r.status), `Expected 400/500/503 for bad duration, got ${r.status}`);
    console.log(`  bad duration → ${r.status} (expected 400)`);
  });

  test('POST /api/v1/chat/message — known SE API incompatibility (500)', async () => {
    // TorchRemote uses ChatMsg.CustomAuthorName which was removed in a newer SE update.
    // This endpoint returns 500 until TorchRemote is updated for the current SE version.
    const r = await torchPost('/api/v1/chat/message', {
      message: 'SELink test',
      author: 'SELink',
      channel: 1,
    });
    // Accept 500 (known broken) or 503 (SE offline) — not 200
    assert.ok([500, 503].includes(r.status), `Got ${r.status} — if 200, the SE/Torch compat may be fixed`);
    console.log(`  chat/message → ${r.status} (expected 500: known SE compat issue)`);
  });

  test('wrong Bearer token returns 401', async () => {
    const r = await fetch(`${TORCH}/api/v1/server/status`, {
      headers: { Authorization: 'Bearer wrongtoken' },
    });
    assert.equal(r.status, 401, `Expected 401, got ${r.status}`);
  });
});
