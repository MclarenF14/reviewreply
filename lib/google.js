// lib/google.js — Google OAuth 2.0 + Business Profile API wrapper
'use strict';

const GOOGLE_CLIENT_ID     = () => process.env.GOOGLE_CLIENT_ID;
const GOOGLE_CLIENT_SECRET = () => process.env.GOOGLE_CLIENT_SECRET;
const GOOGLE_REDIRECT_URI  = () => process.env.GOOGLE_REDIRECT_URI;

// ── OAuth ─────────────────────────────────────────────────────────────────────

/**
 * Build the Google OAuth consent URL.
 * Requests offline access so we get a refresh_token.
 */
function getAuthUrl(state) {
  const params = new URLSearchParams({
    client_id:     GOOGLE_CLIENT_ID(),
    redirect_uri:  GOOGLE_REDIRECT_URI(),
    response_type: 'code',
    scope:         'https://www.googleapis.com/auth/business.manage',
    access_type:   'offline',
    prompt:        'consent',
    state:         state || '',
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params}`;
}

/**
 * Exchange an authorization code for access + refresh tokens.
 */
async function exchangeCode(code) {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method:  'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body:    new URLSearchParams({
      code,
      client_id:     GOOGLE_CLIENT_ID(),
      client_secret: GOOGLE_CLIENT_SECRET(),
      redirect_uri:  GOOGLE_REDIRECT_URI(),
      grant_type:    'authorization_code',
    }).toString(),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`OAuth token exchange failed: ${text}`);
  }
  return res.json();
}

/**
 * Use a refresh token to obtain a fresh access token.
 */
async function refreshAccessToken(refreshToken) {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method:  'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body:    new URLSearchParams({
      refresh_token: refreshToken,
      client_id:     GOOGLE_CLIENT_ID(),
      client_secret: GOOGLE_CLIENT_SECRET(),
      grant_type:    'refresh_token',
    }).toString(),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Token refresh failed: ${text}`);
  }
  const data = await res.json();
  return data.access_token;
}

// ── Business Profile API ──────────────────────────────────────────────────────

/**
 * List Google Business accounts for the authenticated user.
 * Returns array of account objects with { name, accountName, ... }
 */
async function getAccounts(accessToken) {
  const res = await fetch(
    'https://mybusinessaccountmanagement.googleapis.com/v1/accounts',
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`getAccounts failed: ${text}`);
  }
  const data = await res.json();
  return data.accounts || [];
}

/**
 * List locations (business listings) under an account.
 * accountName is like "accounts/123456"
 */
async function getLocations(accessToken, accountName) {
  const url = `https://mybusinessbusinessinformation.googleapis.com/v1/${accountName}/locations?readMask=name,title,storefrontAddress`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`getLocations failed: ${text}`);
  }
  const data = await res.json();
  return data.locations || [];
}

/**
 * Fetch the last N reviews for a location.
 * locationName is like "accounts/123/locations/456"
 */
async function getReviews(accessToken, locationName, pageSize = 20) {
  const url = `https://mybusiness.googleapis.com/v4/${locationName}/reviews?pageSize=${pageSize}`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`getReviews failed: ${text}`);
  }
  const data = await res.json();
  return data.reviews || [];
}

/**
 * Post (or update) a reply to a Google review.
 * reviewName is like "accounts/123/locations/456/reviews/789"
 */
async function postReply(accessToken, reviewName, replyText) {
  const url = `https://mybusiness.googleapis.com/v4/${reviewName}/reply`;
  const res = await fetch(url, {
    method:  'PUT',
    headers: {
      Authorization:  `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ comment: replyText }),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`postReply failed: ${text}`);
  }
  return res.json();
}

// ── Helpers ───────────────────────────────────────────────────────────────────

/** Convert Google star rating string to integer 1-5 */
function starRatingToInt(starRating) {
  const map = { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5 };
  return map[starRating] || 3;
}

module.exports = {
  getAuthUrl,
  exchangeCode,
  refreshAccessToken,
  getAccounts,
  getLocations,
  getReviews,
  postReply,
  starRatingToInt,
};
