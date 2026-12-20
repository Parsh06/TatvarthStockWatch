'use strict';

/**
 * test_admin_super_controls_e2e.js
 *
 * End-to-End Integration Test Suite for Admin Super-Controls & Permission Fixes:
 * 1. Public Basket Admin Delete Fix (`basketRoutes.js` via `loadAdminProfile` instead of broken `req.user.role`)
 * 2. Admin Baskets Moderation (`GET /api/admin/baskets` & `DELETE /api/admin/baskets/:slug`)
 * 3. Permanent User Deletion (`DELETE /api/admin/users/:uid`) across Auth, Firestore, Subcollections, approved_emails & MongoDB watchlists + Self-delete guard
 * 4. User AI Quota Reset (`POST /api/admin/users/:uid/reset-ai-quota`)
 * 5. User Notification Prefs & Telegram Chat ID Override (`PATCH /api/admin/users/:uid/prefs`)
 * 6. User Family PANs Inspection (Masked) & Removal (`GET/DELETE /api/admin/users/:uid/applicants`)
 * 7. Direct Single-User Notification Validation & Safe Dispatch (`POST /api/admin/users/:uid/notify`)
 * 8. Dynamic Platform Config, Feature Flags & Plan Limit Overrides (`GET/PATCH /api/admin/system/config`, `getEffectivePlanLimits`, `GET /api/plans`, `ipoAiEnabled`, `announcementAiEnabled`)
 * 9. Mission Control Circuit Breaker Reset (`POST /api/admin/system/reset-redis-circuit`) & IPO Auto-Check Validation (`POST /api/admin/ipo/trigger-auto-check`)
 * 10. Users Pagination Contract (`GET /api/admin/users?limit=1` returning `nextPageToken`)
 * 11. Guaranteed Full Cleanup of Synthetic Test Fixtures & Config Restoration
 */

require('dotenv').config({ path: require('path').resolve(__dirname, '../.env') });
const assert = require('assert');
const express = require('express');
const http = require('http');

const { db, admin } = require('../lib/firebaseAdmin');
const { getDb } = require('../lib/mongoClient');
const { invalidateEntitlementCache } = require('../middleware/requireAdmin');
const {
  getPlatformConfig,
  invalidatePlatformConfigCache,
} = require('../lib/platformConfig');
const {
  getEffectivePlanLimits,
  getUserPlan,
  canAddToWatchlist,
  getTodayDateIST,
} = require('../lib/planLimits');

const ADMIN_UID = 'nfiKRtg9klcxy3E7rjpP8DUz7bw1'; // Seeded admin
const TS = Date.now();
const NON_ADMIN_UID = `test_nonadmin_${TS}`;
const NON_ADMIN_EMAIL = `nonadmin.${TS}@tatvarth.app`;
const DELETE_TARGET_EMAIL = `deltarget.${TS}@tatvarth.app`;
const CTRL_USER_UID = `test_ctrl_${TS}`;
const TEST_BASKET_SLUG_1 = `test-basket-pub-${TS}`;
const TEST_BASKET_SLUG_2 = `test-basket-adm-${TS}`;

let totalTests = 0;
let passedTests = 0;

function step(desc) {
  totalTests++;
  console.log(`\n[TEST ${totalTests}] ${desc}`);
}

function pass(detail = '') {
  passedTests++;
  console.log(`  ✓ PASSED${detail ? ` (${detail})` : ''}`);
}

function startTestServer() {
  const app = express();
  app.use(express.json());

  // Header-driven test auth middleware (intentionally does NOT set role on req.user, matching authenticateFirebase.js)
  const mockVerifyToken = (req, res, next) => {
    const uid = req.headers['x-test-uid'];
    const email = req.headers['x-test-email'] || '';
    if (!uid) return res.status(401).json({ error: 'Missing test uid' });
    req.uid = String(uid);
    req.user = { uid: String(uid), email: String(email), emailVerified: true };
    next();
  };

  // Patch router.use auth inside basketRoutes? basketRoutes imports verifyToken directly!
  // So we mount adminRoutes, planRoutes, analyzeRoute, marketRoutes using mockVerifyToken,
  // and for basketRoutes we require with cache mock of authMiddleware ONLY inside this test harness!
  const authPath = require.resolve('../lib/authMiddleware');
  const origAuthExports = require.cache[authPath]?.exports;
  require.cache[authPath] = {
    id: authPath,
    filename: authPath,
    loaded: true,
    exports: { verifyToken: mockVerifyToken, SECURE_MODE: true },
  };
  delete require.cache[require.resolve('../routes/basketRoutes')];
  const basketRoutes = require('../routes/basketRoutes');
  if (origAuthExports) {
    require.cache[authPath].exports = origAuthExports;
  }

  const { requireAdmin } = require('../middleware/requireAdmin');
  const adminRoutes = require('../routes/adminRoutes')(mockVerifyToken, requireAdmin);
  const planRoutes = require('../routes/planRoutes')(mockVerifyToken);
  const marketRoutes = require('../routes/marketRoutes')(mockVerifyToken);
  const analyzeRoute = require('../routes/analyzeRoute')(mockVerifyToken);

  app.use('/api/admin', adminRoutes);
  app.use('/api/baskets', basketRoutes);
  app.use('/api/plans', planRoutes);
  app.use('/api/market', marketRoutes);
  app.use('/api/announcements', analyzeRoute);

  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${port}` });
    });
  });
}

async function reqJson(baseUrl, method, path, { uid, email, body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (uid) headers['x-test-uid'] = uid;
  if (email) headers['x-test-email'] = email;

  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try {
    data = await res.json();
  } catch {}
  return { status: res.status, data };
}

async function runTests() {
  console.log('\n==================================================================');
  console.log('  TSW ADMIN SUPER-CONTROLS E2E VERIFICATION SUITE');
  console.log('==================================================================');

  const configRef = db.collection('system_meta').doc('platform_config');
  const testStartTime = new Date();
  const origConfigSnap = await configRef.get();
  const origConfigExists = origConfigSnap.exists;
  const origConfigData = origConfigExists ? origConfigSnap.data() : null;

  let server;
  let baseUrl;
  let delUserUid = null;
  const createdAuditIds = [];

  try {
    ({ server, baseUrl } = await startTestServer());
    console.log(`  Ephemeral test server listening at ${baseUrl}`);

    // Seed synthetic non-admin & control test users
    await Promise.all([
      db.collection('users').doc(NON_ADMIN_UID).set({
        email: NON_ADMIN_EMAIL,
        displayName: 'Test NonAdmin',
        role: 'user',
        disabled: false,
        approvalStatus: 'approved',
        plan: 'pro',
        planStatus: 'active',
        createdAt: new Date().toISOString(),
      }),
      db.collection('users').doc(CTRL_USER_UID).set({
        email: `ctrl.${TS}@tatvarth.app`,
        displayName: 'Test Control User',
        role: 'user',
        disabled: false,
        approvalStatus: 'approved',
        plan: 'basic',
        dailyAiUsage: { date: getTodayDateIST(), count: 3 },
        prefs: { telegramEnabled: true, notifyWatchlist: true, notifyAllAnnouncements: false },
      }),
      db.collection('users').doc(CTRL_USER_UID).collection('familyPans').doc('pan_slot_1').set({
        name: 'Test Applicant',
        panLast4: '1234',
        createdAt: admin.firestore.FieldValue.serverTimestamp(),
      }),
      db.collection('public_baskets').doc(TEST_BASKET_SLUG_1).set({
        slug: TEST_BASKET_SLUG_1,
        title: 'Test User Basket 1',
        creatorUid: CTRL_USER_UID,
        creatorName: 'Test Control User',
        scripts: [{ bseCode: '500570', scriptName: 'Tata Motors' }],
        createdAt: admin.firestore.FieldValue.serverTimestamp(),
      }),
      db.collection('public_baskets').doc(TEST_BASKET_SLUG_2).set({
        slug: TEST_BASKET_SLUG_2,
        title: 'Test User Basket 2',
        creatorUid: CTRL_USER_UID,
        creatorName: 'Test Control User',
        scripts: [{ bseCode: '500325', scriptName: 'Reliance' }],
        createdAt: admin.firestore.FieldValue.serverTimestamp(),
      }),
    ]);

    // ── TEST 1: Basket Delete Permission Bug Fix ─────────────────────────────
    step('Basket Delete Bug Fix: Non-admin blocked (403); Real Admin deletes another user basket (200)');
    {
      const rForbidden = await reqJson(baseUrl, 'DELETE', `/api/baskets/${TEST_BASKET_SLUG_1}`, {
        uid: NON_ADMIN_UID,
        email: NON_ADMIN_EMAIL,
      });
      assert.strictEqual(rForbidden.status, 403, `Expected 403 for non-admin, got ${rForbidden.status}`);

      const rAdmin = await reqJson(baseUrl, 'DELETE', `/api/baskets/${TEST_BASKET_SLUG_1}`, {
        uid: ADMIN_UID,
        email: 'korojitha@gmail.com',
      });
      assert.strictEqual(rAdmin.status, 200, `Expected 200 for admin delete, got ${rAdmin.status}: ${JSON.stringify(rAdmin.data)}`);
      assert.strictEqual(rAdmin.data.success, true);

      const checkSnap = await db.collection('public_baskets').doc(TEST_BASKET_SLUG_1).get();
      assert.strictEqual(checkSnap.exists, false, 'Basket should be removed from Firestore');
      pass('loadAdminProfile verified admin & deleted basket');
    }

    // ── TEST 2: Admin Baskets Moderation List & Delete ────────────────────────
    step('Admin Baskets Moderation: GET /api/admin/baskets & DELETE /api/admin/baskets/:slug');
    {
      const listRes = await reqJson(baseUrl, 'GET', '/api/admin/baskets', { uid: ADMIN_UID });
      assert.strictEqual(listRes.status, 200);
      assert.ok(Array.isArray(listRes.data.baskets));
      assert.ok(listRes.data.baskets.some(b => b.slug === TEST_BASKET_SLUG_2), 'Seeded basket visible in moderation list');

      const delRes = await reqJson(baseUrl, 'DELETE', `/api/admin/baskets/${TEST_BASKET_SLUG_2}`, { uid: ADMIN_UID });
      assert.strictEqual(delRes.status, 200);
      assert.strictEqual(delRes.data.success, true);

      const checkSnap2 = await db.collection('public_baskets').doc(TEST_BASKET_SLUG_2).get();
      assert.strictEqual(checkSnap2.exists, false);
      pass('Admin baskets listed & moderated');
    }

    // ── TEST 3: Self-Delete Guard & Full Permanent User Deletion ─────────────
    step('Permanent User Deletion: Blocks self-delete (400) & cascades Auth + Firestore + MongoDB watchlists');
    {
      const selfRes = await reqJson(baseUrl, 'DELETE', `/api/admin/users/${ADMIN_UID}`, { uid: ADMIN_UID });
      assert.strictEqual(selfRes.status, 400, 'Admin cannot permanently delete self');

      const createdAuth = await admin.auth().createUser({
        email: DELETE_TARGET_EMAIL,
        password: 'TempPassword123!',
        displayName: 'Ephemeral Delete Target',
      });
      delUserUid = createdAuth.uid;

      const mongoDb = await getDb();
      await Promise.all([
        db.collection('users').doc(delUserUid).set({ email: DELETE_TARGET_EMAIL, role: 'user', approvalStatus: 'approved' }),
        db.collection('users').doc(delUserUid).collection('pushDevices').doc('dev1').set({ endpoint: 'https://example.com' }),
        db.collection('users').doc(delUserUid).collection('familyPans').doc('pan1').set({ name: 'Target', panLast4: '9999' }),
        db.collection('alerts').doc(delUserUid).collection('userAlerts').doc('a1').set({ subject: 'Test' }),
        db.collection('approved_emails').doc(DELETE_TARGET_EMAIL).set({ email: DELETE_TARGET_EMAIL, uid: delUserUid }),
        mongoDb.collection('watchlists').insertOne({ userId: delUserUid, scriptName: 'TestCo', bseCode: '500001' }),
      ]);

      const delRes = await reqJson(baseUrl, 'DELETE', `/api/admin/users/${delUserUid}`, { uid: ADMIN_UID });
      assert.strictEqual(delRes.status, 200, `Expected 200 on permanent delete, got ${delRes.status}: ${JSON.stringify(delRes.data)}`);
      assert.strictEqual(delRes.data.summary.authDeleted, true);
      assert.strictEqual(delRes.data.summary.watchlistsDeleted, 1);

      const [uSnap, pSnap, panSnap, alSnap, apSnap, wlCount] = await Promise.all([
        db.collection('users').doc(delUserUid).get(),
        db.collection('users').doc(delUserUid).collection('pushDevices').get(),
        db.collection('users').doc(delUserUid).collection('familyPans').get(),
        db.collection('alerts').doc(delUserUid).collection('userAlerts').get(),
        db.collection('approved_emails').doc(DELETE_TARGET_EMAIL).get(),
        mongoDb.collection('watchlists').countDocuments({ userId: delUserUid }),
      ]);

      assert.strictEqual(uSnap.exists, false);
      assert.strictEqual(pSnap.empty, true);
      assert.strictEqual(panSnap.empty, true);
      assert.strictEqual(alSnap.empty, true);
      assert.strictEqual(apSnap.exists, false);
      assert.strictEqual(wlCount, 0);

      let authStillExists = true;
      try {
        await admin.auth().getUser(delUserUid);
      } catch (e) {
        if (e.code === 'auth/user-not-found') authStillExists = false;
      }
      assert.strictEqual(authStillExists, false, 'Firebase Auth user must be deleted');
      delUserUid = null; // Already cleaned!
      pass('Full Auth + Firestore + MongoDB cascade wiped with 0 orphans');
    }

    // ── TEST 4: AI Quota Reset ───────────────────────────────────────────────
    step('User AI Quota Reset: POST /api/admin/users/:uid/reset-ai-quota resets count to 0');
    {
      const resetRes = await reqJson(baseUrl, 'POST', `/api/admin/users/${CTRL_USER_UID}/reset-ai-quota`, { uid: ADMIN_UID });
      assert.strictEqual(resetRes.status, 200);
      assert.strictEqual(resetRes.data.dailyAiUsage.count, 0);

      const snap = await db.collection('users').doc(CTRL_USER_UID).get();
      assert.strictEqual(snap.data().dailyAiUsage.count, 0);
      pass('dailyAiUsage reset cleanly in Firestore');
    }

    // ── TEST 5: User Prefs & Telegram Chat ID Override ─────────────────────────
    step('User Notification Prefs: PATCH /api/admin/users/:uid/prefs updates flags & telegramChatId');
    {
      const patchRes = await reqJson(baseUrl, 'PATCH', `/api/admin/users/${CTRL_USER_UID}/prefs`, {
        uid: ADMIN_UID,
        body: { notifyAllAnnouncements: true, notifyIpoClosing: false, telegramChatId: '99887766' },
      });
      assert.strictEqual(patchRes.status, 200);
      assert.strictEqual(patchRes.data.prefs.notifyAllAnnouncements, true);
      assert.strictEqual(patchRes.data.prefs.notifyIpoClosing, false);
      assert.strictEqual(patchRes.data.prefs.telegramChatId, '99887766');
      assert.strictEqual(patchRes.data.prefs.notificationScope, 'ALL_ANNOUNCEMENTS');
      pass('Notification prefs + canonical scope updated');
    }

    // ── TEST 6: User Family PANs Inspection (Masked) & Deletion ───────────────
    step('Family PANs Moderation: GET masks PANs; DELETE removes applicant slot');
    {
      const getRes = await reqJson(baseUrl, 'GET', `/api/admin/users/${CTRL_USER_UID}/applicants`, { uid: ADMIN_UID });
      assert.strictEqual(getRes.status, 200);
      assert.strictEqual(getRes.data.applicants.length, 1);
      assert.ok(getRes.data.applicants[0].maskedPan.endsWith('1234'));
      assert.ok(getRes.data.applicants[0].maskedPan.includes('X') || getRes.data.applicants[0].maskedPan.includes('*'));

      const delRes = await reqJson(baseUrl, 'DELETE', `/api/admin/users/${CTRL_USER_UID}/applicants/pan_slot_1`, { uid: ADMIN_UID });
      assert.strictEqual(delRes.status, 200);

      const getAfter = await reqJson(baseUrl, 'GET', `/api/admin/users/${CTRL_USER_UID}/applicants`, { uid: ADMIN_UID });
      assert.strictEqual(getAfter.data.applicants.length, 0);
      pass('Masked inspection + PAN slot removal verified');
    }

    // ── TEST 7: Direct Single-User Notification ──────────────────────────────
    step('Direct Single-User Notify: Validates body & processes Push/Telegram gracefully');
    {
      const badRes = await reqJson(baseUrl, 'POST', `/api/admin/users/${CTRL_USER_UID}/notify`, {
        uid: ADMIN_UID,
        body: { title: 'Empty', body: '' },
      });
      assert.strictEqual(badRes.status, 400);

      const okRes = await reqJson(baseUrl, 'POST', `/api/admin/users/${CTRL_USER_UID}/notify`, {
        uid: ADMIN_UID,
        body: { title: 'Test Notice', body: 'Hello from Admin Test', channels: ['push'] },
      });
      assert.strictEqual(okRes.status, 200);
      assert.strictEqual(okRes.data.success, true);
      assert.strictEqual(okRes.data.result.push.skipped, false);
      assert.strictEqual(okRes.data.result.telegram.skipped, true);
      pass('Direct single-user notification validated & dispatched');
    }

    // ── TEST 8: Dynamic Platform Config, Plan Overrides & AI Kill Switches ───
    step('Dynamic Platform Config: Plan overrides flow into planLimits & GET /api/plans; AI flags gate endpoints');
    {
      const patchCfg = await reqJson(baseUrl, 'PATCH', '/api/admin/system/config', {
        uid: ADMIN_UID,
        body: {
          featureFlags: {
            ipoAiEnabled: false,
            announcementAiEnabled: false,
          },
          planOverrides: {
            pro: {
              priceMonthly: 1299,
              maxWatchlist: 77,
            },
          },
        },
      });
      assert.strictEqual(patchCfg.status, 200);
      assert.strictEqual(patchCfg.data.effectivePlanLimits.pro.priceMonthly, 1299);
      assert.strictEqual(patchCfg.data.effectivePlanLimits.pro.maxWatchlist, 77);

      // Verify getUserPlan + canAddToWatchlist consume overridden cap dynamically
      const userPlan = await getUserPlan(NON_ADMIN_UID);
      assert.strictEqual(userPlan.limits.maxWatchlist, 77);
      const wlAllowed = await canAddToWatchlist(NON_ADMIN_UID, 76);
      const wlBlocked = await canAddToWatchlist(NON_ADMIN_UID, 77);
      assert.strictEqual(wlAllowed.allowed, true);
      assert.strictEqual(wlBlocked.allowed, false);

      // Verify GET /api/plans returns dynamic pricing
      const plansRes = await reqJson(baseUrl, 'GET', '/api/plans');
      assert.strictEqual(plansRes.status, 200);
      const proPlan = plansRes.data.plans.find(p => p.id === 'pro');
      assert.strictEqual(proPlan.priceMonthly, 1299);

      // Verify Feature Flag kill switches
      const ipoAiRes = await reqJson(baseUrl, 'POST', '/api/market/ipo-analyze', {
        uid: NON_ADMIN_UID,
        body: { companyName: 'Test IPO' },
      });
      assert.strictEqual(ipoAiRes.status, 503);
      assert.strictEqual(ipoAiRes.data.error, 'FEATURE_DISABLED');

      const annAiRes = await reqJson(baseUrl, 'POST', '/api/announcements/test_ann_missing/analyze', {
        uid: NON_ADMIN_UID,
        body: { subject: 'Quarterly Results', scriptName: 'TCS' },
      });
      assert.strictEqual(annAiRes.status, 503);
      assert.strictEqual(annAiRes.data.code, 'FEATURE_DISABLED');

      pass('Dynamic plan limits & AI feature kill switches enforced end-to-end');
    }

    // ── TEST 9: Circuit Reset & IPO Auto-Check Validation ────────────────────
    step('Mission Control Ops: Reset Redis Circuit Breaker & IPO Auto-Check symbol guard');
    {
      const circuitRes = await reqJson(baseUrl, 'POST', '/api/admin/system/reset-redis-circuit', { uid: ADMIN_UID });
      assert.strictEqual(circuitRes.status, 200);
      assert.strictEqual(circuitRes.data.success, true);

      const ipoBad = await reqJson(baseUrl, 'POST', '/api/admin/ipo/trigger-auto-check', {
        uid: ADMIN_UID,
        body: { registrar: 'KFINTECH' },
      });
      assert.strictEqual(ipoBad.status, 400);
      pass('Circuit breaker reset & IPO trigger validation verified');
    }

    // ── TEST 10: Users Pagination Contract ───────────────────────────────────
    step('Users List Pagination: GET /api/admin/users?limit=1 returns nextPageToken when more users exist');
    {
      const page1 = await reqJson(baseUrl, 'GET', '/api/admin/users?limit=1', { uid: ADMIN_UID });
      assert.strictEqual(page1.status, 200);
      assert.ok(Array.isArray(page1.data.users));
      assert.ok('nextPageToken' in page1.data, 'Response must explicitly carry nextPageToken field');
      pass(`nextPageToken present: ${Boolean(page1.data.nextPageToken)}`);
    }

    // ── TEST 11: Dynamic Scraper Cadence Overrides ───────────────────────────
    step('Scraper Cadence Override: UNRESTRICTED, CUSTOM & AUTO flow cleanly into getMarketCadence()');
    {
      const { getMarketCadence } = require('../lib/time/istTime');

      const unresRes = await reqJson(baseUrl, 'PATCH', '/api/admin/system/config', {
        uid: ADMIN_UID,
        body: { cadenceConfig: { mode: 'UNRESTRICTED' } },
      });
      assert.strictEqual(unresRes.status, 200);
      assert.strictEqual(unresRes.data.config.cadenceConfig.mode, 'UNRESTRICTED');
      const unresCad = getMarketCadence(new Date('2026-12-16T20:00:00Z')); // Deep night IST
      assert.strictEqual(unresCad.minIntervalMinutes, 0);
      assert.strictEqual(unresCad.overrideMode, 'UNRESTRICTED');

      const customRes = await reqJson(baseUrl, 'PATCH', '/api/admin/system/config', {
        uid: ADMIN_UID,
        body: { cadenceConfig: { mode: 'CUSTOM', windowMinutes: { DEEP_NIGHT: 12 } } },
      });
      assert.strictEqual(customRes.status, 200);
      const customCad = getMarketCadence(new Date('2026-12-16T20:00:00Z')); // Deep night IST (01:30 IST)
      assert.strictEqual(customCad.minIntervalMinutes, 12);
      assert.strictEqual(customCad.overrideMode, 'CUSTOM');

      const resetCadRes = await reqJson(baseUrl, 'PATCH', '/api/admin/system/config', {
        uid: ADMIN_UID,
        body: { resetCadenceConfig: true },
      });
      assert.strictEqual(resetCadRes.status, 200);
      assert.strictEqual(resetCadRes.data.config.cadenceConfig.mode, 'AUTO');
      pass('UNRESTRICTED, CUSTOM (12m), and resetCadenceConfig (AUTO) verified');
    }

    console.log('\n==================================================================');
    console.log(`  RESULT: ${passedTests}/${totalTests} TESTS PASSED`);
    console.log('==================================================================\n');
  } catch (err) {
    console.error('\n[TEST FAILURE DETAIL]', err);
  } finally {
    // Full deterministic cleanup
    try {
      if (server) await new Promise(r => server.close(r));
    } catch {}

    try {
      if (delUserUid) await admin.auth().deleteUser(delUserUid).catch(() => {});
      await Promise.all([
        db.collection('users').doc(NON_ADMIN_UID).delete().catch(() => {}),
        db.collection('users').doc(CTRL_USER_UID).delete().catch(() => {}),
        db.collection('users').doc(CTRL_USER_UID).collection('familyPans').doc('pan_slot_1').delete().catch(() => {}),
        db.collection('approved_emails').doc(DELETE_TARGET_EMAIL).delete().catch(() => {}),
        db.collection('public_baskets').doc(TEST_BASKET_SLUG_1).delete().catch(() => {}),
        db.collection('public_baskets').doc(TEST_BASKET_SLUG_2).delete().catch(() => {}),
      ]);

      // Restore original platform_config snapshot
      if (origConfigExists && origConfigData) {
        await configRef.set(origConfigData);
      } else {
        await configRef.delete().catch(() => {});
      }
      const { setCadenceOverrideInMemory } = require('../lib/time/istTime');
      setCadenceOverrideInMemory(origConfigData?.cadenceConfig || { mode: 'AUTO', windowMinutes: {} });
      invalidatePlatformConfigCache();
      await invalidateEntitlementCache(NON_ADMIN_UID).catch(() => {});

      // Clean synthetic audit log rows generated during this test run
      const testAuditSnap = await db.collection('admin_audit_log')
        .where('timestamp', '>=', admin.firestore.Timestamp.fromDate(new Date(testStartTime.getTime() - 10000)))
        .get()
        .catch(() => ({ docs: [] }));
      const batchDeletes = testAuditSnap.docs
        .filter(d => {
          const data = d.data();
          const t = data.targetUid || '';
          const payloadStr = JSON.stringify(data.payload || {});
          return data.actorUid === ADMIN_UID && (
            t === CTRL_USER_UID ||
            (delUserUid && t === delUserUid) ||
            payloadStr.includes(String(TS)) ||
            t === 'system'
          );
        })
        .map(d => d.ref.delete().catch(() => {}));
      if (batchDeletes.length) await Promise.all(batchDeletes);
    } catch (cleanErr) {
      console.warn('[Cleanup Warning]', cleanErr.message);
    }

    process.exit(passedTests === totalTests && totalTests > 0 ? 0 : 1);
  }
}

runTests().catch(err => {
  console.error('\n[FATAL TEST ERROR]', err);
  process.exit(1);
});
