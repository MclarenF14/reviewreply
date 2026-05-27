// lib/db.js — SQLite database setup and all prepared queries
'use strict';

const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

const DATA_DIR = path.join(__dirname, '..', 'data');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

const db = new Database(path.join(DATA_DIR, 'reviewreply.db'));

// WAL mode for better concurrency
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// ── Schema ──────────────────────────────────────────────────────────────────

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    email               TEXT    UNIQUE NOT NULL,
    password_hash       TEXT    NOT NULL,
    google_refresh_token TEXT,
    business_name       TEXT,
    business_id         TEXT,
    account_id          TEXT,
    tone_preference     TEXT    DEFAULT 'friendly',
    plan_status         TEXT    DEFAULT 'trial',
    trial_ends_at       TEXT,
    paid_until          TEXT,
    created_at          TEXT    DEFAULT (datetime('now')),
    notes               TEXT
  );

  CREATE TABLE IF NOT EXISTS reviews (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id           INTEGER NOT NULL,
    google_review_id  TEXT    UNIQUE,
    reviewer_name     TEXT,
    rating            INTEGER,
    review_text       TEXT,
    review_date       TEXT,
    draft_reply       TEXT,
    status            TEXT DEFAULT 'pending',
    posted_at         TEXT,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS settings (
    user_id             INTEGER PRIMARY KEY,
    auto_post_enabled   INTEGER DEFAULT 0,
    signature           TEXT    DEFAULT '',
    custom_instructions TEXT    DEFAULT '',
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS sessions (
    id          TEXT    PRIMARY KEY,
    user_id     INTEGER NOT NULL,
    created_at  TEXT    DEFAULT (datetime('now')),
    expires_at  TEXT    NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS admin_log (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    action    TEXT    NOT NULL,
    user_id   INTEGER,
    notes     TEXT,
    timestamp TEXT    DEFAULT (datetime('now'))
  );
`);

// ── User queries ─────────────────────────────────────────────────────────────

const createUser = db.prepare(`
  INSERT INTO users (email, password_hash, plan_status, trial_ends_at)
  VALUES (?, ?, 'trial', datetime('now', '+7 days'))
`);

const getUserByEmail = db.prepare('SELECT * FROM users WHERE email = ?');
const getUserById    = db.prepare('SELECT * FROM users WHERE id = ?');

const updateUserGoogleTokens = db.prepare(`
  UPDATE users SET google_refresh_token = ?, business_id = ?, account_id = ? WHERE id = ?
`);

const updateUserBusinessName = db.prepare(`
  UPDATE users SET business_name = ? WHERE id = ?
`);

const updateUserTone = db.prepare(`
  UPDATE users SET tone_preference = ? WHERE id = ?
`);

const getAllUsers = db.prepare(`
  SELECT id, email, business_name, plan_status, trial_ends_at, paid_until, created_at, notes
  FROM users ORDER BY created_at DESC
`);

const extendUserPlan = db.prepare(`
  UPDATE users SET plan_status = 'active', paid_until = ? WHERE id = ?
`);

const markUserUnpaid = db.prepare(`
  UPDATE users SET plan_status = 'expired' WHERE id = ?
`);

const addUserNote = db.prepare(`
  UPDATE users SET notes = ? WHERE id = ?
`);

// ── Review queries ───────────────────────────────────────────────────────────

const createReview = db.prepare(`
  INSERT OR IGNORE INTO reviews
    (user_id, google_review_id, reviewer_name, rating, review_text, review_date, draft_reply, status)
  VALUES (?, ?, ?, ?, ?, ?, ?, 'pending')
`);

const updateDraftReply = db.prepare(`
  UPDATE reviews SET draft_reply = ? WHERE id = ? AND user_id = ?
`);

const updateReviewStatus = db.prepare(`
  UPDATE reviews SET status = ? WHERE id = ? AND user_id = ?
`);

const markReviewPosted = db.prepare(`
  UPDATE reviews SET status = 'posted', posted_at = datetime('now') WHERE id = ? AND user_id = ?
`);

const getReviewsByUserId = db.prepare(`
  SELECT * FROM reviews WHERE user_id = ? ORDER BY review_date DESC
`);

const getReviewById = db.prepare(`
  SELECT * FROM reviews WHERE id = ? AND user_id = ?
`);

const getPendingCount = db.prepare(`
  SELECT COUNT(*) as count FROM reviews WHERE user_id = ? AND status = 'pending'
`);

const getPostedThisMonth = db.prepare(`
  SELECT COUNT(*) as count FROM reviews
  WHERE user_id = ? AND status = 'posted'
    AND posted_at >= datetime('now', 'start of month')
`);

// ── Settings queries ─────────────────────────────────────────────────────────

const getSettings     = db.prepare('SELECT * FROM settings WHERE user_id = ?');
const createSettings  = db.prepare('INSERT OR IGNORE INTO settings (user_id) VALUES (?)');
const updateSettings  = db.prepare(`
  UPDATE settings
  SET auto_post_enabled = ?, signature = ?, custom_instructions = ?
  WHERE user_id = ?
`);

// ── Session queries ──────────────────────────────────────────────────────────

const createSession = db.prepare(`
  INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)
`);

const getSession = db.prepare(`
  SELECT * FROM sessions WHERE id = ? AND expires_at > datetime('now')
`);

const deleteSession        = db.prepare('DELETE FROM sessions WHERE id = ?');
const cleanExpiredSessions = db.prepare(`DELETE FROM sessions WHERE expires_at <= datetime('now')`);

// ── Admin log ────────────────────────────────────────────────────────────────

const logAdminAction = db.prepare(`
  INSERT INTO admin_log (action, user_id, notes) VALUES (?, ?, ?)
`);

const getAdminLog = db.prepare(`
  SELECT al.*, u.email FROM admin_log al
  LEFT JOIN users u ON al.user_id = u.id
  ORDER BY al.timestamp DESC LIMIT 100
`);

// ── Stats query ──────────────────────────────────────────────────────────────

const getUserStats = db.prepare(`
  SELECT
    COUNT(*) as total_users,
    SUM(CASE WHEN plan_status = 'active' THEN 1 ELSE 0 END) as active_users,
    SUM(CASE WHEN plan_status = 'trial'
              AND trial_ends_at > datetime('now') THEN 1 ELSE 0 END) as trial_users,
    SUM(CASE WHEN plan_status = 'expired' THEN 1 ELSE 0 END) as expired_users
  FROM users
`);

module.exports = {
  db,
  // users
  createUser,
  getUserByEmail,
  getUserById,
  updateUserGoogleTokens,
  updateUserBusinessName,
  updateUserTone,
  getAllUsers,
  extendUserPlan,
  markUserUnpaid,
  addUserNote,
  // reviews
  createReview,
  updateDraftReply,
  updateReviewStatus,
  markReviewPosted,
  getReviewsByUserId,
  getReviewById,
  getPendingCount,
  getPostedThisMonth,
  // settings
  getSettings,
  createSettings,
  updateSettings,
  // sessions
  createSession,
  getSession,
  deleteSession,
  cleanExpiredSessions,
  // admin
  logAdminAction,
  getAdminLog,
  getUserStats,
};
