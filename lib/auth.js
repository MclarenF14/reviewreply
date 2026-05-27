// lib/auth.js — session management, password hashing, plan gating
'use strict';

const crypto  = require('crypto');
const bcrypt  = require('bcryptjs');
const db      = require('./db');

// ── Cookies ──────────────────────────────────────────────────────────────────

function parseCookies(cookieHeader) {
  const cookies = {};
  if (!cookieHeader) return cookies;
  cookieHeader.split(';').forEach(part => {
    const [name, ...rest] = part.trim().split('=');
    if (name) cookies[name.trim()] = decodeURIComponent(rest.join('=').trim());
  });
  return cookies;
}

function setSessionCookie(res, sessionId) {
  const maxAge = 30 * 24 * 3600; // 30 days
  res.setHeader(
    'Set-Cookie',
    `session=${sessionId}; HttpOnly; SameSite=Lax; Max-Age=${maxAge}; Path=/`
  );
}

function clearSessionCookie(res) {
  res.setHeader('Set-Cookie', 'session=; HttpOnly; SameSite=Lax; Max-Age=0; Path=/');
}

// ── Passwords ─────────────────────────────────────────────────────────────────

async function hashPassword(password) {
  return bcrypt.hash(password, 12);
}

async function verifyPassword(password, hash) {
  return bcrypt.compare(password, hash);
}

// ── Sessions ──────────────────────────────────────────────────────────────────

function createSession(userId) {
  const sessionId  = crypto.randomBytes(32).toString('hex');
  const expiresAt  = new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString();
  db.createSession.run(sessionId, userId, expiresAt);
  return sessionId;
}

function getSessionUser(req) {
  const cookies   = parseCookies(req.headers.cookie);
  const sessionId = cookies['session'];
  if (!sessionId) return null;

  const session = db.getSession.get(sessionId);
  if (!session) return null;

  return db.getUserById.get(session.user_id) || null;
}

// ── Plan gating ───────────────────────────────────────────────────────────────

function isPlanActive(user) {
  const now = new Date();
  if (user.plan_status === 'active' && user.paid_until) {
    return new Date(user.paid_until) > now;
  }
  if (user.plan_status === 'trial' && user.trial_ends_at) {
    return new Date(user.trial_ends_at) > now;
  }
  return false;
}

function getTrialDaysLeft(user) {
  if (user.plan_status !== 'trial' || !user.trial_ends_at) return 0;
  const diff = new Date(user.trial_ends_at) - new Date();
  return Math.max(0, Math.ceil(diff / (1000 * 60 * 60 * 24)));
}

function getPaidUntilLabel(user) {
  if (user.plan_status === 'trial') {
    const days = getTrialDaysLeft(user);
    return days > 0 ? `Trial: ${days}d left` : 'Trial expired';
  }
  if (user.plan_status === 'active' && user.paid_until) {
    return `Paid until ${user.paid_until.slice(0, 10)}`;
  }
  return 'Inactive';
}

module.exports = {
  parseCookies,
  setSessionCookie,
  clearSessionCookie,
  hashPassword,
  verifyPassword,
  createSession,
  getSessionUser,
  isPlanActive,
  getTrialDaysLeft,
  getPaidUntilLabel,
};
