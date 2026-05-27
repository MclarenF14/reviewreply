// seed.js — Create test data so the dashboard works immediately
// Usage: node seed.js
'use strict';

const bcrypt = require('bcryptjs');
const db     = require('./lib/db');

console.log('🌱 Seeding ReviewReply database…\n');

// ── Create demo user ─────────────────────────────────────────────────────────
const EMAIL    = 'demo@reviewreply.app';
const PASSWORD = 'demo1234';
const BUSINESS = 'The Grind Coffee Bar';

let userId;

const existing = db.getUserByEmail.get(EMAIL);
if (existing) {
  console.log(`✓ User already exists: ${EMAIL}`);
  userId = existing.id;
} else {
  const hash   = bcrypt.hashSync(PASSWORD, 12);
  const result = db.createUser.run(EMAIL, hash);
  userId = result.lastInsertRowid;

  db.updateUserBusinessName.run(BUSINESS, userId);
  db.createSettings.run(userId);

  console.log(`✓ Created user: ${EMAIL} / ${PASSWORD}`);
}

// ── Sample reviews ────────────────────────────────────────────────────────────
const reviews = [
  {
    reviewer_name: 'Sarah M.',
    rating: 5,
    review_text: 'Best espresso in the city! The baristas always remember my order. Been coming here for 2 years and the quality has never slipped. Highly recommend the oat milk latte.',
    review_date: daysAgo(2),
    draft_reply: 'Sarah, two years of loyalty — that means everything to us! Your oat milk latte will always be ready with a smile. We can\'t wait to see you tomorrow ☕',
    status: 'pending',
  },
  {
    reviewer_name: 'James K.',
    rating: 5,
    review_text: 'Great atmosphere for working. Fast wifi, quiet enough to focus, and the cold brew is exceptional. Staff is super friendly and never rushes you out.',
    review_date: daysAgo(4),
    draft_reply: 'James, we love having you as our resident remote worker! Great wifi + great cold brew is a combo we take seriously. Your table\'s always open — see you soon.',
    status: 'pending',
  },
  {
    reviewer_name: 'Maria L.',
    rating: 4,
    review_text: 'Good coffee but the wait was a bit long on Saturday morning. Understandable given how busy it was. The pastries are fresh and absolutely delicious though!',
    review_date: daysAgo(6),
    draft_reply: 'Maria, so sorry about the Saturday wait — weekends here get wonderfully chaotic! Those pastries are baked fresh daily. We\'re adding staff soon. Come back and we\'ll make it smoother!',
    status: 'pending',
  },
  {
    reviewer_name: 'Tom B.',
    rating: 3,
    review_text: 'Coffee is okay. Nothing special. The place gets too crowded and noisy. Hard to find a seat most days. Price is also on the higher end for what you get.',
    review_date: daysAgo(8),
    draft_reply: 'Tom, thanks for the honest feedback — we hear you on the crowding. We\'re adding more seating next month. As for value, we\'d love a chance to impress you. Come back and the next one\'s on us.',
    status: 'pending',
  },
  {
    reviewer_name: 'Rachel D.',
    rating: 2,
    review_text: 'Ordered a cortado and got something that tasted nothing like one. When I mentioned it the barista was dismissive. This used to be my favorite spot. Won\'t be coming back.',
    review_date: daysAgo(10),
    draft_reply: 'Rachel, I\'m genuinely sorry — that\'s not who we are. A dismissive response is never acceptable and the wrong drink makes it worse. Please reach out directly so I can personally make this right.',
    status: 'pending',
  },
  {
    reviewer_name: 'Michael O.',
    rating: 5,
    review_text: 'This place is my office away from office. The team here knows me by name and my drink is ready before I even reach the counter. Incredible service every single time.',
    review_date: daysAgo(12),
    draft_reply: 'Michael, having your drink ready before you reach the counter — that\'s the dream! You inspire us daily. Can\'t wait to see you tomorrow. The usual will be waiting.',
    status: 'approved',
  },
  {
    reviewer_name: 'Priya S.',
    rating: 5,
    review_text: 'The seasonal drinks menu is always creative and interesting. Currently obsessed with the lavender honey latte. Love that you support local suppliers too.',
    review_date: daysAgo(15),
    draft_reply: 'Priya, the lavender honey latte has a fan club and you\'re definitely president! Our local sourcing partnership means so much. Excited to reveal what\'s coming next season — you\'ll love it.',
    status: 'posted',
  },
  {
    reviewer_name: 'Chris W.',
    rating: 4,
    review_text: 'Solid neighborhood coffee shop. The matcha is well made. Sometimes hard to find a spot on busy mornings but overall a great local spot to have around.',
    review_date: daysAgo(18),
    draft_reply: 'Chris, a well-crafted matcha is a point of pride here! We\'re expanding the seating area next month — more room for the morning crowd. Thanks for being part of the neighborhood!',
    status: 'pending',
  },
  {
    reviewer_name: 'Aisha N.',
    rating: 5,
    review_text: 'Came in stressed before a big meeting. The team picked up on it, made me my drink perfectly, cracked a little joke and I left smiling. This is a special place.',
    review_date: daysAgo(20),
    draft_reply: 'Aisha, you just made our whole week! The little moments like that are why we\'re here. Hope the meeting went brilliantly. We\'ll be ready with your drink whenever you need a boost.',
    status: 'pending',
  },
  {
    reviewer_name: 'Derek F.',
    rating: 1,
    review_text: 'Found a hair in my latte. No apology offered when I pointed it out. Extremely disappointed. Health standards should be non-negotiable.',
    review_date: daysAgo(25),
    draft_reply: 'Derek, I\'m deeply sorry — this is unacceptable and I want to understand exactly what happened. Our hygiene standards are a priority and we clearly failed you. Please contact me directly so I can make this right.',
    status: 'skipped',
  },
];

let created = 0;
for (const r of reviews) {
  const fakeGoogleId = null; // No real Google ID for seed data — approval posts locally
  const result = db.createReview.run(
    userId,
    fakeGoogleId,
    r.reviewer_name,
    r.rating,
    r.review_text,
    r.review_date,
    r.draft_reply
  );

  if (result.changes > 0) {
    // Set the correct status
    if (r.status !== 'pending') {
      db.updateReviewStatus.run(r.status, result.lastInsertRowid, userId);
    }
    if (r.status === 'posted') {
      db.markReviewPosted.run(result.lastInsertRowid, userId);
    }
    created++;
  }
}

console.log(`✓ Created ${created} review(s) (skipped duplicates)`);

// ── Summary ───────────────────────────────────────────────────────────────────
console.log(`
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 Seed complete!

 Login:    http://localhost:3000
 Email:    ${EMAIL}
 Password: ${PASSWORD}
 Admin:    http://localhost:3000/admin

 The dashboard will show 10 reviews with
 AI-drafted replies already generated.
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
`);

function daysAgo(n) {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return d.toISOString();
}
