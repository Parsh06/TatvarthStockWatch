'use strict';

const { admin, db } = require('../lib/firebaseAdmin');

// Firebase Admin credentials present = production secure mode.
// Without them (local dev) requests are assigned the local demo user.
const SECURE_MODE = Boolean(
  process.env.FIREBASE_SERVICE_ACCOUNT_JSON ||
  (process.env.FIREBASE_PROJECT_ID && process.env.FIREBASE_CLIENT_EMAIL)
);

// Fast in-memory cache of approval/disabled status (5m TTL, zero extra Firestore reads on repeat calls)
const _approvalCache = new Map();
const APPROVAL_CACHE_TTL_MS = 5 * 60 * 1000;

function invalidateAuthApprovalCache(uid) {
  if (uid) _approvalCache.delete(String(uid));
}

async function checkUserApprovalStatus(uid, email = null) {
  const now = Date.now();
  const cached = _approvalCache.get(uid);
  if (cached && now < cached.expiresAt) {
    return cached;
  }

  let status = 'pending';
  let role = 'user';
  let disabled = false;

  try {
    const snap = await db.collection('users').doc(uid).get();
    if (snap.exists) {
      const data = snap.data() || {};
      role = data.role || 'user';
      disabled = data.disabled === true;
      status = role === 'admin' ? 'approved' : (data.approvalStatus || 'approved');
    } else if (email) {
      // Check retention registry if profile doc is missing
      const normEmail = String(email).toLowerCase().trim();
      const retainedSnap = await db.collection('approved_emails').doc(normEmail).get();
      if (retainedSnap.exists && retainedSnap.data()?.status !== 'rejected') {
        status = 'approved';
      }
    }
  } catch (err) {
    // Fail-closed if Firestore lookup errors cleanly
    console.warn(`[Auth] Approval lookup failed for ${uid}:`, err.message);
    return { approved: false, status: 'error', role: 'user', disabled: false };
  }

  const result = {
    approved: !disabled && (role === 'admin' || status === 'approved'),
    status,
    role,
    disabled,
    expiresAt: now + APPROVAL_CACHE_TTL_MS,
  };

  _approvalCache.set(uid, result);
  if (_approvalCache.size > 3000) {
    const firstKey = _approvalCache.keys().next().value;
    if (firstKey) _approvalCache.delete(firstKey);
  }
  return result;
}

async function verifyFirebaseJwtOnly(req, res) {
  if (!SECURE_MODE) {
    req.uid = 'local';
    req.user = {
      uid: 'local',
      email: 'local@stockwatch.dev',
      emailVerified: true,
    };
    return { ok: true, local: true };
  }

  const authHeader = req.headers['authorization'] || req.headers['Authorization'] || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;

  if (!token) {
    res.status(401).json({
      success: false,
      error: 'Authorization header with Bearer token is required',
      code: 'UNAUTHORIZED',
    });
    return { ok: false };
  }

  try {
    // Passing true checks token revocation and user disabled status
    const decoded = await admin.auth().verifyIdToken(token, true);
    req.uid = decoded.uid;
    req.user = {
      uid: decoded.uid,
      email: decoded.email || null,
      emailVerified: !!decoded.email_verified,
      name: decoded.name || null,
    };
    return { ok: true, local: false };
  } catch (e) {
    const isRevokedOrDisabled =
      e.code === 'auth/id-token-revoked' ||
      e.code === 'auth/user-disabled' ||
      (typeof e.message === 'string' && (e.message.toLowerCase().includes('revoked') || e.message.toLowerCase().includes('disabled')));

    if (isRevokedOrDisabled) {
      res.status(403).json({
        success: false,
        error: 'Your account has been disabled or session has been revoked. Please contact administrator.',
        code: 'ACCOUNT_DISABLED',
        disabled: true,
      });
      return { ok: false };
    }
    console.error('[Auth] Token verification failed:', e.message);
    res.status(401).json({
      success: false,
      error: 'Invalid or expired authentication token',
      code: 'INVALID_TOKEN',
    });
    return { ok: false };
  }
}

/**
 * Allows valid signed-in users whose account is still pending/rejected
 * (used strictly on /api/auth/onboarding-request & /api/auth/resend-approval-notification).
 */
async function verifyTokenAllowPending(req, res, next) {
  const jwtRes = await verifyFirebaseJwtOnly(req, res);
  if (!jwtRes.ok) return;
  return next();
}

/**
 * Express middleware — verifies a Firebase ID token AND enforces approved account access.
 * Attaches verified req.user = { uid, email, emailVerified } and req.uid.
 */
async function verifyToken(req, res, next) {
  const jwtRes = await verifyFirebaseJwtOnly(req, res);
  if (!jwtRes.ok) return;
  if (jwtRes.local) return next();

  const approval = await checkUserApprovalStatus(req.uid, req.user?.email);
  if (approval.disabled) {
    return res.status(403).json({
      success: false,
      error: 'Your account has been disabled. Contact support.',
      code: 'ACCOUNT_DISABLED',
      disabled: true,
    });
  }
  if (!approval.approved) {
    const code = approval.status === 'rejected' ? 'ACCOUNT_REJECTED' : 'ACCOUNT_PENDING_APPROVAL';
    const message = approval.status === 'rejected'
      ? 'Your access request was declined by the administrator.'
      : 'Your account is pending administrator approval.';
    return res.status(403).json({
      success: false,
      error: message,
      code,
      approvalStatus: approval.status,
    });
  }

  return next();
}

module.exports = {
  verifyToken,
  verifyTokenAllowPending,
  invalidateAuthApprovalCache,
  SECURE_MODE,
};
