'use strict';

const express = require('express');
const router = express.Router();

const { getOrFetchSpurt } = require('../lib/spurtStore');
const { fetchIpoGmpData } = require('../services/ipoService');
const { fetchIpoFundamentals } = require('../lib/chittorgarhScraper');
const { getLatestOfs, fetchOfsList, fetchOfsDetail } = require('../lib/ofsScraper');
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
      res.setHeader('Cache-Control', 'public, max-age=30, stale-while-revalidate=60');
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
      const detail = await fetchOfsDetail(slug);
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

  return router;
};
