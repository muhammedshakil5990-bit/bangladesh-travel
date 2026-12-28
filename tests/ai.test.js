'use strict';
/* ছুটি AI tests: Gemini + spots.json fetch stubbed, D1 mocked on node:sqlite.
   Covers missing-key honest message, grounding (closed Sajek record in
   prompt), guest/user/site quota, cache, Gemini 429 fallback. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { pathToFileURL } = require('node:url');

const ROOT = path.join(__dirname, '..');
const MIGRATION_1 = fs.readFileSync(path.join(ROOT, 'migrations/0001_init.sql'), 'utf8');
const MIGRATION_2 = fs.readFileSync(path.join(ROOT, 'migrations/0002_google_auth.sql'), 'utf8');
const SPOTS = fs.readFileSync(path.join(ROOT, 'public/data/spots.json'), 'utf8');

let onRequest;
test.before(async () => {
  ({ onRequest } = await import(
    pathToFileURL(path.join(ROOT, 'functions/api/[[route]].js')).href));
});

function makeDb() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON');
  sqlite.exec(MIGRATION_1);
  sqlite.exec(MIGRATION_2);
  return {
    _sqlite: sqlite,
    prepare(sql) {
      let params = [];
      const stmt = {
        bind(...p) { params = p; return stmt; },
        async first() { return sqlite.prepare(sql).get(...params) ?? null; },
        async all() { return { results: sqlite.prepare(sql).all(...params) }; },
        async run() {
          const r = sqlite.prepare(sql).run(...params);
          return { meta: { changes: Number(r.changes) } };
        },
      };
      return stmt;
    },
    async batch(statements) {
      const out = [];
      for (const s of statements) out.push(await s.run());
      return out;
    },
  };
}

const ORIGIN = 'https://bangladesh-travel.pages.dev';
async function call(db, env, method, routePath, opts = {}) {
  const headers = { 'cf-connecting-ip': opts.ip || '1.2.3.4', ...(opts.headers || {}) };
  let body;
  if (opts.body !== undefined) {
    body = JSON.stringify(opts.body);
    headers['content-type'] = 'application/json';
  }
  if (opts.cookie) headers.cookie = opts.cookie;
  const request = new Request(`${ORIGIN}/api${routePath}`, { method, headers, body });
  const res = await onRequest({
    request,
    env: { DB: db, ...env },
    params: { route: routePath.split('?')[0].split('/').filter(Boolean) },
  });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch { /* ignore */ }
  const setCookies = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
  const session = setCookies.find((c) => c.startsWith('session='));
  return { res, data, status: res.status,
    cookie: session ? session.split(';')[0] : null };
}
const jsonResponse = (obj, status = 200) => new Response(JSON.stringify(obj), {
  status, headers: { 'content-type': 'application/json' },
});

/* Stub fetch: spots.json from disk, Gemini captured + canned reply. */
function stubAi({ geminiStatus = 200, reply = 'উত্তর' } = {}) {
  const seen = { gemini: [] };
  const original = globalThis.fetch;
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (u.endsWith('/data/spots.json'))
      return new Response(SPOTS, { headers: { 'content-type': 'application/json' } });
    if (u.includes('generativelanguage.googleapis.com')) {
      seen.gemini.push({ url: u, headers: opts.headers, body: JSON.parse(opts.body) });
      if (geminiStatus !== 200) return jsonResponse({ error: {} }, geminiStatus);
      return jsonResponse({ candidates: [{ content: { parts: [{ text: reply }] } }] });
    }
    throw new Error('unexpected fetch ' + u);
  };
  return { seen, restore: () => { globalThis.fetch = original; } };
}
const AI_ENV = { GEMINI_API_KEY: 'test-key-not-real' };
const seedBucket = (db, bucket, count) => {
  const hash = crypto.createHash('sha256').update(bucket).digest('hex');
  const stmt = db._sqlite.prepare(
    'INSERT INTO auth_attempts (id, bucket, created_at) VALUES (?, ?, ?)');
  for (let i = 0; i < count; i++)
    stmt.run(crypto.randomUUID(), hash, Date.now() - i * 1000);
};

test('missing GEMINI_API_KEY: honest setup message, no Gemini call', async () => {
  const db = makeDb();
  const { seen, restore } = stubAi();
  try {
    const r = await call(db, {}, 'POST', '/ai/chat', { body: { message: 'সাজেক যাব' } });
    assert.equal(r.status, 503);
    assert.equal(r.data.code, 'ai-setup');
    assert.match(r.data.error, /setup বাকি/);
    assert.equal(seen.gemini.length, 0);
  } finally { restore(); }
});

test('grounding: closed Sajek record + rules go into the prompt', async () => {
  const db = makeDb();
  const { seen, restore } = stubAi({ reply: 'সাজেক এখন বন্ধ।' });
  try {
    const r = await call(db, AI_ENV, 'POST', '/ai/chat',
      { body: { message: 'সাজেক যেতে কত টাকা লাগবে?' } });
    assert.equal(r.status, 200);
    assert.equal(r.data.reply, 'সাজেক এখন বন্ধ।');
    assert.ok(r.data.spots.some((s) => s.id.startsWith('sajek')));
    const g = seen.gemini[0];
    assert.match(g.url, /gemini-3\.5-flash-lite:generateContent/);
    assert.equal(g.headers['x-goog-api-key'], 'test-key-not-real');
    const sys = g.body.systemInstruction.parts[0].text;
    assert.match(sys, /ছুটি AI/);
    assert.match(sys, /সাজেক ভ্যালি/);
    assert.match(sys, /closed\/restricted/);
    assert.match(sys, /ডিসেম্বর ২০২৬/);
    assert.equal(g.body.generationConfig.maxOutputTokens, 600);
  } finally { restore(); }
});

test('cache: same standalone question answered without second Gemini call', async () => {
  const db = makeDb();
  const { seen, restore } = stubAi();
  try {
    const a = await call(db, AI_ENV, 'POST', '/ai/chat',
      { body: { message: 'রাঙামাটি কীভাবে যাব?' } });
    const b = await call(db, AI_ENV, 'POST', '/ai/chat',
      { body: { message: 'রাঙামাটি কীভাবে যাব?' } });
    assert.equal(a.data.cached, false);
    assert.equal(b.data.cached, true);
    assert.equal(seen.gemini.length, 1);
  } finally { restore(); }
});

test('guest quota 10/day, user quota 30/day, site cap 450/day', async () => {
  const db = makeDb();
  const { restore } = stubAi();
  try {
    // Create aux tables via one real call, then seed buckets.
    await call(db, AI_ENV, 'POST', '/ai/chat', { body: { message: 'হ্যালো' } });
    seedBucket(db, 'ai:guest:9.9.9.9', 10);
    let r = await call(db, AI_ENV, 'POST', '/ai/chat',
      { body: { message: 'আরেকটা প্রশ্ন' }, ip: '9.9.9.9' });
    assert.equal(r.status, 429);
    assert.equal(r.data.code, 'ai-quota');
    assert.match(r.data.error, /১০টা/);

    const su = await call(db, {}, 'POST', '/auth/signup',
      { body: { name: 'Test', email: 'ai@example.com', password: 'sajek-trip-2027' } });
    assert.equal(su.status, 201);
    const me = await call(db, {}, 'GET', '/auth/me', { cookie: su.cookie });
    seedBucket(db, `ai:user:${me.data.user.id}`, 30);
    r = await call(db, AI_ENV, 'POST', '/ai/chat',
      { body: { message: 'প্রশ্ন' }, cookie: su.cookie });
    assert.equal(r.status, 429);
    assert.match(r.data.error, /৩০টা/);

    seedBucket(db, 'ai:site', 450);
    r = await call(db, AI_ENV, 'POST', '/ai/chat',
      { body: { message: 'নতুন প্রশ্ন' }, ip: '8.8.8.8' });
    assert.equal(r.status, 429);
    assert.match(r.data.error, /আজকের AI উত্তর শেষ/);
  } finally { restore(); }
});

test('Gemini 429 -> Bangla quota fallback; long input rejected', async () => {
  const db = makeDb();
  const { restore } = stubAi({ geminiStatus: 429 });
  try {
    const r = await call(db, AI_ENV, 'POST', '/ai/chat',
      { body: { message: 'কক্সবাজার যাব' } });
    assert.equal(r.status, 429);
    assert.match(r.data.error, /আজকের AI উত্তর শেষ/);
    const long = await call(db, AI_ENV, 'POST', '/ai/chat',
      { body: { message: 'ক'.repeat(501) } });
    assert.equal(long.status, 400);
  } finally { restore(); }
});
