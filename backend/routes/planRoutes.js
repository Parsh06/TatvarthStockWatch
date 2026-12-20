'use strict';

/**
 * planRoutes.js
 *
 * Monetization & Subscription Endpoints:
 * 1. GET /api/plans - Public plan tiers, features & pricing catalog
 * 2. POST /api/plans/checkout - Process subscription purchase (Razorpay order / mock / UPI)
 * 3. POST /api/plans/verify-payment - Validate payment signature and activate plan
 */

const express = require('express');
const { db, admin } = require('../lib/firebaseAdmin');
const { getEffectivePlanLimits } = require('../lib/planLimits');

module.exports = function (verifyToken) {
  const router = express.Router();

  // ── GET /api/plans (Public) ─────────────────────────────────────────────────
  router.get('/', async (req, res) => {
    const limitsMap = await getEffectivePlanLimits();
    const b = limitsMap.basic;
    const p = limitsMap.pro;
    const pr = limitsMap.premium;

    res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=300, stale-while-revalidate=3600');
    res.json({
      success: true,
      plans: [
        {
          id: 'basic',
          name: 'Basic (Free)',
          tagline: 'Essential monitoring for active retail investors',
          priceMonthly: b.priceMonthly,
          priceAnnual: b.priceAnnual,
          limits: b,
          features: [
            b.maxWatchlist === Infinity ? 'Unlimited Watchlist Scrips' : `Up to ${b.maxWatchlist} Watchlist Scrips`,
            b.maxDailyAi === Infinity ? 'Unlimited Daily AI Analyses' : `${b.maxDailyAi} Daily Gemini AI PDF Analyses`,
            b.maxFamilyPans === Infinity ? 'Unlimited Family PANs' : `${b.maxFamilyPans} Family PAN Allotment Tracking`,
            'Real-Time BSE & NSE Filings',
            'Standard Web Push Notifications',
            'Community Support',
          ],
          popular: false,
        },
        {
          id: 'pro',
          name: 'Pro Trader',
          tagline: 'High-speed institutional research & automated alerts',
          priceMonthly: p.priceMonthly,
          priceAnnual: p.priceAnnual,
          limits: p,
          features: [
            p.maxWatchlist === Infinity ? 'Unlimited Watchlist Scrips' : `Up to ${p.maxWatchlist} Watchlist Scrips`,
            p.maxDailyAi === Infinity ? 'Unlimited Gemini AI PDF Vision Analysis' : `${p.maxDailyAi} Daily Gemini AI Analyses`,
            p.maxFamilyPans === Infinity ? 'Unlimited Family PANs' : `${p.maxFamilyPans} Family PANs with Automated Allotment Radar`,
            'CSV & Excel Spreadsheet Data Export',
            p.maxBaskets === Infinity ? 'Unlimited Shareable Baskets' : `Up to ${p.maxBaskets} Curated Shareable Baskets`,
            'High-Priority Instant Push Notifications',
            'Priority Email & Telegram Support',
          ],
          popular: true,
        },
        {
          id: 'premium',
          name: 'Premium HNI',
          tagline: 'Maximum power for Family Offices & institutional investors',
          priceMonthly: pr.priceMonthly,
          priceAnnual: pr.priceAnnual,
          limits: pr,
          features: [
            pr.maxWatchlist === Infinity ? 'Unlimited Watchlist Scrips (Zero Caps)' : `Up to ${pr.maxWatchlist} Watchlist Scrips`,
            pr.maxDailyAi === Infinity ? 'Unlimited Priority Gemini AI Vision & Research Briefs' : `${pr.maxDailyAi} Daily Priority AI Briefs`,
            pr.maxFamilyPans === Infinity ? 'Unlimited Family PANs (Multi-Registrar)' : `Up to ${pr.maxFamilyPans} Family PANs`,
            'Instant Automated Allotment Radar Across All IPOs',
            pr.maxBaskets === Infinity ? 'Unlimited Curated Shareable Baskets' : `Up to ${pr.maxBaskets} Curated Shareable Baskets`,
            'CSV & Excel Data Export',
            '1-on-1 VIP WhatsApp Concierge Support',
          ],
          popular: false,
        },
      ],
      razorpayConfigured: Boolean(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET),
    });
  });

  // ── POST /api/plans/create-order (Razorpay Order Generation) ───────────────
  router.post('/create-order', verifyToken, async (req, res) => {
    try {
      const { plan: targetPlan, billing = 'monthly' } = req.body;
      if (!['pro', 'premium'].includes(targetPlan)) {
        return res.status(400).json({ success: false, error: 'Invalid plan selected' });
      }

      const hasRazorpayKeys = Boolean(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET);
      if (!hasRazorpayKeys) {
        return res.status(503).json({
          success: false,
          gatewayDown: true,
          error: 'Razorpay is down for now',
          message: 'Razorpay payment gateway is currently unavailable. Please use UPI direct transfer or try again later.',
        });
      }

      const axios = require('axios');
      const limitsMap = await getEffectivePlanLimits();
      const price = billing === 'annual'
        ? limitsMap[targetPlan].priceAnnual
        : limitsMap[targetPlan].priceMonthly;

      const auth = Buffer.from(`${process.env.RAZORPAY_KEY_ID}:${process.env.RAZORPAY_KEY_SECRET}`).toString('base64');
      const orderRes = await axios.post('https://api.razorpay.com/v1/orders', {
        amount: Math.round(price * 100),
        currency: 'INR',
        receipt: `rcpt_${req.uid.slice(0, 8)}_${Date.now()}`,
        notes: { uid: req.uid, plan: targetPlan, billing },
      }, {
        headers: {
          Authorization: `Basic ${auth}`,
          'Content-Type': 'application/json',
        },
        timeout: 10000,
      });

      return res.json({
        success: true,
        orderId: orderRes.data.id,
        amount: orderRes.data.amount,
        currency: orderRes.data.currency,
        keyId: process.env.RAZORPAY_KEY_ID,
        plan: targetPlan,
        billing,
      });
    } catch (err) {
      console.warn('[Razorpay Create Order Failed]:', err.response?.data || err.message);
      return res.status(502).json({
        success: false,
        gatewayDown: true,
        error: 'Razorpay is down for now',
        message: 'Could not connect to Razorpay. Gateway appears down or unconfigured. Please use UPI transfer.',
      });
    }
  });

  // ── POST /api/plans/verify-payment (Razorpay Signature Validation) ───────────
  router.post('/verify-payment', verifyToken, async (req, res) => {
    try {
      const {
        razorpay_order_id,
        razorpay_payment_id,
        razorpay_signature,
        plan: targetPlan,
        billing = 'monthly',
      } = req.body;

      if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
        return res.status(400).json({ success: false, error: 'Missing payment signature parameters' });
      }
      if (!['pro', 'premium'].includes(targetPlan)) {
        return res.status(400).json({ success: false, error: 'Invalid plan selected' });
      }

      const secret = process.env.RAZORPAY_KEY_SECRET;
      if (!secret) {
        return res.status(500).json({ success: false, error: 'Payment gateway configuration missing' });
      }

      const crypto = require('crypto');
      const generatedSignature = crypto
        .createHmac('sha256', secret)
        .update(`${razorpay_order_id}|${razorpay_payment_id}`)
        .digest('hex');

      const sigBufA = Buffer.from(String(generatedSignature), 'utf8');
      const sigBufB = Buffer.from(String(razorpay_signature || ''), 'utf8');
      if (sigBufA.length !== sigBufB.length || !crypto.timingSafeEqual(sigBufA, sigBufB)) {
        return res.status(400).json({ success: false, error: 'Payment signature verification failed' });
      }

      // Guard against replay attacks reusing a previously redeemed Razorpay payment ID
      const paymentLockRef = db.collection('used_payment_refs').doc(String(razorpay_payment_id).slice(0, 120));
      const existingPayment = await paymentLockRef.get();
      if (existingPayment.exists) {
        return res.status(409).json({
          success: false,
          code: 'PAYMENT_ALREADY_REDEEMED',
          error: 'This payment transaction has already been applied.',
        });
      }
      await paymentLockRef.set({
        uid: req.uid,
        orderId: String(razorpay_order_id),
        plan: targetPlan,
        billing,
        verifiedAt: admin.firestore.FieldValue.serverTimestamp(),
      });

      const uid = req.uid;
      const limitsMap = await getEffectivePlanLimits();
      const durationMonths = billing === 'annual' ? 12 : 1;
      const price = billing === 'annual'
        ? limitsMap[targetPlan].priceAnnual
        : limitsMap[targetPlan].priceMonthly;

      const now = new Date();
      const expiresAt = new Date();
      expiresAt.setMonth(expiresAt.getMonth() + durationMonths);

      const userRef = db.collection('users').doc(uid);
      const updateData = {
        plan: targetPlan,
        planStatus: 'active',
        planStartedAt: admin.firestore.FieldValue.serverTimestamp(),
        planExpiresAt: admin.firestore.Timestamp.fromDate(expiresAt),
        planBilling: billing,
        planAmountPaid: price,
        planPaymentMethod: 'razorpay',
        planPaymentRef: razorpay_payment_id,
        planHistory: admin.firestore.FieldValue.arrayUnion({
          plan: targetPlan,
          action: 'RAZORPAY_ACTIVATION',
          billing,
          amount: price,
          paymentMethod: 'razorpay',
          orderId: razorpay_order_id,
          paymentId: razorpay_payment_id,
          timestamp: now.toISOString(),
          durationMonths,
        }),
      };

      await userRef.set(updateData, { merge: true });

      try {
        const { invalidateEntitlementCache } = require('../middleware/requireAdmin');
        if (invalidateEntitlementCache) await invalidateEntitlementCache(uid);
      } catch {}

      return res.json({
        success: true,
        activated: true,
        plan: targetPlan,
        planStatus: 'active',
        planExpiresAt: expiresAt.toISOString(),
        message: `Congratulations! Your ${targetPlan.toUpperCase()} membership is active.`,
      });
    } catch (err) {
      console.error('[Razorpay Verify Error]', err);
      return res.status(500).json({ success: false, error: err.message || 'Payment verification failed' });
    }
  });

  // ── POST /api/plans/checkout (Manual UPI UTR Submission for Admin Review) ──
  router.post('/checkout', verifyToken, async (req, res) => {
    try {
      const { validatePlanCheckout } = require('../utils/validators');
      const validation = validatePlanCheckout(req.body);
      if (!validation.valid) {
        return res.status(400).json({
          success: false,
          error: validation.errors[0] || 'Invalid checkout payload',
          errors: validation.errors,
        });
      }

      const { plan: targetPlan, billing, paymentMethod, paymentRef } = validation.data;

      // Never allow instant unverified self-activation via mock or unverified gateway hooks
      if (paymentMethod !== 'upi') {
        return res.status(403).json({
          success: false,
          code: 'PAYMENT_VERIFICATION_REQUIRED',
          error: 'Direct plan activation is disabled. Complete verified Razorpay checkout or submit a UPI UTR reference for verification.',
        });
      }

      if (!paymentRef || paymentRef.length < 8) {
        return res.status(400).json({
          success: false,
          error: 'Please enter a valid UPI Transaction / UTR reference number (minimum 8 characters).',
        });
      }

      const uid = req.uid;
      const limitsMap = await getEffectivePlanLimits();
      const price = billing === 'annual'
        ? limitsMap[targetPlan].priceAnnual
        : limitsMap[targetPlan].priceMonthly;

      const requestPayload = {
        plan: targetPlan,
        billing,
        amount: price,
        paymentMethod: 'upi',
        paymentRef,
        status: 'pending_verification',
        requestedAt: new Date().toISOString(),
      };

      const userRef = db.collection('users').doc(uid);
      await userRef.set({
        pendingPlanRequest: requestPayload,
        planHistory: admin.firestore.FieldValue.arrayUnion({
          plan: targetPlan,
          action: 'UPI_UPGRADE_REQUESTED',
          billing,
          amount: price,
          paymentMethod: 'upi',
          paymentRef,
          timestamp: requestPayload.requestedAt,
        }),
      }, { merge: true });

      return res.json({
        success: true,
        activated: false,
        pendingVerification: true,
        plan: targetPlan,
        message: 'UPI payment reference submitted! An administrator will verify your UTR and activate your plan shortly.',
      });
    } catch (err) {
      console.error('[Plan Checkout Error]', err);
      res.status(500).json({ success: false, error: err.message || 'Checkout failed' });
    }
  });

  return router;
};
