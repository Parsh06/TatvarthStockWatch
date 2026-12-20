'use strict';

const express = require('express');
const router = express.Router();
const { verifyToken } = require('../lib/authMiddleware');
const prefsStore = require('../lib/prefsStore');

const ALLOWED_PREF_KEYS = new Set([
  'telegramEnabled',
  'telegramChatId',
  'inAppEnabled',
  'pushEnabled',
  'frequency',
  'notifyWatchlist',
  'notifyAllAnnouncements',
  'notifyIpoAllotment',
  'notifyIpoClosing',
  'notifyFiiDii',
  'blockedCategories',
  'blockedSubcategories',
  'theme',
]);

function pickSafePrefs(input = {}) {
  const safe = {};
  if (!input || typeof input !== 'object' || Array.isArray(input)) return safe;
  for (const key of ALLOWED_PREF_KEYS) {
    if (Object.prototype.hasOwnProperty.call(input, key)) {
      safe[key] = input[key];
    }
  }
  return safe;
}

/**
 * GET /api/prefs
 * Get user preferences.
 */
router.get('/', verifyToken, async (req, res) => {
  try {
    const prefs = await prefsStore.getPrefs(req.uid);
    res.json(prefs);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

/**
 * POST /api/prefs
 * Save user preferences.
 */
router.post('/', verifyToken, async (req, res) => {
  try {
    const safePrefs = pickSafePrefs(req.body);
    const saved = await prefsStore.savePrefs(req.uid, safePrefs);
    res.json(saved);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

/**
 * PATCH /api/prefs
 * Partially update user preferences.
 */
router.patch('/', verifyToken, async (req, res) => {
  try {
    const existing = await prefsStore.getPrefs(req.uid);
    const safePrefs = pickSafePrefs(req.body);
    const updated = await prefsStore.savePrefs(req.uid, { ...existing, ...safePrefs });
    res.json(updated);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

module.exports = router;
