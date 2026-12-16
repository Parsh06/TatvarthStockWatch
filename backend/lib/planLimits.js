'use strict';

/**
 * planLimits.js
 *
 * Central source of truth for Membership Tiers & Quota Limits.
 * Tiers:
 *   - 'basic'   (Free / Starter): 5 watchlist scrips, 3 AI analyses/day, 1 family PAN
 *   - 'pro'     (Active Trader - ₹999/mo): 50 watchlist scrips, unlimited AI, 10 family PANs, exports, 5 baskets
 *   - 'premium' (HNI / Family Office - ₹1999/mo): Unlimited watchlist, unlimited AI, unlimited PANs, custom radar, unlimited baskets
 */

const { db, admin } = require('./firebaseAdmin');
const { getPlatformConfig, mergePlanLimits } = require('./platformConfig');

const PLAN_LIMITS = {
  basic: {
    name: 'Basic',
    priceMonthly: 0,
    priceAnnual: 0,
    maxWatchlist: 5,
    maxDailyAi: 3,
    maxFamilyPans: 1,
    maxBaskets: 3,
    canExport: false,
    canUseRadar: false,
    priorityPush: false,
  },
  pro: {
    name: 'Pro',
    priceMonthly: 999,
    priceAnnual: 8999,
    maxWatchlist: 50,
    maxDailyAi: Infinity,
    maxFamilyPans: 10,
    maxBaskets: 10,
    canExport: true,
    canUseRadar: false,
    priorityPush: true,
  },
  premium: {
    name: 'Premium HNI',
    priceMonthly: 1999,
    priceAnnual: 17999,
    maxWatchlist: Infinity,
    maxDailyAi: Infinity,
    maxFamilyPans: Infinity,
    maxBaskets: Infinity,
    canExport: true,
    canUseRadar: true,
    priorityPush: true,
  },
};

/**
 * Get current active date string in IST ('YYYY-MM-DD').
 */
function getTodayDateIST() {
  const now = new Date();
  const utc = now.getTime() + (now.getTimezoneOffset() * 60000);
  const istDate = new Date(utc + (3600000 * 5.5));
  return istDate.toISOString().split('T')[0];
}

/**
 * Resolves effective plan definitions (static defaults merged with Admin runtime overrides).
 */
async function getEffectivePlanLimits(options = {}) {
  try {
    const cfg = await getPlatformConfig(options);
    return mergePlanLimits(PLAN_LIMITS, cfg?.planOverrides || {});
  } catch {
    return PLAN_LIMITS;
  }
}

/**
 * Fetch and resolve user's active plan profile.
 * Automatically handles expiration if planExpiresAt has passed.
 *
 * @param {string|object} userOrUid - User UID or pre-fetched user object
 * @returns {Promise<{ plan: string, planStatus: string, limits: object, expiresAt: Date|null, isExpired: boolean, role: string }>}
 */
async function getUserPlan(userOrUid) {
  const effectiveLimits = await getEffectivePlanLimits();

  if (!userOrUid) {
    return {
      plan: 'basic',
      planStatus: 'active',
      limits: effectiveLimits.basic,
      expiresAt: null,
      isExpired: false,
      role: 'user',
    };
  }

  let data;
  if (typeof userOrUid === 'object' && userOrUid !== null && (userOrUid.plan !== undefined || userOrUid.role !== undefined)) {
    data = userOrUid;
  } else {
    const uid = typeof userOrUid === 'string' ? userOrUid : userOrUid?.uid;
    if (!uid) {
      return {
        plan: 'basic',
        planStatus: 'active',
        limits: effectiveLimits.basic,
        expiresAt: null,
        isExpired: false,
        role: 'user',
      };
    }
    try {
      const snap = await db.collection('users').doc(uid).get();
      if (!snap.exists) {
        return {
          plan: 'basic',
          planStatus: 'active',
          limits: effectiveLimits.basic,
          expiresAt: null,
          isExpired: false,
          role: 'user',
        };
      }
      data = snap.data() || {};
    } catch (err) {
      console.error(`[PlanLimits] Error getting user plan for ${uid}:`, err.message);
      return {
        plan: 'basic',
        planStatus: 'active',
        limits: effectiveLimits.basic,
        expiresAt: null,
        isExpired: false,
        role: 'user',
      };
    }
  }
    const role = data.role || 'user';

    // Admins always have Premium / Unlimited capabilities
    if (role === 'admin') {
      return {
        plan: 'premium',
        planStatus: 'active',
        limits: effectiveLimits.premium,
        expiresAt: null,
        isExpired: false,
        role: 'admin',
      };
    }

    let plan = (data.plan || 'basic').toLowerCase();
    if (!effectiveLimits[plan]) plan = 'basic';

    let expiresAt = null;
    let isExpired = false;

    if (data.planExpiresAt) {
      expiresAt = data.planExpiresAt.toDate ? data.planExpiresAt.toDate() : new Date(data.planExpiresAt);
      if (expiresAt && expiresAt.getTime() < Date.now()) {
        isExpired = true;
      }
    }

    const isCancelledOrRevoked = ['cancelled', 'revoked', 'expired'].includes(data.planStatus);

    // If a paid plan has expired or was cancelled/revoked, fallback gracefully to basic
    if (plan !== 'basic' && (isExpired || isCancelledOrRevoked)) {
      return {
        plan: 'basic',
        planStatus: isExpired ? 'expired' : (data.planStatus || 'active'),
        limits: effectiveLimits.basic,
        expiresAt,
        isExpired: isExpired || data.planStatus === 'expired',
        role,
      };
    }

    return {
      plan,
      planStatus: data.planStatus || 'active',
      limits: effectiveLimits[plan],
      expiresAt,
      isExpired: false,
      role,
    };
}

/**
 * Check if user can add a script to their watchlist.
 */
async function canAddToWatchlist(uid, currentCount = 0) {
  const { plan, limits, role } = await getUserPlan(uid);
  if (role === 'admin') return { allowed: true, plan, maxAllowed: Infinity, currentCount };

  const allowed = currentCount < limits.maxWatchlist;
  return {
    allowed,
    plan,
    maxAllowed: limits.maxWatchlist,
    currentCount,
  };
}

/**
 * Check and consume 1 AI analysis quota for the user.
 * Basic users get 3 / day (resets midnight IST). Pro & Premium get unlimited.
 */
async function checkAndConsumeAiQuota(uid) {
  const { plan, limits, role } = await getUserPlan(uid);
  if (role === 'admin' || limits.maxDailyAi === Infinity) {
    return { allowed: true, plan, usedToday: 0, maxAllowed: Infinity };
  }

  const todayStr = getTodayDateIST();
  const userRef = db.collection('users').doc(uid);

  try {
    const docSnap = await userRef.get();
    const data = docSnap.exists ? docSnap.data() : {};
    const usage = data.dailyAiUsage || {};

    let currentUsed = 0;
    if (usage.date === todayStr) {
      currentUsed = Number(usage.count || 0);
    }

    if (currentUsed >= limits.maxDailyAi) {
      return {
        allowed: false,
        plan,
        usedToday: currentUsed,
        maxAllowed: limits.maxDailyAi,
        resetsAt: 'Midnight IST',
      };
    }

    // Increment usage for today
    await userRef.set({
      dailyAiUsage: {
        date: todayStr,
        count: currentUsed + 1,
        lastUsedAt: admin.firestore.FieldValue.serverTimestamp(),
      }
    }, { merge: true });

    return {
      allowed: true,
      plan,
      usedToday: currentUsed + 1,
      maxAllowed: limits.maxDailyAi,
    };
  } catch (err) {
    console.error(`[PlanLimits] Error checking AI quota for ${uid}:`, err.message);
    // On Firestore error, allow gracefully
    return { allowed: true, plan, usedToday: 0, maxAllowed: limits.maxDailyAi };
  }
}

/**
 * Check if user can add a family PAN.
 */
async function canAddFamilyPan(uid, currentCount = 0) {
  const { plan, limits, role } = await getUserPlan(uid);
  if (role === 'admin') return { allowed: true, plan, maxAllowed: Infinity, currentCount };

  const allowed = currentCount < limits.maxFamilyPans;
  return {
    allowed,
    plan,
    maxAllowed: limits.maxFamilyPans,
    currentCount,
  };
}

/**
 * Check if user can create a shareable watchlist basket.
 */
async function canCreateBasket(uid, currentCount = 0) {
  const { plan, limits, role } = await getUserPlan(uid);
  if (role === 'admin') return { allowed: true, plan, maxAllowed: Infinity, currentCount };

  const allowed = currentCount < limits.maxBaskets;
  return {
    allowed,
    plan,
    maxAllowed: limits.maxBaskets,
    currentCount,
  };
}

/**
 * Check if user has data export entitlements (.xlsx / .csv).
 */
async function canExportData(uid) {
  const { plan, limits, role } = await getUserPlan(uid);
  if (role === 'admin') return { allowed: true, plan };
  return {
    allowed: limits.canExport,
    plan,
  };
}

/**
 * Atomically reserves 1 AI analysis quota inside a Firestore transaction.
 * Prevents concurrent race-condition bypasses on Basic tier.
 * Returns { allowed, reserved, plan, usedToday, maxAllowed }.
 */
async function reserveAiQuota(uid) {
  const { plan, limits, role } = await getUserPlan(uid);
  if (role === 'admin' || limits.maxDailyAi === Infinity) {
    return { allowed: true, reserved: false, plan, usedToday: 0, maxAllowed: Infinity };
  }

  const todayStr = getTodayDateIST();
  const userRef = db.collection('users').doc(uid);

  try {
    const result = await db.runTransaction(async (tx) => {
      const snap = await tx.get(userRef);
      const data = snap.exists ? snap.data() : {};
      const usage = data.dailyAiUsage || {};
      const currentUsed = usage.date === todayStr ? Number(usage.count || 0) : 0;

      if (currentUsed >= limits.maxDailyAi) {
        return {
          allowed: false,
          reserved: false,
          plan,
          usedToday: currentUsed,
          maxAllowed: limits.maxDailyAi,
          resetsAt: 'Midnight IST',
        };
      }

      tx.set(userRef, {
        dailyAiUsage: {
          date: todayStr,
          count: currentUsed + 1,
          lastUsedAt: admin.firestore.FieldValue.serverTimestamp(),
        },
      }, { merge: true });

      return {
        allowed: true,
        reserved: true,
        plan,
        usedToday: currentUsed + 1,
        maxAllowed: limits.maxDailyAi,
      };
    });

    return result;
  } catch (err) {
    console.error(`[PlanLimits] Transaction reserveAiQuota error for ${uid}:`, err.message);
    return { allowed: true, reserved: false, plan, usedToday: 0, maxAllowed: limits.maxDailyAi };
  }
}

/**
 * Rolls back a previously reserved AI quota unit if generation fails or hits Insufficient Data gate.
 */
async function refundAiQuota(uid) {
  if (!uid) return false;
  const todayStr = getTodayDateIST();
  const userRef = db.collection('users').doc(uid);
  try {
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(userRef);
      if (!snap.exists) return;
      const usage = snap.data()?.dailyAiUsage || {};
      if (usage.date === todayStr && Number(usage.count || 0) > 0) {
        tx.set(userRef, {
          dailyAiUsage: {
            date: todayStr,
            count: Number(usage.count) - 1,
            lastRefundedAt: admin.firestore.FieldValue.serverTimestamp(),
          },
        }, { merge: true });
      }
    });
    return true;
  } catch (err) {
    console.warn(`[PlanLimits] refundAiQuota warning for ${uid}:`, err.message);
    return false;
  }
}

/**
 * Admin Action: Reset a user's daily AI analysis quota counter back to 0 for today IST.
 */
async function resetDailyAiQuota(uid, adminActor = 'admin') {
  if (!uid) throw new Error('User UID is required');
  const todayStr = getTodayDateIST();
  await db.collection('users').doc(uid).set({
    dailyAiUsage: {
      date: todayStr,
      count: 0,
      resetBy: adminActor,
      resetAt: admin.firestore.FieldValue.serverTimestamp(),
    },
  }, { merge: true });
  return { date: todayStr, count: 0 };
}

module.exports = {
  PLAN_LIMITS,
  getEffectivePlanLimits,
  getTodayDateIST,
  getUserPlan,
  canAddToWatchlist,
  checkAndConsumeAiQuota,
  reserveAiQuota,
  refundAiQuota,
  resetDailyAiQuota,
  canAddFamilyPan,
  canCreateBasket,
  canExportData,
};
