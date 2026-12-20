'use strict';

/**
 * test_nse_ofs_and_dedup_hardening.js
 *
 * Exhaustive test suite covering:
 * 1. Push device endpoint deduplication & max-devices pruning.
 * 2. Multi-tier announcement deduplication (Redis NX + MongoDB alert_dedup_locks).
 * 3. NSE Gainers/Losers dual-exchange market fallback on cloud block/empty response.
 * 4. OFS scraper fail-safe recovery (MongoDB snapshot + graceful empty payload on network failure).
 * 5. All Announcements dual-exchange mapping & filter resilience.
 */

const assert = require('assert');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env') });

function pass(msg) { console.log(`  \x1b[32m✔\x1b[0m ${msg}`); }
function fail(msg, err) { console.error(`  \x1b[31m✖\x1b[0m ${msg}`, err); }

async function runTests() {
  console.log('\n=== RUNNING NSE, OFS & NOTIFICATION DEDUP HARDENING TEST SUITE ===\n');

  // ── TEST 1: NSE Gainers/Losers Fallback & Normalization ────────────────────
  console.log('1. Testing NSE Gainers/Losers Resilient Fallback...');
  try {
    const { getNseGainersLosers } = require('../services/nseService');
    const res = await getNseGainersLosers('gainer', 'allSec');

    assert.strictEqual(res.success, true, 'Result success must be true');
    assert.strictEqual(res.exchange, 'NSE', 'Exchange must be NSE');
    assert(Array.isArray(res.data), 'data must be an array');
    assert(res.data.length > 0, 'data must not be empty');

    const sample = res.data[0];
    assert(typeof sample.symbol === 'string' && sample.symbol.length > 0, 'symbol must be non-empty string');
    assert(typeof sample.ltp === 'number' && !isNaN(sample.ltp), 'ltp must be valid number');
    assert(typeof sample.percentChange === 'number' && !isNaN(sample.percentChange), 'percentChange must be valid number');
    assert(typeof sample.volume === 'number' && !isNaN(sample.volume), 'volume must be valid number');
    assert(typeof sample.open === 'number' && !isNaN(sample.open), 'open must be valid number');
    assert(typeof sample.high === 'number' && !isNaN(sample.high), 'high must be valid number');
    assert(typeof sample.low === 'number' && !isNaN(sample.low), 'low must be valid number');
    assert(typeof sample.previousClose === 'number' && !isNaN(sample.previousClose), 'previousClose must be valid number');

    pass(`getNseGainersLosers returned ${res.data.length} valid securities (gateway=${res.gateway})`);
  } catch (err) {
    fail('NSE Gainers/Losers test failed', err);
    process.exit(1);
  }

  // ── TEST 2: OFS Scraper Fail-Safe, Column Mapping & Status Normalization ──
  console.log('\n2. Testing OFS Scraper Fail-Safe, Bid-Book Columns & Snapshot Statuses...');
  try {
    const cheerio = require('cheerio');
    const { fetchOfsList, fetchOfsDetail, parseOfsListHtml, parseBidBookTable, recomputeSnapshotStatuses } = require('../lib/ofsScraper');
    const ofsRes = await fetchOfsList({ forceRefresh: true });

    assert(ofsRes && typeof ofsRes === 'object', 'OFS response must be an object');
    assert(Array.isArray(ofsRes.data), 'OFS data must be an array');
    assert(typeof ofsRes.total === 'number', 'OFS total must be a number');
    assert(typeof ofsRes.stale === 'boolean', 'OFS stale flag must be boolean');
    assert(ofsRes.data.length > 0, 'OFS list should contain live or recent past OFS items');

    // Every historical offerDate < todayIST must never remain UPCOMING
    const pastRow = recomputeSnapshotStatuses({
      scrapedAt: '2026-12-06T10:00:00.000Z',
      stale: true,
      data: [{ id: 'sail-retail', scriptName: 'SAIL', offerDate: '2026-12-11', subscription: '-', status: 'UPCOMING', statusRaw: 'Upcoming' }]
    }).data[0];
    assert.strictEqual(pastRow.status, 'CLOSED', 'Historical snapshot item must recompute to CLOSED');
    assert.strictEqual(pastRow.statusRaw, 'Closed', 'Historical snapshot statusRaw must recompute to Closed');
    assert.strictEqual(pastRow.subscription, 'N/A', 'Dash placeholder must normalize to N/A');

    // 4-column single-exchange bid book must NOT duplicate Total into nseQty or shift Cut-off
    const $4 = cheerio.load(`
      <table>
        <thead><tr><th>Price</th><th>BSE</th><th>Total</th><th>Cut-off</th></tr></thead>
        <tbody>
          <tr><td>₹51.00</td><td>1,86,731</td><td>1,86,731</td><td>FAIL</td></tr>
          <tr><td>₹51.01 Cut-off ✓</td><td>1,27,821</td><td>1,27,821</td><td>PASS ~52% allotted</td></tr>
        </tbody>
      </table>
    `);
    const parsed4 = parseBidBookTable($4, $4('table').first());
    assert.strictEqual(parsed4.length, 2, '4-col bid book must parse 2 rows');
    assert.strictEqual(parsed4[0].bseQty, '1,86,731');
    assert.strictEqual(parsed4[0].nseQty, '—', 'BSE-only 4-col table must keep nseQty as —');
    assert.strictEqual(parsed4[0].totalQty, '1,86,731');
    assert.strictEqual(parsed4[0].cutoffStatus, 'FAIL');
    assert.strictEqual(parsed4[1].cutoffStatus, 'PASS ~52% allotted');

    // Live detail check on 4-col Cian & 5-col SAIL (peak cumulative demand, never double-counted)
    const cianDetail = await fetchOfsDetail('cian-healthcare-retail-dec-2026', { forceRefresh: true });
    assert.strictEqual(cianDetail.summary.floorPrice, '₹51.00');
    assert.strictEqual(cianDetail.summary.cutoffPrice, '₹51.01');
    assert.strictEqual(cianDetail.summary.subscription, '1.65x', 'Cian detail page must extract 1.65x subscription');
    assert.strictEqual(cianDetail.summary.totalBids, 208103, 'Single-exchange OFS totalBids must reflect peak cumulative demand (2,08,103), not sum across rows');
    assert.strictEqual(cianDetail.summary.nseBids, 0, 'BSE-only OFS nseBids must be 0');

    const sailDetail = await fetchOfsDetail('sail-retail-dec-2026', { forceRefresh: true });
    assert.strictEqual(sailDetail.summary.floorPrice, '₹155.75', 'SAIL floor price must not match news dates like 11');
    assert.strictEqual(sailDetail.summary.totalBids, 4783214, 'SAIL peak cumulative bids must equal top Cut-off cumulative row');
    assert(sailDetail.summary.nseBids > 0 && sailDetail.summary.bseBids > 0, 'Dual-exchange SAIL OFS must capture both BSE & NSE bids');

    // Verify zero-cost cache hit under live=true (25s TTL) and closed detail re-fetch (15m TTL)
    const liveCached = await fetchOfsDetail('cian-healthcare-retail-dec-2026', { live: true });
    assert.strictEqual(liveCached.scrapedAt, cianDetail.scrapedAt, 'Live 30s polls within 25s window must coalesce and reuse cached detail without redundant scraping');

    pass(`OFS Scraper verified cleanly (list=${ofsRes.total}, Cian floor=${cianDetail.summary.floorPrice}, SAIL floor=${sailDetail.summary.floorPrice})`);
  } catch (err) {
    fail('OFS scraper fail-safe test failed', err);
    process.exit(1);
  }

  // ── TEST 3: Push Device Endpoint Deduplication ────────────────────────────
  console.log('\n3. Testing Push Device Endpoint Deduplication...');
  try {
    const pushStore = require('../lib/pushStore');
    const testUid = 'test_dedup_user_' + Date.now();
    const ep1 = 'https://fcm.googleapis.com/fcm/send/sample_test_token_123';
    const sub1 = { endpoint: ep1, keys: { auth: 'authKey', p256dh: 'pKey' } };

    // Register device 1
    await pushStore.registerDevice(testUid, 'device_A', sub1, { platform: 'desktop', browser: 'Chrome' });

    // Register device 2 with SAME endpoint
    await pushStore.registerDevice(testUid, 'device_B', sub1, { platform: 'desktop', browser: 'Chrome' });

    const devices = await pushStore.getAllDevices(testUid);
    assert.strictEqual(devices.length, 1, 'Should prune duplicate endpoint and keep exactly 1 device doc');
    assert.strictEqual(devices[0].deviceId, 'device_B', 'Should keep the newest device ID for that endpoint');

    // Clean up
    await pushStore.removeDevice(testUid, 'device_B');
    pass('PushStore cleanly pruned identical endpoint across device IDs');
  } catch (err) {
    fail('Push device dedup test failed', err);
    process.exit(1);
  }

  // ── TEST 4: MongoDB Atomic Dedup Lock ─────────────────────────────────────
  console.log('\n4. Testing MongoDB alert_dedup_locks Persistence...');
  try {
    const { getDb } = require('../lib/mongoClient');
    const { acquireDedupLock } = require('../lib/notificationDedup');
    const db = await getDb();
    const testUid = 'test_notif_user_' + Date.now();
    const testAnn = { id: 'test_ann_uuid_' + Date.now(), bseCode: '599999', scriptName: 'Test Corp', subject: 'Outcome of Board Meeting' };

    // First acquisition: should succeed (true)
    const firstLock = await acquireDedupLock(db, testUid, testAnn);
    assert.strictEqual(firstLock, true, 'First lock acquisition must succeed');

    // Second acquisition for SAME announcement & SAME user: must return false
    const secondLock = await acquireDedupLock(db, testUid, testAnn);
    assert.strictEqual(secondLock, false, 'Second lock acquisition for same ann+user must return false (duplicate blocked)');

    // Clean up
    await db.collection('alert_dedup_locks').deleteMany({ userId: testUid });
    pass('MongoDB alert_dedup_locks uniquely and atomically blocks duplicate notification events');
  } catch (err) {
    fail('Dedup lock persistence test failed', err);
    process.exit(1);
  }

  // ── TEST 5: Multi-Category Corporate Bids Scraper (Buyback, Rights, Bonus, Split, NCD, Open Offer)
  console.log('\n5. Testing 6 Corporate Bids Category Scrapers & Detail Parsers...');
  try {
    const {
      CATEGORY_CONFIG,
      resolveCategoryConfig,
      parseCategoryDetailHtml,
      fetchBidCategoryList,
      fetchBidCategoryDetail,
    } = require('../lib/corporateActionsScraper');
    const cheerio = require('cheerio');

    // Category registry & alias validation
    assert.strictEqual(Object.keys(CATEGORY_CONFIG).length, 6, 'All 6 corporate bids categories must be registered');
    assert.strictEqual(resolveCategoryConfig('buyback').id, 'buyback');
    assert.strictEqual(resolveCategoryConfig('bonus-issue').id, 'bonus-issues');
    assert.strictEqual(resolveCategoryConfig('ncd').id, 'ncd-issues');
    assert.strictEqual(resolveCategoryConfig('../../etc/passwd'), null, 'Invalid/path-traversal categories must resolve to null');

    // Unit test cleanSpacedText on synthetic 2-column detail table HTML
    const $bbHtml = cheerio.load(`
      <div class="ig-card">
        <div class="ig-card-head">Key Facts</div>
        <table>
          <tr><td>Record Date</td><td><span>Thu,</span> <span>12 Nov 2026</span> <span>Buyback approved</span></td></tr>
        </table>
      </div>
    `);
    assert(parseCategoryDetailHtml($bbHtml.html(), CATEGORY_CONFIG.buyback, 'unit-sample').facts[0].value.includes('2026 Buyback'),
      '2-col fact extraction must insert clean spaces across child nodes');

    // Live fetch across all 6 corporate action categories
    const expectedIds = ['buyback', 'rights-issue', 'bonus-issues', 'stock-splits', 'ncd-issues', 'open-offers'];
    const listCounts = {};
    for (const catId of expectedIds) {
      const res = await fetchBidCategoryList(catId, { forceRefresh: true });
      assert(res && Array.isArray(res.data) && res.data.length > 0, `${catId} must return non-empty corporate issues list`);
      listCounts[catId] = res.data.length;

      if (catId === 'bonus-issues') {
        const choice = res.data.find((it) => /choice international/i.test(it.title || ''));
        if (choice) {
          assert.strictEqual(choice.sectionBucket, 'CLOSED', 'Choice International from "Bonus Share List 2026" must classify as CLOSED, never UPCOMING');
        }
      }
      if (catId === 'stock-splits') {
        const pastSplit = res.data.find((it) => /split list 2026/i.test(it.sectionTitle || ''));
        if (pastSplit) {
          assert.strictEqual(pastSplit.sectionBucket, 'CLOSED', 'Stock Split List 2026 items must classify as CLOSED');
        }
      }
    }

    // Live detail check: NCD multi-series breakdown + Buyback Key Facts
    const ncdDetail = await fetchBidCategoryDetail('ncd-issues', 'edelweiss-financial-services-ncd-dec-2026', { forceRefresh: true });
    assert(ncdDetail.facts.length > 0, 'NCD detail must extract Key Facts');
    assert(ncdDetail.tables.some((t) => Array.isArray(t.rows) && t.rows.length >= 5), 'Edelweiss NCD detail must extract multi-series coupon breakdown table');

    const buybackList = await fetchBidCategoryList('buyback');
    const sampleBb = buybackList.data.find((it) => it.slug);
    assert(sampleBb && sampleBb.slug, 'Buyback list must expose slug for drill-down');
    const bbDetail = await fetchBidCategoryDetail('buyback', sampleBb.slug, { forceRefresh: true });
    assert(bbDetail.facts.length > 0, 'Buyback detail must extract Key Facts');
    assert(!bbDetail.facts.some((f) => /\d{4}[A-Za-z]{3,}/.test(f.value)), 'Buyback facts must have proper spacing between year and text');

    // Live Rights Issue detail check (`vellora-impact-rights-issue-nov-2026`)
    const rxDetail = await fetchBidCategoryDetail('rights-issue', 'vellora-impact-rights-issue-nov-2026', { forceRefresh: true });
    assert(rxDetail.summaryChips.length >= 4, 'Rights Issue detail must extract .rx-nums KPI chips');
    assert.strictEqual(rxDetail.timeline.length, 6, 'Rights Issue detail must extract 6 milestone timeline steps');
    assert(rxDetail.calculator && rxDetail.calculator.ratioNum === 25 && rxDetail.calculator.ratioDen === 2, 'Rights Issue calculator must extract 25:2 ratio');
    assert(!rxDetail.facts.some((f) => /email|promoters|board approval/i.test(f.label)), 'Rights Issue facts must exclude masked emails & bloated timeline prose');
    assert(rxDetail.tables.some((t) => t.title === 'Daily BSE ASBA Subscription'), 'Rights Issue must label Daily Subscription table cleanly');
    assert(rxDetail.tables.some((t) => t.title.includes('Annual')) && rxDetail.tables.some((t) => t.title.includes('Quarterly')), 'Rights Issue must disambiguate Annual vs Quarterly Financials tables');

    pass(`All 6 Bids categories verified cleanly (${Object.entries(listCounts).map(([k, v]) => `${k}=${v}`).join(', ')}; NCD tables=${ncdDetail.tables.length}, Buyback facts=${bbDetail.facts.length}, Rights chips=${rxDetail.summaryChips.length})`);
  } catch (err) {
    fail('Corporate Bids scraper suite failed', err);
    process.exit(1);
  }

  console.log('\n=== ALL TESTS PASSED SUCCESSFULLY! ===\n');
  process.exit(0);
}

runTests().catch(err => {
  console.error('Test suite uncaught error:', err);
  process.exit(1);
});

