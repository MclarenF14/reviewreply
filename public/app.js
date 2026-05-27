/* app.js — ReviewReply dashboard client */

'use strict';

// ── State ─────────────────────────────────────────────────────────────────────
let state = {
  user:        null,
  planActive:  false,
  planLabel:   '',
  pendingCount: 0,
  postedMonth:  0,
  trialDaysLeft: 0,
  settings:    {},
  reviews:     [],
  filter:      'pending',
  contact:     { phone: '', venmo: '' },
};

// ── Boot ──────────────────────────────────────────────────────────────────────
(async function init() {
  try {
    await Promise.all([loadMe(), loadReviews()]);
    renderAll();
  } catch (err) {
    console.error('Init error:', err);
    toast('Failed to load dashboard', 'error');
  }

  // Handle URL params from OAuth redirect
  const params = new URLSearchParams(location.search);
  if (params.get('connected') === '1') {
    toast('Google Business connected! Generating drafts…', 'info');
    history.replaceState({}, '', '/app');
    // Poll for drafts appearing
    pollForDrafts();
  }
  if (params.get('error')) {
    const msg = {
      google_denied: 'Google connection was cancelled.',
      google_failed: 'Google connection failed. Check your OAuth credentials.',
      no_code:       'Google did not return an auth code.',
    }[params.get('error')] || 'Something went wrong.';
    toast(msg, 'error');
    history.replaceState({}, '', '/app');
  }
})();

// ── API helpers ───────────────────────────────────────────────────────────────
async function api(method, path, body) {
  const opts = { method, headers: {} };
  if (body) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
  const res = await fetch(path, opts);
  if (res.status === 401) { window.location.href = '/'; return; }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

// ── Data loaders ──────────────────────────────────────────────────────────────
async function loadMe() {
  const data = await api('GET', '/api/me');
  state.user         = data.user;
  state.planActive   = data.planActive;
  state.planLabel    = data.planLabel;
  state.pendingCount = data.pendingCount;
  state.postedMonth  = data.postedMonth;
  state.trialDaysLeft= data.trialDaysLeft;
  state.settings     = data.settings || {};
  state.contact      = data.contact  || {};
}

async function loadReviews() {
  const data = await api('GET', '/api/reviews');
  state.reviews = data.reviews || [];
}

// ── Render ────────────────────────────────────────────────────────────────────
function renderAll() {
  renderHeader();
  renderBanner();
  renderStats();
  renderToneTabs();
  renderReviews();
  renderGoogleStatus();
}

function renderHeader() {
  const biz = state.user?.business_name || state.user?.email?.split('@')[0] || '';
  document.getElementById('biz-name-header').textContent = biz;
}

function renderBanner() {
  const el = document.getElementById('trial-banner');
  const { user, planActive, trialDaysLeft, contact } = state;

  if (!user) return;

  if (planActive && user.plan_status === 'trial' && trialDaysLeft <= 3) {
    el.className = 'trial-banner trial';
    el.innerHTML = `⚠ Your free trial ends in <strong>${trialDaysLeft} day${trialDaysLeft !== 1 ? 's' : ''}</strong>. Enjoy ReviewReply? Reach out to keep access.`;
    el.classList.remove('hidden');
  } else if (!planActive) {
    el.className = 'trial-banner expired';
    let contactLine = '';
    if (contact.phone) contactLine += ` Text <strong>${contact.phone}</strong>`;
    if (contact.venmo) contactLine += ` or Venmo <strong>@${contact.venmo}</strong>`;
    el.innerHTML = `🔒 Your trial has ended.${contactLine} $29/mo to reactivate.`;
    el.classList.remove('hidden');
  } else {
    el.classList.add('hidden');
  }
}

function renderStats() {
  document.getElementById('stat-pending').textContent = state.pendingCount;
  document.getElementById('stat-posted').textContent  = state.postedMonth;
  document.getElementById('stat-plan').textContent    = state.planLabel;
}

function renderToneTabs() {
  const tone = state.user?.tone_preference || 'friendly';
  document.querySelectorAll('.tab-btn[data-tone]').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.tone === tone);
  });
}

function renderGoogleStatus() {
  const connected = !!state.user?.google_refresh_token;
  const statusEl  = document.getElementById('google-status');
  const iconEl    = document.getElementById('google-status-icon');
  const textEl    = document.getElementById('google-status-text');
  const connectBtn= document.getElementById('google-connect-btn');

  if (statusEl) {
    statusEl.className = `google-status ${connected ? 'connected' : 'disconnected'}`;
    iconEl.textContent  = connected ? '●' : '○';
    textEl.textContent  = connected
      ? `Connected — ${state.user.business_name || 'Google Business'}`
      : 'Not connected';
    if (connectBtn) connectBtn.textContent = connected ? '↻ Reconnect' : 'Connect Google Business →';
  }
}

function renderReviews() {
  const loading     = document.getElementById('loading-state');
  const connectCard = document.getElementById('connect-prompt');
  const filterBar   = document.getElementById('filter-bar');
  const listEl      = document.getElementById('review-list');
  const emptyEl     = document.getElementById('empty-state');
  const genNotice   = document.getElementById('generating-notice');

  loading.classList.add('hidden');

  const { user, reviews, filter, planActive } = state;
  const connected = user?.google_refresh_token;

  // Show connect prompt if no Google connection and no existing reviews
  if (!connected && reviews.length === 0) {
    connectCard.classList.remove('hidden');
    filterBar.classList.add('hidden');
    listEl.classList.add('hidden');
    emptyEl.classList.add('hidden');
    return;
  }

  connectCard.classList.add('hidden');

  // Check if any pending reviews have no draft (still generating)
  const stillGenerating = reviews.some(r => r.status === 'pending' && !r.draft_reply);
  genNotice.style.display = (stillGenerating && connected) ? 'flex' : 'none';

  // Filter
  let filtered = reviews;
  if (filter === 'pending')  filtered = reviews.filter(r => r.status === 'pending');
  if (filter === 'posted')   filtered = reviews.filter(r => r.status === 'posted');
  if (filter === 'skipped')  filtered = reviews.filter(r => r.status === 'skipped');

  filterBar.classList.remove('hidden');
  listEl.classList.remove('hidden');

  if (filtered.length === 0) {
    listEl.innerHTML = '';
    emptyEl.classList.remove('hidden');
    return;
  }

  emptyEl.classList.add('hidden');
  listEl.innerHTML = filtered.map(r => renderReviewCard(r, planActive)).join('');
}

function renderReviewCard(r, planActive) {
  const stars = renderStars(r.rating);
  const ratingBadge = ratingBadgeHtml(r.rating);
  const date  = r.review_date ? formatDate(r.review_date) : '';
  const text  = escHtml(r.review_text || '(No text — star rating only)');

  let draftSection = '';
  let actionsHtml  = '';

  if (r.status === 'posted') {
    draftSection = `
      <div class="draft-section">
        <div class="draft-header">
          <div class="draft-tag">Posted reply</div>
          <span class="status-chip posted">✓ Posted</span>
        </div>
        <div class="draft-reply-text">${escHtml(r.draft_reply || '')}</div>
      </div>`;
    actionsHtml = `<div class="review-actions"><span class="status-chip posted">✓ Published on Google</span></div>`;

  } else if (r.status === 'skipped') {
    actionsHtml = `<div class="review-actions">
      <span class="status-chip skipped">— Skipped</span>
      <button class="btn btn-ghost btn-sm" onclick="unskip(${r.id})">Undo skip</button>
    </div>`;

  } else {
    // Pending
    const hasDraft = !!r.draft_reply;
    if (hasDraft) {
      draftSection = `
        <div class="draft-section" id="draft-section-${r.id}">
          <div class="draft-header">
            <div class="draft-tag">✦ AI Draft</div>
            <button class="btn btn-ghost btn-sm" onclick="startEdit(${r.id})" style="font-size:12px">✎ Edit</button>
          </div>
          <div class="draft-reply-text" id="draft-text-${r.id}">${escHtml(r.draft_reply)}</div>
        </div>`;
    } else {
      draftSection = `
        <div class="draft-section" id="draft-section-${r.id}">
          <div class="draft-header">
            <div class="draft-tag">✦ AI Draft</div>
          </div>
          <div class="draft-reply-text" id="draft-text-${r.id}" style="color:var(--text-3)">
            Generating… <span class="spinner" style="width:14px;height:14px;vertical-align:middle"></span>
          </div>
        </div>`;
    }

    const disabled = !planActive || !hasDraft;
    actionsHtml = `<div class="review-actions">
      <button class="btn btn-success btn-sm" onclick="approveReview(${r.id})" ${disabled ? 'disabled' : ''}>
        ${!planActive ? '🔒 Upgrade to Post' : '✓ Approve &amp; Post'}
      </button>
      <button class="btn btn-ghost btn-sm" onclick="regenerateReply(${r.id})">↺ Regenerate</button>
      <button class="btn btn-ghost btn-sm" onclick="skipReview(${r.id})">— Skip</button>
    </div>`;
  }

  const cardClass = r.status !== 'pending' ? `review-card ${r.status}` : 'review-card';

  return `
    <div class="${cardClass}" id="card-${r.id}">
      <div class="review-card-top">
        <div class="review-meta">
          <div class="reviewer-name-wrap">
            <div class="name">${escHtml(r.reviewer_name || 'Anonymous')}</div>
            <div class="date">${date}</div>
          </div>
          <div class="rating-badge">${stars}${ratingBadge}</div>
        </div>
        <div class="review-body">"${text}"</div>
      </div>
      ${draftSection}
      ${actionsHtml}
    </div>`;
}

function renderStars(rating) {
  return `<div class="stars">${[1,2,3,4,5].map(i =>
    `<span class="star ${i <= rating ? 'filled' : 'empty'}">★</span>`
  ).join('')}</div>`;
}

function ratingBadgeHtml(rating) {
  const cls = rating >= 4 ? 'badge-success' : rating >= 3 ? 'badge-warning' : 'badge-danger';
  return `<span class="badge ${cls}">${rating}★</span>`;
}

// ── Actions ───────────────────────────────────────────────────────────────────

async function approveReview(id) {
  const btn = document.querySelector(`#card-${id} .btn-success`);
  if (btn) { btn.disabled = true; btn.textContent = 'Posting…'; }

  try {
    await api('POST', `/api/reviews/${id}/approve`);
    toast('Reply posted! ✓', 'success');
    await refreshReviews();
  } catch (err) {
    toast(err.message, 'error');
    if (btn) { btn.disabled = false; btn.textContent = '✓ Approve & Post'; }
  }
}

async function skipReview(id) {
  try {
    await api('POST', `/api/reviews/${id}/skip`);
    await refreshReviews();
  } catch (err) {
    toast(err.message, 'error');
  }
}

async function unskip(id) {
  try {
    await api('PUT', `/api/reviews/${id}/reply`, { reply: getReviewById(id)?.draft_reply || '' });
    // Reset status to pending by re-fetching (server marks skipped; we trick it back)
    // Actually use a direct status update approach — just refresh
    await refreshReviews();
  } catch (err) {
    toast(err.message, 'error');
  }
}

async function regenerateReply(id) {
  if (!state.planActive) { toast('Upgrade your plan to regenerate replies', 'error'); return; }

  const textEl = document.getElementById(`draft-text-${id}`);
  const oldText = textEl?.textContent;
  if (textEl) textEl.innerHTML = 'Generating… <span class="spinner" style="width:14px;height:14px;vertical-align:middle"></span>';

  try {
    const data = await api('POST', `/api/reviews/${id}/regenerate`);
    if (textEl) textEl.textContent = data.reply;
    // Update local state
    const r = getReviewById(id);
    if (r) r.draft_reply = data.reply;
  } catch (err) {
    toast(err.message, 'error');
    if (textEl) textEl.textContent = oldText || '';
  }
}

function startEdit(id) {
  const review = getReviewById(id);
  if (!review) return;

  const sectionEl = document.getElementById(`draft-section-${id}`);
  if (!sectionEl) return;

  sectionEl.innerHTML = `
    <div class="draft-header">
      <div class="draft-tag">✎ Editing</div>
    </div>
    <div class="draft-edit-area">
      <textarea class="input" id="edit-ta-${id}" rows="4">${escHtml(review.draft_reply || '')}</textarea>
    </div>
    <div style="display:flex;gap:8px;margin-top:10px">
      <button class="btn btn-primary btn-sm" onclick="saveEdit(${id})">Save</button>
      <button class="btn btn-ghost btn-sm" onclick="cancelEdit(${id})">Cancel</button>
    </div>`;
}

async function saveEdit(id) {
  const ta = document.getElementById(`edit-ta-${id}`);
  if (!ta) return;
  const reply = ta.value.trim();

  try {
    await api('PUT', `/api/reviews/${id}/reply`, { reply });
    const r = getReviewById(id);
    if (r) r.draft_reply = reply;
    // Re-render just this card
    const cardEl = document.getElementById(`card-${id}`);
    if (cardEl) {
      const newHtml = renderReviewCard(r, state.planActive);
      const temp = document.createElement('div');
      temp.innerHTML = newHtml;
      cardEl.replaceWith(temp.firstElementChild);
    }
    toast('Reply saved', 'success');
  } catch (err) {
    toast(err.message, 'error');
  }
}

function cancelEdit(id) {
  const review = getReviewById(id);
  if (!review) return;
  const sectionEl = document.getElementById(`draft-section-${id}`);
  if (!sectionEl) return;

  sectionEl.outerHTML = `
    <div class="draft-section" id="draft-section-${id}">
      <div class="draft-header">
        <div class="draft-tag">✦ AI Draft</div>
        <button class="btn btn-ghost btn-sm" onclick="startEdit(${id})" style="font-size:12px">✎ Edit</button>
      </div>
      <div class="draft-reply-text" id="draft-text-${id}">${escHtml(review.draft_reply || '')}</div>
    </div>`;
}

async function changeTone(btn) {
  const tone = btn.dataset.tone;
  if (tone === state.user?.tone_preference) return;

  document.querySelectorAll('.tab-btn[data-tone]').forEach(b => b.classList.remove('active'));
  btn.classList.add('active');

  if (!state.planActive) { toast('Upgrade your plan to change tone', 'error'); return; }

  try {
    await api('POST', '/api/reviews/regenerate-all', { tone });
    toast(`Tone set to ${tone} — regenerating drafts…`, 'info');
    if (state.user) state.user.tone_preference = tone;
    // Poll for updated drafts
    setTimeout(refreshReviews, 3000);
    setTimeout(refreshReviews, 7000);
    setTimeout(refreshReviews, 12000);
  } catch (err) {
    toast(err.message, 'error');
  }
}

async function syncReviews() {
  if (!state.user?.google_refresh_token) {
    toast('Connect your Google Business first', 'error');
    return;
  }
  const btn = document.getElementById('sync-btn');
  btn.disabled = true;
  btn.textContent = '↻ Syncing…';

  try {
    await api('POST', '/api/reviews/fetch');
    await refreshReviews();
    toast('Reviews synced ✓', 'success');
  } catch (err) {
    toast(err.message || 'Sync failed', 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = '↻ Sync reviews';
  }
}

async function refreshReviews() {
  await loadReviews();
  await loadMe();
  renderBanner();
  renderStats();
  renderReviews();
}

function setFilter(btn) {
  state.filter = btn.dataset.filter;
  document.querySelectorAll('.filter-btn').forEach(b => b.classList.remove('active'));
  btn.classList.add('active');
  renderReviews();
}

// ── Settings panel ────────────────────────────────────────────────────────────

function openSettings() {
  // Populate fields
  document.getElementById('s-biz-name').value           = state.user?.business_name || '';
  document.getElementById('s-custom-instructions').value = state.settings?.custom_instructions || '';
  document.getElementById('s-signature').value           = state.settings?.signature || '';
  document.getElementById('s-auto-post').checked         = !!state.settings?.auto_post_enabled;

  document.getElementById('settings-overlay').classList.remove('hidden');
  document.getElementById('settings-panel').classList.remove('hidden');
  renderGoogleStatus();
}

function closeSettings() {
  document.getElementById('settings-overlay').classList.add('hidden');
  document.getElementById('settings-panel').classList.add('hidden');
}

async function saveSettings() {
  const payload = {
    business_name:       document.getElementById('s-biz-name').value.trim(),
    custom_instructions: document.getElementById('s-custom-instructions').value.trim(),
    signature:           document.getElementById('s-signature').value.trim(),
    auto_post_enabled:   document.getElementById('s-auto-post').checked,
    tone:                state.user?.tone_preference || 'friendly',
  };

  try {
    await api('PUT', '/api/settings', payload);
    if (state.user) state.user.business_name = payload.business_name;
    state.settings = { ...state.settings, ...payload };
    renderHeader();
    renderGoogleStatus();
    closeSettings();
    toast('Settings saved ✓', 'success');
  } catch (err) {
    toast(err.message, 'error');
  }
}

async function logout() {
  await api('POST', '/api/auth/logout').catch(() => {});
  window.location.href = '/';
}

// ── Poll for drafts (after Google connect) ────────────────────────────────────
let pollCount = 0;
async function pollForDrafts() {
  if (pollCount++ > 10) return; // Give up after ~50s
  await loadReviews();
  renderReviews();

  const pendingNoDraft = state.reviews.some(r => r.status === 'pending' && !r.draft_reply);
  if (pendingNoDraft) setTimeout(pollForDrafts, 5000);
  else {
    toast('All drafts ready! ✓', 'success');
    await loadMe();
    renderStats();
    renderBanner();
  }
}

// ── Utilities ─────────────────────────────────────────────────────────────────

function getReviewById(id) {
  return state.reviews.find(r => r.id === id);
}

function escHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function formatDate(iso) {
  try {
    return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  } catch { return iso; }
}

// ── Toasts ────────────────────────────────────────────────────────────────────
function toast(msg, type = 'info') {
  const container = document.getElementById('toast-container');
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  el.textContent = msg;
  container.appendChild(el);
  setTimeout(() => el.remove(), 4000);
}
