// server.js — ReviewReply main HTTP server
'use strict';

const http   = require('http');
const fs     = require('fs');
const path   = require('path');
const crypto = require('crypto');

const db     = require('./lib/db');
const auth   = require('./lib/auth');
const google = require('./lib/google');
const claude = require('./lib/claude');

const PORT       = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');

// ── MIME types ────────────────────────────────────────────────────────────────

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css':  'text/css; charset=utf-8',
  '.js':   'application/javascript; charset=utf-8',
  '.json': 'application/json',
  '.png':  'image/png',
  '.jpg':  'image/jpeg',
  '.svg':  'image/svg+xml',
  '.ico':  'image/x-icon',
  '.webp': 'image/webp',
  '.woff2':'font/woff2',
};

// ── Helpers ───────────────────────────────────────────────────────────────────

async function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end',  () => {
      try {
        const raw = Buffer.concat(chunks).toString();
        resolve(raw ? JSON.parse(raw) : {});
      } catch { resolve({}); }
    });
    req.on('error', reject);
  });
}

function sendJSON(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(body);
}

function sendError(res, status, message) {
  sendJSON(res, status, { error: message });
}

function redirect(res, location) {
  res.writeHead(302, { Location: location });
  res.end();
}

function serveFile(res, filePath) {
  const ext  = path.extname(filePath);
  const mime = MIME[ext] || 'application/octet-stream';
  try {
    const buf = fs.readFileSync(filePath);
    res.writeHead(200, { 'Content-Type': mime });
    res.end(buf);
  } catch {
    res.writeHead(404);
    res.end('Not found');
  }
}

function sanitizeUser(user) {
  // eslint-disable-next-line no-unused-vars
  const { password_hash, google_refresh_token, ...safe } = user;
  return safe;
}

// ── Main dispatcher ───────────────────────────────────────────────────────────

async function handleRequest(req, res) {
  const url      = new URL(req.url, `http://localhost:${PORT}`);
  const pathname = url.pathname;
  const method   = req.method.toUpperCase();

  // Housekeeping: clean up expired sessions ~1% of requests
  if (Math.random() < 0.01) db.cleanExpiredSessions.run();

  try {
    // ── Admin routes ──────────────────────────────────────────────────────────
    if (pathname === '/admin' || pathname.startsWith('/admin/')) {
      return await handleAdmin(req, res, pathname, method);
    }

    // ── API routes ────────────────────────────────────────────────────────────
    if (pathname.startsWith('/api/')) {
      return await handleAPI(req, res, pathname, method, url);
    }

    // ── Static / page routes ──────────────────────────────────────────────────
    if (method !== 'GET') { res.writeHead(405); return res.end('Method Not Allowed'); }

    if (pathname === '/' || pathname === '/index.html') {
      return serveFile(res, path.join(PUBLIC_DIR, 'index.html'));
    }

    if (pathname === '/app' || pathname === '/app.html') {
      const user = auth.getSessionUser(req);
      if (!user) return redirect(res, '/?login=1');
      return serveFile(res, path.join(PUBLIC_DIR, 'app.html'));
    }

    // Serve anything else from /public
    const filePath = path.join(PUBLIC_DIR, pathname);
    if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
      return serveFile(res, filePath);
    }

    res.writeHead(404);
    res.end('Not found');

  } catch (err) {
    console.error(`[${method} ${pathname}]`, err.message);
    if (!res.headersSent) sendError(res, 500, 'Internal server error');
  }
}

// ── Admin handler ─────────────────────────────────────────────────────────────

async function handleAdmin(req, res, pathname, method) {
  const ADMIN_PW = process.env.ADMIN_PASSWORD;
  if (!ADMIN_PW) return sendError(res, 500, 'ADMIN_PASSWORD not configured');

  // Serve admin HTML (page handles its own password gate UI)
  if (pathname === '/admin' && method === 'GET') {
    return serveFile(res, path.join(PUBLIC_DIR, 'admin.html'));
  }

  // Admin login — POST /admin/login
  if (pathname === '/admin/login' && method === 'POST') {
    const body = await readBody(req);
    if (body.password === ADMIN_PW) {
      res.setHeader('Set-Cookie',
        `admin_auth=${encodeURIComponent(ADMIN_PW)}; HttpOnly; SameSite=Lax; Max-Age=${8 * 3600}; Path=/admin`);
      return sendJSON(res, 200, { ok: true });
    }
    return sendError(res, 401, 'Wrong password');
  }

  // All other admin API calls — verify cookie
  const cookies   = auth.parseCookies(req.headers.cookie);
  const adminAuth = decodeURIComponent(cookies['admin_auth'] || '');
  if (adminAuth !== ADMIN_PW) return sendError(res, 401, 'Unauthorized');

  // GET /admin/api/users
  if (pathname === '/admin/api/users' && method === 'GET') {
    const users = db.getAllUsers.all();
    const stats = db.getUserStats.get();
    return sendJSON(res, 200, { users, stats });
  }

  // GET /admin/api/log
  if (pathname === '/admin/api/log' && method === 'GET') {
    const log = db.getAdminLog.all();
    return sendJSON(res, 200, { log });
  }

  // POST /admin/api/users/:id/extend
  const extendMatch = pathname.match(/^\/admin\/api\/users\/(\d+)\/extend$/);
  if (extendMatch && method === 'POST') {
    const userId = parseInt(extendMatch[1], 10);
    const body   = await readBody(req);
    const months = parseInt(body.months, 10) || 1;

    const user = db.getUserById.get(userId);
    if (!user) return sendError(res, 404, 'User not found');

    const base = (user.paid_until && new Date(user.paid_until) > new Date())
      ? new Date(user.paid_until)
      : new Date();
    base.setMonth(base.getMonth() + months);
    const newDate = base.toISOString().slice(0, 10);

    db.extendUserPlan.run(newDate, userId);
    db.logAdminAction.run(`extend_${months}mo`, userId, `Extended plan to ${newDate}`);
    return sendJSON(res, 200, { ok: true, paid_until: newDate });
  }

  // POST /admin/api/users/:id/mark-unpaid
  const unpaidMatch = pathname.match(/^\/admin\/api\/users\/(\d+)\/mark-unpaid$/);
  if (unpaidMatch && method === 'POST') {
    const userId = parseInt(unpaidMatch[1], 10);
    db.markUserUnpaid.run(userId);
    db.logAdminAction.run('mark_unpaid', userId, null);
    return sendJSON(res, 200, { ok: true });
  }

  // POST /admin/api/users/:id/note
  const noteMatch = pathname.match(/^\/admin\/api\/users\/(\d+)\/note$/);
  if (noteMatch && method === 'POST') {
    const userId = parseInt(noteMatch[1], 10);
    const body   = await readBody(req);
    db.addUserNote.run(body.note || '', userId);
    db.logAdminAction.run('add_note', userId, body.note);
    return sendJSON(res, 200, { ok: true });
  }

  sendError(res, 404, 'Admin route not found');
}

// ── API handler ───────────────────────────────────────────────────────────────

async function handleAPI(req, res, pathname, method, url) {
  // ── Public auth routes (no session required) ──────────────────────────────

  // POST /api/auth/signup
  if (pathname === '/api/auth/signup' && method === 'POST') {
    const { email, password } = await readBody(req);
    if (!email || !password)        return sendError(res, 400, 'Email and password are required');
    if (password.length < 8)        return sendError(res, 400, 'Password must be at least 8 characters');
    if (!email.includes('@'))       return sendError(res, 400, 'Invalid email address');

    if (db.getUserByEmail.get(email.toLowerCase())) {
      return sendError(res, 409, 'An account with that email already exists');
    }

    const passwordHash = await auth.hashPassword(password);
    const result       = db.createUser.run(email.toLowerCase(), passwordHash);
    const userId       = result.lastInsertRowid;
    db.createSettings.run(userId);

    const sessionId = auth.createSession(userId);
    auth.setSessionCookie(res, sessionId);

    return sendJSON(res, 201, { user: sanitizeUser(db.getUserById.get(userId)) });
  }

  // POST /api/auth/login
  if (pathname === '/api/auth/login' && method === 'POST') {
    const { email, password } = await readBody(req);
    if (!email || !password) return sendError(res, 400, 'Email and password are required');

    const user = db.getUserByEmail.get(email.toLowerCase());
    if (!user) return sendError(res, 401, 'Invalid email or password');

    const valid = await auth.verifyPassword(password, user.password_hash);
    if (!valid) return sendError(res, 401, 'Invalid email or password');

    const sessionId = auth.createSession(user.id);
    auth.setSessionCookie(res, sessionId);
    return sendJSON(res, 200, { user: sanitizeUser(user) });
  }

  // POST /api/auth/logout
  if (pathname === '/api/auth/logout' && method === 'POST') {
    const cookies = auth.parseCookies(req.headers.cookie);
    if (cookies['session']) db.deleteSession.run(cookies['session']);
    auth.clearSessionCookie(res);
    return sendJSON(res, 200, { ok: true });
  }

  // GET /api/auth/google — start OAuth redirect
  if (pathname === '/api/auth/google' && method === 'GET') {
    const user = auth.getSessionUser(req);
    if (!user) return sendError(res, 401, 'Not authenticated');

    const state = crypto.randomBytes(16).toString('hex');
    res.setHeader('Set-Cookie',
      `oauth_state=${state}; HttpOnly; SameSite=Lax; Max-Age=600; Path=/`);
    return redirect(res, google.getAuthUrl(state));
  }

  // GET /api/auth/google/callback
  if (pathname === '/api/auth/google/callback' && method === 'GET') {
    const user = auth.getSessionUser(req);
    if (!user) return redirect(res, '/?login=1');

    const code  = url.searchParams.get('code');
    const oErr  = url.searchParams.get('error');

    if (oErr || !code) return redirect(res, '/app?error=google_denied');

    try {
      const tokens   = await google.exchangeCode(code);
      const accounts = await google.getAccounts(tokens.access_token);

      let accountId    = null;
      let businessId   = null;
      let businessName = null;

      if (accounts.length > 0) {
        const acct = accounts[0];
        accountId  = acct.name; // "accounts/12345"

        try {
          const locations = await google.getLocations(tokens.access_token, acct.name);
          if (locations.length > 0) {
            businessId   = locations[0].name; // "accounts/12345/locations/67890"
            businessName = locations[0].title || null;
          }
        } catch (locErr) {
          console.warn('Could not fetch locations:', locErr.message);
        }
      }

      db.updateUserGoogleTokens.run(tokens.refresh_token, businessId, accountId, user.id);
      if (businessName) db.updateUserBusinessName.run(businessName, user.id);

      // Fetch and generate reviews async (don't block redirect)
      if (businessId && tokens.access_token) {
        fetchAndDraftReviews(user.id, tokens.access_token, businessId).catch(console.error);
      }

      return redirect(res, '/app?connected=1');
    } catch (err) {
      console.error('Google OAuth error:', err.message);
      return redirect(res, '/app?error=google_failed');
    }
  }

  // ── Protected routes (session required) ───────────────────────────────────

  const user = auth.getSessionUser(req);
  if (!user) return sendError(res, 401, 'Not authenticated');

  // GET /api/me
  if (pathname === '/api/me' && method === 'GET') {
    const settings       = db.getSettings.get(user.id) || {};
    const pendingCount   = (db.getPendingCount.get(user.id) || {}).count || 0;
    const postedMonth    = (db.getPostedThisMonth.get(user.id) || {}).count || 0;
    const planActive     = auth.isPlanActive(user);
    const trialDaysLeft  = auth.getTrialDaysLeft(user);

    return sendJSON(res, 200, {
      user:          sanitizeUser(user),
      planActive,
      trialDaysLeft,
      planLabel:     auth.getPaidUntilLabel(user),
      pendingCount,
      postedMonth,
      settings,
      contact: {
        phone:  process.env.MY_CONTACT_PHONE  || '',
        venmo:  process.env.MY_VENMO_HANDLE   || '',
      },
    });
  }

  // GET /api/reviews
  if (pathname === '/api/reviews' && method === 'GET') {
    const reviews = db.getReviewsByUserId.all(user.id);
    return sendJSON(res, 200, { reviews });
  }

  // POST /api/reviews/fetch — pull latest from Google
  if (pathname === '/api/reviews/fetch' && method === 'POST') {
    if (!auth.isPlanActive(user)) return sendError(res, 403, 'Plan expired');
    if (!user.google_refresh_token) return sendError(res, 400, 'Google Business not connected');

    try {
      const accessToken = await google.refreshAccessToken(user.google_refresh_token);
      const fresh       = db.getUserById.get(user.id);
      await fetchAndDraftReviews(fresh.id, accessToken, fresh.business_id);
      const reviews = db.getReviewsByUserId.all(user.id);
      return sendJSON(res, 200, { reviews });
    } catch (err) {
      console.error('Review fetch error:', err.message);
      return sendError(res, 500, 'Failed to fetch reviews from Google');
    }
  }

  // POST /api/reviews/regenerate-all — regenerate all pending with new tone
  if (pathname === '/api/reviews/regenerate-all' && method === 'POST') {
    if (!auth.isPlanActive(user)) return sendError(res, 403, 'Plan expired');
    const body = await readBody(req);
    if (body.tone) db.updateUserTone.run(body.tone, user.id);

    const fresh   = db.getUserById.get(user.id);
    const pending = db.getReviewsByUserId.all(user.id).filter(r => r.status === 'pending');
    const settings = db.getSettings.get(user.id) || {};

    // Fire and forget — client will poll
    regenerateAll(pending, fresh, settings).catch(console.error);
    return sendJSON(res, 202, { ok: true, count: pending.length });
  }

  // POST /api/reviews/:id/regenerate — single review
  const regenMatch = pathname.match(/^\/api\/reviews\/(\d+)\/regenerate$/);
  if (regenMatch && method === 'POST') {
    if (!auth.isPlanActive(user)) return sendError(res, 403, 'Plan expired');
    const reviewId = parseInt(regenMatch[1], 10);
    const review   = db.getReviewById.get(reviewId, user.id);
    if (!review) return sendError(res, 404, 'Review not found');

    const fresh    = db.getUserById.get(user.id);
    const settings = db.getSettings.get(user.id) || {};

    try {
      const reply = await claude.generateReply({
        businessName:       fresh.business_name || 'Our Business',
        tone:               fresh.tone_preference || 'friendly',
        customInstructions: settings.custom_instructions,
        reviewerName:       review.reviewer_name,
        rating:             review.rating,
        reviewText:         review.review_text,
      });
      db.updateDraftReply.run(reply, reviewId, user.id);
      return sendJSON(res, 200, { reply });
    } catch (err) {
      console.error('Regenerate error:', err.message);
      return sendError(res, 500, 'Failed to generate reply');
    }
  }

  // PUT /api/reviews/:id/reply — save edited draft
  const replyMatch = pathname.match(/^\/api\/reviews\/(\d+)\/reply$/);
  if (replyMatch && method === 'PUT') {
    const reviewId = parseInt(replyMatch[1], 10);
    const body     = await readBody(req);
    if (!db.getReviewById.get(reviewId, user.id)) return sendError(res, 404, 'Review not found');
    db.updateDraftReply.run(body.reply || '', reviewId, user.id);
    return sendJSON(res, 200, { ok: true });
  }

  // POST /api/reviews/:id/approve — approve + post to Google
  const approveMatch = pathname.match(/^\/api\/reviews\/(\d+)\/approve$/);
  if (approveMatch && method === 'POST') {
    if (!auth.isPlanActive(user)) return sendError(res, 403, 'Plan expired — please renew to post replies');
    const reviewId = parseInt(approveMatch[1], 10);
    const review   = db.getReviewById.get(reviewId, user.id);
    if (!review)               return sendError(res, 404, 'Review not found');
    if (!review.draft_reply)   return sendError(res, 400, 'No draft reply to post');

    // Seed/demo reviews have no google_review_id — mark posted locally
    if (!review.google_review_id || !user.google_refresh_token) {
      db.markReviewPosted.run(reviewId, user.id);
      return sendJSON(res, 200, { ok: true, demo: true });
    }

    try {
      const accessToken = await google.refreshAccessToken(user.google_refresh_token);
      await google.postReply(accessToken, review.google_review_id, review.draft_reply);
      db.markReviewPosted.run(reviewId, user.id);
      return sendJSON(res, 200, { ok: true });
    } catch (err) {
      console.error('postReply error:', err.message);
      return sendError(res, 500, 'Failed to post reply to Google: ' + err.message);
    }
  }

  // POST /api/reviews/:id/skip
  const skipMatch = pathname.match(/^\/api\/reviews\/(\d+)\/skip$/);
  if (skipMatch && method === 'POST') {
    const reviewId = parseInt(skipMatch[1], 10);
    if (!db.getReviewById.get(reviewId, user.id)) return sendError(res, 404, 'Review not found');
    db.updateReviewStatus.run('skipped', reviewId, user.id);
    return sendJSON(res, 200, { ok: true });
  }

  // GET /api/settings
  if (pathname === '/api/settings' && method === 'GET') {
    let settings = db.getSettings.get(user.id);
    if (!settings) { db.createSettings.run(user.id); settings = db.getSettings.get(user.id); }
    return sendJSON(res, 200, { settings });
  }

  // PUT /api/settings
  if (pathname === '/api/settings' && method === 'PUT') {
    const body = await readBody(req);
    let settings = db.getSettings.get(user.id);
    if (!settings) db.createSettings.run(user.id);

    db.updateSettings.run(
      body.auto_post_enabled ? 1 : 0,
      body.signature         || '',
      body.custom_instructions || '',
      user.id
    );
    if (body.tone)          db.updateUserTone.run(body.tone, user.id);
    if (body.business_name) db.updateUserBusinessName.run(body.business_name, user.id);
    return sendJSON(res, 200, { ok: true });
  }

  sendError(res, 404, 'API route not found');
}

// ── Background workers ────────────────────────────────────────────────────────

/**
 * Fetch reviews from Google, store them, then generate AI drafts
 * for any that don't have one yet.
 */
async function fetchAndDraftReviews(userId, accessToken, locationName) {
  if (!locationName) return;

  let googleReviews = [];
  try {
    googleReviews = await google.getReviews(accessToken, locationName, 20);
  } catch (err) {
    console.error('getReviews error:', err.message);
    return;
  }

  for (const r of googleReviews) {
    const rating = google.starRatingToInt(r.starRating);
    db.createReview.run(
      userId,
      r.name,                                          // google_review_id
      r.reviewer?.displayName || 'Anonymous',
      rating,
      r.comment || '',
      r.createTime ? new Date(r.createTime).toISOString() : new Date().toISOString(),
      null                                             // draft_reply
    );
  }

  // Generate drafts for pending reviews that still have none
  const fresh    = db.getUserById.get(userId);
  const settings = db.getSettings.get(userId) || {};
  const pending  = db.getReviewsByUserId.all(userId).filter(r => !r.draft_reply && r.status === 'pending');

  await regenerateAll(pending, fresh, settings);
}

/** Generate drafts for a list of reviews — tolerates individual failures */
async function regenerateAll(reviews, user, settings) {
  for (const review of reviews) {
    try {
      const reply = await claude.generateReply({
        businessName:       user.business_name || 'Our Business',
        tone:               user.tone_preference || 'friendly',
        customInstructions: settings.custom_instructions,
        reviewerName:       review.reviewer_name,
        rating:             review.rating,
        reviewText:         review.review_text,
      });
      db.updateDraftReply.run(reply, review.id, user.id);
    } catch (err) {
      console.error(`Draft generation failed for review ${review.id}:`, err.message);
    }
  }
}

// ── Start ─────────────────────────────────────────────────────────────────────

const server = http.createServer(handleRequest);

server.listen(PORT, () => {
  console.log(`\n🚀  ReviewReply is running`);
  console.log(`   App:   http://localhost:${PORT}`);
  console.log(`   Admin: http://localhost:${PORT}/admin\n`);
});
