'use strict';

/**
 * platformConfig.js
 *
 * Dynamic Runtime Platform Configuration & Feature Flags Manager.
 * Persists a single document at Firestore: system_meta/platform_config
 * Cached in-memory for 5 minutes (0 Upstash Redis commands, <10 Firestore reads/hour).
 * Invalidated immediately when an Admin updates configuration via Mission Control.
 */

const { db, admin } = require('./firebaseAdmin');
const { setCadenceOverrideInMemory } = require('./time/istTime');

const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes

const DEFAULT_CADENCE_WINDOWS = {
  CORE_TRADING_HOURS: 0,
  PRE_MARKET_HOURS: 2,
  EVENING_RESULTS_HOURS: 2,
  SATURDAY_BOARD_MEETINGS: 5,
  SUNDAY_OFF_MARKET: 30,
  MARKET_HOLIDAY: 30,
  DEEP_NIGHT: 30,
};

const DEFAULT_CADENCE_CONFIG = {
  mode: 'AUTO', // 'AUTO' | 'UNRESTRICTED' | 'ECO' | 'CUSTOM'
  windowMinutes: { ...DEFAULT_CADENCE_WINDOWS },
};

const DEFAULT_FEATURE_FLAGS = {
  maintenanceMode: false,
  maintenanceMessage: 'StockWatch is undergoing scheduled maintenance. Normal market intelligence will resume shortly.',
  registrationsOpen: true,
  ipoAiEnabled: true,
  announcementAiEnabled: true,
};

const NUMERIC_LIMIT_KEYS = [
  'priceMonthly',
  'priceAnnual',
  'maxWatchlist',
  'maxDailyAi',
  'maxFamilyPans',
  'maxBaskets',
];

const BOOLEAN_LIMIT_KEYS = [
  'canExport',
  'canUseRadar',
  'priorityPush',
];

let _memConfig = null; // { data, expiresAt }

/**
 * Converts stored limit value (-1 / 'UNLIMITED' / 'Infinity' / null / Infinity) into runtime JS number or Infinity.
 */
function parseLimitNumber(val, fallback) {
  if (val === Infinity || val === 'Infinity' || val === 'UNLIMITED' || val === -1 || val === null) {
    return Infinity;
  }
  const num = Number(val);
  if (!Number.isFinite(num) || num < 0) return fallback;
  return Math.floor(num);
}

/**
 * Normalizes a limit number for safe Firestore storage (-1 represents Infinity/Unlimited).
 */
function serializeLimitForStorage(val) {
  if (val === Infinity || val === 'Infinity' || val === 'UNLIMITED' || val === -1 || val === null) {
    return -1;
  }
  const num = Number(val);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.floor(num);
}

/**
 * Sanitizes incoming featureFlags partial object.
 */
function sanitizeFeatureFlags(input = {}, existing = DEFAULT_FEATURE_FLAGS) {
  const out = { ...DEFAULT_FEATURE_FLAGS, ...existing };
  if (typeof input.maintenanceMode === 'boolean') out.maintenanceMode = input.maintenanceMode;
  if (typeof input.registrationsOpen === 'boolean') out.registrationsOpen = input.registrationsOpen;
  if (typeof input.ipoAiEnabled === 'boolean') out.ipoAiEnabled = input.ipoAiEnabled;
  if (typeof input.announcementAiEnabled === 'boolean') out.announcementAiEnabled = input.announcementAiEnabled;
  if (typeof input.maintenanceMessage === 'string') {
    const cleanMsg = input.maintenanceMessage.trim().slice(0, 400);
    if (cleanMsg) out.maintenanceMessage = cleanMsg;
  }
  return out;
}

/**
 * Sanitizes planOverrides object keyed by ['basic', 'pro', 'premium'] for safe storage.
 */
function sanitizePlanOverrides(input = {}, existing = {}) {
  const result = {
    basic: { ...(existing.basic || {}) },
    pro: { ...(existing.pro || {}) },
    premium: { ...(existing.premium || {}) },
  };

  for (const tier of ['basic', 'pro', 'premium']) {
    const tierInput = input?.[tier];
    if (!tierInput || typeof tierInput !== 'object') continue;

    for (const key of NUMERIC_LIMIT_KEYS) {
      if (tierInput[key] !== undefined) {
        if (key === 'priceMonthly' || key === 'priceAnnual') {
          const price = Number(tierInput[key]);
          if (Number.isFinite(price) && price >= 0 && price <= 1000000) {
            result[tier][key] = Math.round(price);
          }
        } else {
          result[tier][key] = serializeLimitForStorage(tierInput[key]);
        }
      }
    }

    for (const key of BOOLEAN_LIMIT_KEYS) {
      if (typeof tierInput[key] === 'boolean') {
        result[tier][key] = tierInput[key];
      }
    }
  }

  return result;
}

/**
 * Merges base static plan definitions with dynamic planOverrides.
 */
function mergePlanLimits(baseLimits, planOverrides = {}) {
  const merged = {};
  for (const tier of ['basic', 'pro', 'premium']) {
    const base = { ...(baseLimits[tier] || {}) };
    const ov = planOverrides?.[tier] || {};

    for (const key of NUMERIC_LIMIT_KEYS) {
      if (ov[key] !== undefined) {
        if (key === 'priceMonthly' || key === 'priceAnnual') {
          const n = Number(ov[key]);
          if (Number.isFinite(n) && n >= 0) base[key] = Math.round(n);
        } else {
          base[key] = parseLimitNumber(ov[key], base[key]);
        }
      }
    }
    for (const key of BOOLEAN_LIMIT_KEYS) {
      if (typeof ov[key] === 'boolean') {
        base[key] = ov[key];
      }
    }
    merged[tier] = base;
  }
  return merged;
}

function sanitizeCadenceConfig(input = {}, existing = DEFAULT_CADENCE_CONFIG) {
  const mode = ['AUTO', 'UNRESTRICTED', 'ECO', 'CUSTOM'].includes(String(input?.mode || existing?.mode || 'AUTO').toUpperCase())
    ? String(input?.mode || existing?.mode || 'AUTO').toUpperCase()
    : 'AUTO';

  const nextWin = {
    ...DEFAULT_CADENCE_WINDOWS,
    ...(existing?.windowMinutes || {}),
  };

  if (input?.windowMinutes && typeof input.windowMinutes === 'object') {
    for (const key of Object.keys(DEFAULT_CADENCE_WINDOWS)) {
      if (input.windowMinutes[key] !== undefined) {
        const val = Number(input.windowMinutes[key]);
        if (Number.isFinite(val) && val >= 0 && val <= 180) {
          nextWin[key] = Math.floor(val);
        }
      }
    }
  }

  return { mode, windowMinutes: nextWin };
}

/**
 * Fetch active platform config (in-memory 5m cached).
 */
async function getPlatformConfig({ forceRefresh = false } = {}) {
  const now = Date.now();
  if (!forceRefresh && _memConfig && _memConfig.expiresAt > now) {
    return _memConfig.data;
  }

  try {
    const snap = await db.collection('system_meta').doc('platform_config').get();
    const raw = snap.exists ? (snap.data() || {}) : {};
    const config = {
      featureFlags: sanitizeFeatureFlags(raw.featureFlags || {}, DEFAULT_FEATURE_FLAGS),
      planOverrides: sanitizePlanOverrides(raw.planOverrides || {}, {}),
      cadenceConfig: sanitizeCadenceConfig(raw.cadenceConfig || {}, DEFAULT_CADENCE_CONFIG),
      updatedAt: raw.updatedAt?.toDate ? raw.updatedAt.toDate().toISOString() : (raw.updatedAt || null),
      updatedBy: raw.updatedBy || null,
    };

    setCadenceOverrideInMemory(config.cadenceConfig);

    _memConfig = {
      data: config,
      expiresAt: now + CACHE_TTL_MS,
    };
    return config;
  } catch (err) {
    console.warn('[PlatformConfig] Failed to load Firestore config, returning fallback defaults:', err.message);
    return _memConfig?.data || {
      featureFlags: { ...DEFAULT_FEATURE_FLAGS },
      planOverrides: { basic: {}, pro: {}, premium: {} },
      cadenceConfig: { ...DEFAULT_CADENCE_CONFIG, windowMinutes: { ...DEFAULT_CADENCE_WINDOWS } },
      updatedAt: null,
      updatedBy: null,
    };
  }
}

/**
 * Persist updated featureFlags, planOverrides, and/or cadenceConfig to Firestore and immediately refresh memory cache.
 */
async function savePlatformConfig(patch = {}, actor = 'admin') {
  const current = await getPlatformConfig({ forceRefresh: false });

  const nextFlags = patch.featureFlags
    ? sanitizeFeatureFlags(patch.featureFlags, current.featureFlags)
    : current.featureFlags;

  const nextOverrides = patch.resetPlanOverrides === true
    ? { basic: {}, pro: {}, premium: {} }
    : (patch.planOverrides
      ? sanitizePlanOverrides(patch.planOverrides, current.planOverrides)
      : current.planOverrides);

  const nextCadence = patch.resetCadenceConfig === true
    ? { mode: 'AUTO', windowMinutes: { ...DEFAULT_CADENCE_WINDOWS } }
    : (patch.cadenceConfig
      ? sanitizeCadenceConfig(patch.cadenceConfig, current.cadenceConfig)
      : current.cadenceConfig);

  const nowIso = new Date().toISOString();
  await db.collection('system_meta').doc('platform_config').set({
    featureFlags: nextFlags,
    planOverrides: nextOverrides,
    cadenceConfig: nextCadence,
    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    updatedAtIso: nowIso,
    updatedBy: actor,
  }, { merge: true });

  setCadenceOverrideInMemory(nextCadence);

  const updated = {
    featureFlags: nextFlags,
    planOverrides: nextOverrides,
    cadenceConfig: nextCadence,
    updatedAt: nowIso,
    updatedBy: actor,
  };

  _memConfig = {
    data: updated,
    expiresAt: Date.now() + CACHE_TTL_MS,
  };

  return updated;
}

function invalidatePlatformConfigCache() {
  _memConfig = null;
}

module.exports = {
  DEFAULT_FEATURE_FLAGS,
  DEFAULT_CADENCE_CONFIG,
  getPlatformConfig,
  savePlatformConfig,
  invalidatePlatformConfigCache,
  mergePlanLimits,
  parseLimitNumber,
  serializeLimitForStorage,
};
