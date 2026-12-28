// Bangladesh Travel Guide + Trip Tracker API (Cloudflare Pages Functions + D1)
// Auth: email+password (PBKDF2-SHA256 via WebCrypto, salted), session cookie
// HttpOnly + Secure + SameSite=Lax. Only the SHA-256 of the session token is stored.
// Every trip query is scoped by user_id — a user can only touch their own trips.

const enc = new TextEncoder();
const uid = () => crypto.randomUUID();
const now = () => new Date().toISOString();

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extraHeaders },
  });
}
const err = (msg, status = 400) => json({ error: msg }, status);

function b64(bytes) {
  let s = '';
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s);
}
function unb64(str) {
  const bin = atob(str);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
async function sha256hex(text) {
  const digest = await crypto.subtle.digest('SHA-256', enc.encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// --- password hashing (PBKDF2) ---
const PBKDF2_ITERATIONS = 100000;
async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' }, key, 256);
  return `pbkdf2$${PBKDF2_ITERATIONS}$${b64(salt)}$${b64(bits)}`;
}
async function verifyPassword(password, stored) {
  try {
    const [scheme, iter, saltB64, hashB64] = String(stored).split('$');
    if (scheme !== 'pbkdf2') return false;
    const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits(
      { name: 'PBKDF2', salt: unb64(saltB64), iterations: Number(iter), hash: 'SHA-256' }, key, 256);
    const a = new Uint8Array(bits), b = unb64(hashB64);
    if (a.length !== b.length) return false;
    let diff = 0;
    for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
    return diff === 0;
  } catch { return false; }
}

// --- sessions ---
const SESSION_DAYS = 30;
function sessionCookie(token, maxAgeSeconds) {
  return `session=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAgeSeconds}`;
}
async function createSession(db, userId) {
  const token = b64(crypto.getRandomValues(new Uint8Array(32))).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
  const expires = new Date(Date.now() + SESSION_DAYS * 864e5).toISOString();
  await db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
    .bind(await sha256hex(token), userId, expires).run();
  return token;
}
async function currentUser(request, db) {
  const cookie = request.headers.get('cookie') || '';
  const match = cookie.match(/(?:^|;\s*)session=([^;]+)/);
  if (!match) return null;
  const row = await db.prepare(
    `SELECT u.id, u.name, u.email FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.expires_at > ?`)
    .bind(await sha256hex(match[1]), now()).first();
  return row || null;
}

// --- validation helpers ---
const str = (v, max = 500) => String(v ?? '').trim().slice(0, max);
const int = (v) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? n : 0; };
const dateOk = (v) => !v || /^\d{4}-\d{2}-\d{2}$/.test(v);

async function ownTrip(db, userId, tripId) {
  return db.prepare('SELECT * FROM trips WHERE id = ? AND user_id = ?').bind(tripId, userId).first();
}

export async function onRequest(context) {
  const { request, env, params } = context;
  const db = env.DB;
  if (!db) return err('Database (D1) এখনো connect হয়নি। README দেখুন।', 503);
  const route = '/' + (Array.isArray(params.route) ? params.route.join('/') : params.route || '');
  const method = request.method;
  let body = {};
  if (method !== 'GET' && method !== 'DELETE') {
    try { body = await request.json(); } catch { body = {}; }
  }
  const seg = route.split('/').filter(Boolean); // e.g. ['trips', id, 'expenses', expId]

  try {
    // ---------- public ----------
    if (route === '/health' && method === 'GET') return json({ ok: true });

    // ---------- auth ----------
    if (route === '/auth/signup' && method === 'POST') {
      const name = str(body.name, 80), email = str(body.email, 160).toLowerCase(), password = String(body.password || '');
      if (!name) return err('নাম দিন।');
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return err('সঠিক email দিন।');
      if (password.length < 8) return err('Password কমপক্ষে ৮ অক্ষরের হতে হবে।');
      const exists = await db.prepare('SELECT id FROM users WHERE email = ?').bind(email).first();
      if (exists) return err('এই email দিয়ে আগেই account আছে। Login করুন।', 409);
      const id = uid();
      await db.prepare('INSERT INTO users (id, name, email, password_hash) VALUES (?, ?, ?, ?)')
        .bind(id, name, email, await hashPassword(password)).run();
      const token = await createSession(db, id);
      return json({ user: { id, name, email } }, 201,
        { 'set-cookie': sessionCookie(token, SESSION_DAYS * 86400) });
    }
    if (route === '/auth/login' && method === 'POST') {
      const email = str(body.email, 160).toLowerCase(), password = String(body.password || '');
      const user = await db.prepare('SELECT * FROM users WHERE email = ?').bind(email).first();
      if (!user || !(await verifyPassword(password, user.password_hash)))
        return err('Email বা password ঠিক নয়।', 401);
      const token = await createSession(db, user.id);
      return json({ user: { id: user.id, name: user.name, email: user.email } }, 200,
        { 'set-cookie': sessionCookie(token, SESSION_DAYS * 86400) });
    }
    if (route === '/auth/logout' && method === 'POST') {
      const cookie = request.headers.get('cookie') || '';
      const match = cookie.match(/(?:^|;\s*)session=([^;]+)/);
      if (match) await db.prepare('DELETE FROM sessions WHERE token_hash = ?')
        .bind(await sha256hex(match[1])).run();
      return json({ ok: true }, 200, { 'set-cookie': sessionCookie('', 0) });
    }
    if (route === '/auth/me' && method === 'GET') {
      return json({ user: await currentUser(request, db) });
    }
    // TODO(google-login): implement OAuth 2.0 authorization-code flow here.
    // Needs GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET env vars + a Google Cloud
    // OAuth client with redirect URI https://<your-site>.pages.dev/api/auth/google/callback
    // On callback: verify id_token, find-or-create user by email, createSession().
    if (route === '/auth/google' && method === 'GET') {
      return err('Google login এখনো চালু হয়নি। Email দিয়ে login করুন।', 501);
    }

    // ---------- everything below needs login ----------
    const user = await currentUser(request, db);
    if (!user) return err('আগে login করুন।', 401);

    // ---------- trips ----------
    if (seg[0] === 'trips' && seg.length === 1) {
      if (method === 'GET') {
        const { results } = await db.prepare(
          `SELECT t.*, COALESCE((SELECT SUM(amount) FROM expenses e WHERE e.trip_id = t.id), 0) AS spent,
                  (SELECT COUNT(*) FROM trip_people p WHERE p.trip_id = t.id) AS people_count
           FROM trips t WHERE t.user_id = ? ORDER BY COALESCE(t.start_date, '9999') ASC, t.created_at DESC`)
          .bind(user.id).all();
        return json({ trips: results });
      }
      if (method === 'POST') {
        const name = str(body.name, 120), destination = str(body.destination, 120);
        if (!name && !destination) return err('Trip-এর নাম বা জায়গা দিন।');
        if (!dateOk(body.start_date) || !dateOk(body.return_date)) return err('তারিখ ঠিক নয়।');
        const id = uid();
        await db.prepare(
          `INSERT INTO trips (id, user_id, name, destination, start_date, return_date, budget, notes)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
          .bind(id, user.id, name || destination, destination,
            body.start_date || null, body.return_date || null,
            Math.max(0, int(body.budget)), str(body.notes, 2000)).run();
        const people = Array.isArray(body.people) ? body.people.map((p) => str(p, 60)).filter(Boolean).slice(0, 30) : [];
        for (const p of people)
          await db.prepare('INSERT INTO trip_people (id, trip_id, name) VALUES (?, ?, ?)').bind(uid(), id, p).run();
        return json({ trip: await ownTrip(db, user.id, id) }, 201);
      }
    }

    if (seg[0] === 'trips' && seg.length >= 2) {
      const trip = await ownTrip(db, user.id, seg[1]);
      if (!trip) return err('Trip পাওয়া যায়নি।', 404);
      const tripId = trip.id;

      if (seg.length === 2) {
        if (method === 'GET') {
          const [people, expenses, plan, places, bookings, checklist, settlements] = await Promise.all([
            db.prepare('SELECT * FROM trip_people WHERE trip_id = ?').bind(tripId).all(),
            db.prepare('SELECT * FROM expenses WHERE trip_id = ? ORDER BY date DESC, created_at DESC').bind(tripId).all(),
            db.prepare('SELECT * FROM plan_items WHERE trip_id = ? ORDER BY day_index, rowid').bind(tripId).all(),
            db.prepare('SELECT * FROM trip_places WHERE trip_id = ?').bind(tripId).all(),
            db.prepare('SELECT * FROM bookings WHERE trip_id = ? ORDER BY COALESCE(date, \'\')').bind(tripId).all(),
            db.prepare('SELECT * FROM checklist_items WHERE trip_id = ? ORDER BY rowid').bind(tripId).all(),
            db.prepare('SELECT * FROM settlements WHERE trip_id = ? ORDER BY created_at DESC').bind(tripId).all(),
          ]);
          return json({ trip, people: people.results, expenses: expenses.results, plan: plan.results,
            places: places.results, bookings: bookings.results, checklist: checklist.results,
            settlements: settlements.results });
        }
        if (method === 'PATCH') {
          const fields = [], values = [];
          for (const [key, max] of [['name', 120], ['destination', 120], ['notes', 2000], ['cover_url', 1000]]) {
            if (key in body) { fields.push(`${key} = ?`); values.push(str(body[key], max)); }
          }
          if ('budget' in body) { fields.push('budget = ?'); values.push(Math.max(0, int(body.budget))); }
          for (const key of ['start_date', 'return_date']) {
            if (key in body) {
              if (!dateOk(body[key])) return err('তারিখ ঠিক নয়।');
              fields.push(`${key} = ?`); values.push(body[key] || null);
            }
          }
          if (!fields.length) return err('বদলানোর কিছু নেই।');
          fields.push("updated_at = datetime('now')");
          await db.prepare(`UPDATE trips SET ${fields.join(', ')} WHERE id = ? AND user_id = ?`)
            .bind(...values, tripId, user.id).run();
          return json({ trip: await ownTrip(db, user.id, tripId) });
        }
        if (method === 'DELETE') {
          await db.prepare('DELETE FROM trips WHERE id = ? AND user_id = ?').bind(tripId, user.id).run();
          return json({ ok: true });
        }
      }

      // child collections: /trips/:id/<collection>[/:itemId]
      const collection = seg[2], itemId = seg[3];
      const tables = {
        people: 'trip_people', expenses: 'expenses', plan: 'plan_items',
        places: 'trip_places', bookings: 'bookings', checklist: 'checklist_items',
        settlements: 'settlements',
      };
      const table = tables[collection];
      if (!table) return err('পাওয়া যায়নি।', 404);

      if (method === 'POST' && !itemId) {
        let row;
        if (collection === 'people') {
          const name = str(body.name, 60);
          if (!name) return err('নাম দিন।');
          row = { id: uid(), trip_id: tripId, name };
        } else if (collection === 'expenses') {
          const amount = int(body.amount);
          if (amount <= 0) return err('টাকার পরিমাণ দিন।');
          if (!dateOk(body.date) || !body.date) return err('তারিখ দিন।');
          const methodPay = ['cash', 'bkash', 'bank', 'card'].includes(body.method) ? body.method : 'cash';
          row = { id: uid(), trip_id: tripId, date: body.date, amount,
            category: str(body.category, 40) || 'অন্যান্য', description: str(body.description, 200),
            paid_by: str(body.paid_by, 60), method: methodPay,
            bkash_trxid: methodPay === 'bkash' ? str(body.bkash_trxid, 40) || null : null,
            bkash_number: methodPay === 'bkash' ? str(body.bkash_number, 20) || null : null };
        } else if (collection === 'plan') {
          const title = str(body.title, 200);
          if (!title) return err('Plan লিখুন।');
          row = { id: uid(), trip_id: tripId, day_label: str(body.day_label, 40) || 'First Day',
            day_index: Math.min(999, Math.max(1, int(body.day_index) || 1)),
            time_text: str(body.time_text, 40), title, note: str(body.note, 500) };
        } else if (collection === 'places') {
          const name = str(body.name, 120);
          if (!name) return err('জায়গার নাম দিন।');
          row = { id: uid(), trip_id: tripId, name, note: str(body.note, 500),
            day_label: body.day_label ? str(body.day_label, 40) : null };
        } else if (collection === 'bookings') {
          row = { id: uid(), trip_id: tripId, kind: str(body.kind, 40) || 'অন্যান্য',
            provider: str(body.provider, 120), date: dateOk(body.date) ? body.date || null : null,
            status: ['বুক হয়নি', 'অগ্রিম দেওয়া', 'পুরো পেমেন্ট'].includes(body.status) ? body.status : 'বুক হয়নি',
            total: Math.max(0, int(body.total)), paid: Math.max(0, int(body.paid)),
            booking_ref: str(body.booking_ref, 80), seat_room: str(body.seat_room, 80),
            phone: str(body.phone, 30), note: str(body.note, 500) };
        } else if (collection === 'checklist') {
          const text = str(body.text, 200);
          if (!text) return err('লিখুন।');
          row = { id: uid(), trip_id: tripId, text, done: 0 };
        } else if (collection === 'settlements') {
          const amount = int(body.amount);
          if (amount <= 0 || !str(body.from_name) || !str(body.to_name)) return err('কে কাকে কত দেবে লিখুন।');
          row = { id: uid(), trip_id: tripId, from_name: str(body.from_name, 60),
            to_name: str(body.to_name, 60), amount, done: body.done ? 1 : 0 };
        }
        const cols = Object.keys(row);
        await db.prepare(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`)
          .bind(...cols.map((c) => row[c])).run();
        return json({ item: row }, 201);
      }

      if (method === 'PATCH' && itemId) {
        const allowed = {
          people: ['name'], expenses: ['date', 'amount', 'category', 'description', 'paid_by', 'method', 'bkash_trxid', 'bkash_number'],
          plan: ['day_label', 'day_index', 'time_text', 'title', 'note'],
          places: ['name', 'note', 'day_label'],
          bookings: ['kind', 'provider', 'date', 'status', 'total', 'paid', 'booking_ref', 'seat_room', 'phone', 'note'],
          checklist: ['text', 'done'], settlements: ['done', 'amount'],
        }[collection];
        const fields = [], values = [];
        for (const key of allowed) {
          if (!(key in body)) continue;
          let v = body[key];
          if (['amount', 'total', 'paid', 'day_index'].includes(key)) v = Math.max(0, int(v));
          else if (key === 'done') v = v ? 1 : 0;
          else if (key === 'day_label' && collection === 'places') v = v ? str(v, 40) : null;
          else v = str(v, 500);
          fields.push(`${key} = ?`); values.push(v);
        }
        if (!fields.length) return err('বদলানোর কিছু নেই।');
        const res = await db.prepare(`UPDATE ${table} SET ${fields.join(', ')} WHERE id = ? AND trip_id = ?`)
          .bind(...values, itemId, tripId).run();
        if (!res.meta.changes) return err('পাওয়া যায়নি।', 404);
        return json({ ok: true });
      }

      if (method === 'DELETE' && itemId) {
        const res = await db.prepare(`DELETE FROM ${table} WHERE id = ? AND trip_id = ?`)
          .bind(itemId, tripId).run();
        if (!res.meta.changes) return err('পাওয়া যায়নি।', 404);
        return json({ ok: true });
      }
    }

    return err('পাওয়া যায়নি।', 404);
  } catch (e) {
    console.error(e);
    return err('Server-এ সমস্যা হয়েছে। আবার চেষ্টা করুন।', 500);
  }
}
