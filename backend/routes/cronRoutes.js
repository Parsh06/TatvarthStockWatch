'use strict';

const express = require('express');
const crypto = require('crypto');
const router = express.Router();
const { runGlobalCronTick, runManualIpoClosingTick } = require('../services/cronService');

function safeSecretMatch(provided, expected) {
  if (!provided || !expected || typeof provided !== 'string' || typeof expected !== 'string') {
    return false;
  }
  const bufA = Buffer.from(provided);
  const bufB = Buffer.from(expected);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function verifyCronSecret(req, res, next) {
  // Never trust client-supplied x-vercel-cron headers; always enforce cryptographic CRON_SECRET verification
  const authHeader = String(req.headers.authorization || '');
  const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const querySecret = typeof req.query.secret === 'string' ? req.query.secret.trim() : '';
  const providedSecret = bearerToken || querySecret;

  if (!process.env.CRON_SECRET || !safeSecretMatch(providedSecret, process.env.CRON_SECRET)) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  next();
}

/**
 * ALL /api/cron/trigger
 * Global cronjob trigger (every 5 minutes via cron-job.org or Vercel cron).
 */
router.all('/trigger', verifyCronSecret, async (req, res) => {
  try {
    const force = req.query.force === 'true' || req.query.force === '1';
    const result = await runGlobalCronTick({ force });
    res.json(result);
  } catch (err) {
    console.error('[CronRoute /trigger] Error:', err);
    res.status(500).json({ error: err.message });
  }
});

/**
 * ALL /api/cron/ipo-closing
 * Manual trigger for testing IPO closing queue ticks.
 */
router.all('/ipo-closing', verifyCronSecret, async (req, res) => {
  const t0 = Date.now();
  try {
    const stats = await runManualIpoClosingTick(true);
    res.json({ success: true, durationMs: Date.now() - t0, tick: stats });
  } catch (err) {
    console.error('[CronRoute /ipo-closing] Error:', err);
    res.status(500).json({ error: err.message, durationMs: Date.now() - t0 });
  }
});

/**
 * ALL /api/cron/fiidii-sync
 * Dedicated trigger for evening FII/DII institutional cash flow sync and broadcast verification.
 */
router.all('/fiidii-sync', verifyCronSecret, async (req, res) => {
  const t0 = Date.now();
  try {
    const force = req.query.force === 'true' || req.query.force === '1';
    const forceNotify = req.query.forceNotify === 'true' || req.query.forceNotify === '1';
    const { syncDailyFiiDii } = require('../services/fiiDiiService');
    const result = await syncDailyFiiDii({ force, forceNotify });
    res.json({ success: true, durationMs: Date.now() - t0, result });
  } catch (err) {
    console.error('[CronRoute /fiidii-sync] Error:', err);
    res.status(500).json({ error: err.message, durationMs: Date.now() - t0 });
  }
});

module.exports = router;
