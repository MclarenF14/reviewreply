// lib/claude.js — Claude API wrapper for generating review replies
'use strict';

const Anthropic = require('@anthropic-ai/sdk');

// Lazy init so the key is read at call time, not import time
let _client = null;
function getClient() {
  if (!_client) _client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  return _client;
}

const TONE_DESCRIPTIONS = {
  friendly:     'warm, approachable, and conversational — like a friend who runs this business',
  professional: 'polished, courteous, and business-appropriate — confident and respectful',
  funny:        'light-hearted and witty, with a touch of humor — still genuine and sincere',
  custom:       'follow the custom instructions provided in the additional instructions section',
};

/**
 * Generate a single review reply.
 *
 * @param {object} opts
 * @param {string}  opts.businessName
 * @param {string}  [opts.businessType]
 * @param {string}  opts.tone             — friendly | professional | funny | custom
 * @param {string}  [opts.customInstructions]
 * @param {string}  opts.reviewerName
 * @param {number}  opts.rating           — 1–5
 * @param {string}  opts.reviewText
 * @returns {Promise<string>}
 */
async function generateReply({
  businessName,
  businessType,
  tone = 'friendly',
  customInstructions,
  reviewerName,
  rating,
  reviewText,
}) {
  const toneDesc   = TONE_DESCRIPTIONS[tone] || TONE_DESCRIPTIONS.friendly;
  const isNegative = rating <= 3;
  const firstName  = (reviewerName || 'there').split(' ')[0];

  const systemPrompt = [
    `You are a review response writer for ${businessName}${businessType ? `, a ${businessType}` : ''}.`,
    '',
    `Writing tone: ${toneDesc}`,
    '',
    customInstructions ? `Additional instructions: ${customInstructions}` : '',
    '',
    'Rules (strictly follow all):',
    '- Reply must be UNDER 50 words — count carefully',
    `- Address the reviewer by their first name: "${firstName}"`,
    '- Thank them genuinely, referencing something specific from their review',
    '- Write in first person as the business owner',
    '- NEVER use "valued customer" or "we appreciate your feedback"',
    '- Sound human, not like a template',
    isNegative ? [
      '',
      'This is a negative review. Also:',
      '- Apologize specifically for what went wrong',
      '- Invite them to reach out directly to resolve it',
      '- Show genuine accountability, no excuses',
    ].join('\n') : '',
    '',
    'Output ONLY the reply text. No quotation marks around it.',
  ].filter(Boolean).join('\n');

  const userPrompt = `Write a reply to this ${rating}-star Google review from ${reviewerName}:\n\n"${reviewText || '(No text — star rating only)'}"`;

  const message = await getClient().messages.create({
    model:      'claude-sonnet-4-5',
    max_tokens: 200,
    system:     systemPrompt,
    messages:   [{ role: 'user', content: userPrompt }],
  });

  return message.content[0].text.trim();
}

/**
 * Generate replies for multiple reviews concurrently.
 * Returns array of { reviewId, reply, error } objects.
 */
async function generateReplies(reviews, businessInfo) {
  const results = await Promise.allSettled(
    reviews.map(r => generateReply({ ...businessInfo, ...r }))
  );
  return results.map((result, i) => ({
    reviewId: reviews[i].id,
    reply:    result.status === 'fulfilled'
                ? result.value
                : 'Unable to generate reply — please try again.',
    error:    result.status === 'rejected' ? result.reason?.message : null,
  }));
}

module.exports = { generateReply, generateReplies };
