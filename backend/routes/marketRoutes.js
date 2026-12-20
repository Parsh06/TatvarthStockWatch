'use strict';

const express = require('express');
const router = express.Router();

const { getOrFetchSpurt } = require('../lib/spurtStore');
const { fetchIpoGmpData } = require('../services/ipoService');
const { fetchIpoFundamentals } = require('../lib/chittorgarhScraper');
const { analyzeIpo } = require('../lib/ipoAiAnalyzer');
const { reserveAiQuota, refundAiQuota } = require('../lib/planLimits');
const { getLatestOfs, fetchOfsList, fetchOfsDetail } = require('../lib/ofsScraper');
const { fetchBidCategoryList, fetchBidCategoryDetail, resolveCategoryConfig } = require('../lib/corporateActionsScraper');
const { getLatestFiiDiiData } = require('../services/fiiDiiService');

module.exports = function marketRoutes(verifyToken) {
  // GET /api/market/fii-dii
  // Returns Foreign & Domestic Institutional Investors cash market net activity & rolling trend
  router.get('/fii-dii', verifyToken, async (req, res) => {
    try {
      const force = req.query.force === 'true' || req.query.refresh === 'true';
      const data = await getLatestFiiDiiData(force);
      if (force) {
        res.setHeader('Cache-Control', 'private, no-cache, no-store, must-revalidate');
      } else {
        res.setHeader('Cache-Control', 'public, max-age=300, stale-while-revalidate=600');
      }
      res.json(data);
    } catch (err) {
      console.error('Failed to fetch FII/DII data:', err.message);
      res.status(500).json({ error: 'Failed to fetch FII/DII data', details: err.message });
    }
  });

  // POST /api/market/fii-dii/sync
  // Manually triggers or forces FII/DII sync and notification dispatch
  router.post('/fii-dii/sync', verifyToken, async (req, res) => {
    try {
      const force = req.query.force === 'true' || req.body?.force === true;
      const notify = req.query.notify !== 'false' && req.body?.notify !== false;
      const { syncDailyFiiDii } = require('../services/fiiDiiService');
      const result = await syncDailyFiiDii({ force, notify });
      res.json(result);
    } catch (err) {
      console.error('Failed to trigger FII/DII sync:', err.message);
      res.status(500).json({ error: 'Failed to trigger FII/DII sync', details: err.message });
    }
  });

  // GET /api/market/volume-spurt
  // Returns real-time BSE Volume Spurt data with 45-second cache and force refresh support.
  router.get('/volume-spurt', verifyToken, async (req, res) => {
    try {
      const force = req.query.force === 'true';
      const snapshot = await getOrFetchSpurt(force);
      if (!snapshot) {
        return res.status(503).json({
          error: 'Volume spurt data is temporarily unavailable. Please try again.',
        });
      }
      res.setHeader('Cache-Control', 'public, max-age=45, stale-while-revalidate=90');
      res.json(snapshot);
    } catch (err) {
      console.error('Failed to fetch volume spurt:', err.message);
      res.status(500).json({ error: 'Failed to fetch volume spurt', details: err.message });
    }
  });

  // GET /api/market/ipo-gmp
  // Fetches live IPO GMP data from mainboardgmp.com and investorgain.com, merges and paginates
  router.get('/ipo-gmp', verifyToken, async (req, res) => {
    try {
      const page = parseInt(req.query.page, 10) || 1;
      const search = (req.query.search || '').toLowerCase();
      const finalData = await fetchIpoGmpData(page, search);
      res.setHeader('Cache-Control', 'public, max-age=60, stale-while-revalidate=120');
      res.json(finalData);
    } catch (err) {
      console.error('Failed to fetch IPO GMP data:', err.message);
      res.status(500).json({ error: 'Failed to fetch IPO GMP data', details: err.message });
    }
  });

  // GET /api/market/ipo-details
  // Fetches curated fundamental details, financials, KPIs, objects of issue & peers from Chittorgarh
  router.get('/ipo-details', verifyToken, async (req, res) => {
    try {
      const name = String(req.query.name || '').trim();
      const status = String(req.query.status || '').trim();
      const force = req.query.force === 'true' || req.query.refresh === 'true';

      if (!name) {
        return res.status(400).json({ success: false, error: 'Missing required IPO name parameter' });
      }

      const result = await fetchIpoFundamentals(name, { force, status });
      if (force) {
        res.setHeader('Cache-Control', 'private, no-cache, no-store, must-revalidate');
      } else {
        res.setHeader('Cache-Control', 'public, max-age=900, stale-while-revalidate=1800');
      }
      res.json(result);
    } catch (err) {
      console.warn('[IPO Details Route] Graceful fallback:', err.message);
      res.json({ success: false, fundamentals: null, error: err.message });
    }
  });

  // POST /api/market/ipo-analyze
  // Zero-trust Institutional Evidence-Controlled IPO Research Analyst
  // Strictly ignores browser financials, GMP, subscriptions, or PAN data.
  router.post('/ipo-analyze', verifyToken, async (req, res) => {
    const uid = req.uid;
    let reservation = null;
    try {
      const { ipoId, symbol, companyName, exchangeHint, objective, forceRefresh } = req.body || {};
      if (!companyName && !symbol && !ipoId) {
        return res.status(400).json({
          success: false,
          error: 'MISSING_IDENTIFIER',
          message: 'Please provide companyName, symbol, or ipoId.',
        });
      }

      console.log(`[IPO AI Analyze] Incoming request uid=${uid} company="${companyName || ''}" symbol="${symbol || ''}" objective="${objective || 'balanced'}"`);

      const { getPlatformConfig } = require('../lib/platformConfig');
      const cfg = await getPlatformConfig();
      if (cfg?.featureFlags?.ipoAiEnabled === false) {
        return res.status(503).json({
          success: false,
          error: 'FEATURE_DISABLED',
          message: 'IPO AI Research Analyst is temporarily disabled by an administrator.',
        });
      }

      // Atomic daily AI quota reservation (no quota spent if identity check fails or hard gate triggers)
      reservation = await reserveAiQuota(uid);
      if (!reservation.allowed) {
        console.warn(`[IPO AI Analyze] Quota limit reached uid=${uid} (${reservation.usedToday}/${reservation.maxAllowed})`);
        return res.status(403).json({
          success: false,
          error: `Daily AI analysis quota reached (${reservation.usedToday}/${reservation.maxAllowed} used today on ${String(reservation.plan || 'basic').toUpperCase()} plan). Upgrade to Pro or Premium for unlimited real-time AI research reports.`,
          code: 'PLAN_LIMIT_REACHED',
          feature: 'ai_analysis',
          plan: reservation.plan,
          usedToday: reservation.usedToday,
          maxAllowed: reservation.maxAllowed,
        });
      }

      const result = await analyzeIpo({
        ipoId,
        symbol,
        companyName,
        exchangeHint,
        objective,
        forceRefresh: Boolean(forceRefresh),
      });

      if (result.quotaShouldRefund && reservation.reserved) {
        await refundAiQuota(uid).catch(() => {});
      }

      console.log(`[IPO AI Analyze] Completed company="${companyName || ''}" status=${result.statusCode} model=${result.payload?.meta?.modelVersion || 'none'} err=${result.payload?.error || 'none'} latency=${result.payload?.meta?.latencyMs || 0}ms`);

      res.setHeader('Cache-Control', 'private, no-cache, no-store, must-revalidate');
      return res.status(result.statusCode || 200).json(result.payload);
    } catch (err) {
      if (reservation?.reserved) {
        await refundAiQuota(uid).catch(() => {});
      }
      console.error('[IPO AI Analyze Error]:', err.message);
      return res.status(500).json({
        success: false,
        error: 'INTERNAL_ANALYZER_ERROR',
        message: 'Unable to complete institutional IPO research analysis.',
      });
    }
  });

  // GET /api/market/ofs
  // Returns the latest in-memory OFS snapshot with resilient fallback.
  router.get('/ofs', verifyToken, async (req, res) => {
    try {
      const force = req.query.force === 'true' || req.query.refresh === 'true';
      let snapshot = await fetchOfsList({ forceRefresh: force });
      if (!snapshot) {
        snapshot = {
          scrapedAt: new Date().toISOString(),
          total: 0,
          stale: true,
          data: [],
        };
      }
      if (force || snapshot.stale) {
        res.setHeader('Cache-Control', 'private, no-cache, no-store, must-revalidate');
      } else {
        res.setHeader('Cache-Control', 'public, max-age=30, stale-while-revalidate=60');
      }
      res.json(snapshot);
    } catch (err) {
      console.error('Failed to fetch OFS data:', err.message);
      res.json({
        scrapedAt: new Date().toISOString(),
        total: 0,
        stale: true,
        data: [],
        error: err.message,
      });
    }
  });

  // GET /api/market/ofs/:slug
  // Fetches cutoff price and bid book for a specific OFS with fail-safe response
  router.get('/ofs/:slug', verifyToken, async (req, res) => {
    try {
      const { slug } = req.params;
      const force = req.query.force === 'true' || req.query.refresh === 'true';
      const live = req.query.live === 'true' || req.query.live === '1';
      const detail = await fetchOfsDetail(slug, { forceRefresh: force, live });
      if (force || live || detail?.stale) {
        res.setHeader('Cache-Control', 'private, no-cache, no-store, must-revalidate');
      } else {
        res.setHeader('Cache-Control', 'public, max-age=30, stale-while-revalidate=60');
      }
      res.json(detail);
    } catch (err) {
      console.warn(`[OFS Route] Fallback for ${req.params.slug}:`, err.message);
      res.json({
        slug: req.params.slug,
        pageTitle: 'OFS Issue',
        scrapedAt: new Date().toISOString(),
        stale: true,
        summary: { cutoffPrice: 'At Market/Floor', floorPrice: 'N/A' },
        bidBook: [],
        error: err.message
      });
    }
  });

  // GET /api/market/bids/:category
  // Unified corporate actions & Bids list endpoint (OFS, BuyBack, Rights Issue, Bonus, Splits, NCD, Open Offers)
  router.get('/bids/:category', verifyToken, async (req, res) => {
    try {
      const { category } = req.params;
      const force = req.query.force === 'true' || req.query.refresh === 'true';

      if (category === 'ofs') {
        const snapshot = await fetchOfsList({ forceRefresh: force });
        res.setHeader(
          'Cache-Control',
          (force || snapshot?.stale)
            ? 'private, no-cache, no-store, must-revalidate'
            : 'public, max-age=30, stale-while-revalidate=60'
        );
        return res.json(snapshot);
      }

      if (!resolveCategoryConfig(category)) {
        return res.status(400).json({ error: `Unsupported bids category: ${category}` });
      }

      const payload = await fetchBidCategoryList(category, { forceRefresh: force });
      res.setHeader(
        'Cache-Control',
        (force || payload?.stale)
          ? 'private, no-cache, no-store, must-revalidate'
          : 'public, max-age=120, stale-while-revalidate=300'
      );
      return res.json(payload);
    } catch (err) {
      console.error(`[Bids Route Error for ${req.params.category}]`, err.message);
      return res.status(500).json({ error: 'Failed to load category data', details: err.message });
    }
  });

  // GET /api/market/bids/:category/:slug
  // Fetches issue detail facts & tables across all Bids categories
  router.get('/bids/:category/:slug', verifyToken, async (req, res) => {
    try {
      const { category, slug } = req.params;
      const force = req.query.force === 'true' || req.query.refresh === 'true';
      const live = req.query.live === 'true' || req.query.live === '1';

      if (category === 'ofs') {
        const detail = await fetchOfsDetail(slug, { forceRefresh: force, live });
        res.setHeader(
          'Cache-Control',
          (force || live || detail?.stale)
            ? 'private, no-cache, no-store, must-revalidate'
            : 'public, max-age=30, stale-while-revalidate=60'
        );
        return res.json(detail);
      }

      if (!resolveCategoryConfig(category)) {
        return res.status(400).json({ error: `Unsupported bids category: ${category}` });
      }

      const detail = await fetchBidCategoryDetail(category, slug, { forceRefresh: force });
      res.setHeader(
        'Cache-Control',
        (force || detail?.stale)
          ? 'private, no-cache, no-store, must-revalidate'
          : 'public, max-age=120, stale-while-revalidate=300'
      );
      return res.json(detail);
    } catch (err) {
      console.error(`[Bids Detail Route Error for ${req.params.category}/${req.params.slug}]`, err.message);
      return res.status(500).json({ error: 'Failed to load issue details', details: err.message });
    }
  });

  return router;
};
