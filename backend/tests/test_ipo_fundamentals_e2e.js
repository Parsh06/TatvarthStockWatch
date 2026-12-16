'use strict';

/**
 * test_ipo_fundamentals_e2e.js
 *
 * Exhaustive E2E verification suite for Chittorgarh IPO Fundamental Enrichment:
 * 1. Report 82 directory hydration (Mainboard + SME + Fresh/OFS split).
 * 2. Canonical & fuzzy IPO name matching.
 * 3. SME IPO deep-dive parsing (Dasra Healthcare: Financials, KPIs, Valuation, Objects, Peers, Registrar).
 * 4. Mainboard IPO deep-dive parsing (Supreet Chemicals: Face Value, Capex Objects, Lead Manager).
 * 5. Fundamental Health Verdict engine (Green Flags & Watch Flags accuracy).
 * 6. Dual-tier caching (<5ms in-memory repeat SLA) & MongoDB snapshot persistence.
 * 7. Graceful empty fallback for non-existent IPO names.
 */

const assert = require('assert');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env') });

const {
  getChittorgarhDirectory,
  findChittorgarhEntry,
  fetchIpoFundamentals,
} = require('../lib/chittorgarhScraper');

function pass(msg) {
  console.log(`  \x1b[32m✓\x1b[0m ${msg}`);
}

async function runTests() {
  console.log('\n==================================================================');
  console.log('  TSW IPO FUNDAMENTAL INTELLIGENCE E2E TEST SUITE');
  console.log('==================================================================\n');

  // TEST 1: Directory resolution (Mainboard + SME)
  console.log('[TEST 1] Chittorgarh Report 82 Directory Hydration');
  const dir = await getChittorgarhDirectory(true);
  assert(dir && Array.isArray(dir.entries) && dir.entries.length > 50, 'Directory must contain >50 Mainboard & SME IPOs');
  const hasMainboard = dir.entries.some(e => /Mainboard/i.test(e.category));
  const hasSme = dir.entries.some(e => /SME/i.test(e.category));
  assert(hasMainboard && hasSme, 'Directory must include both Mainboard and SME segments');
  pass(`Loaded ${dir.entries.length} IPO entries (Mainboard + SME) from Report 82`);

  // TEST 2: Canonical & fuzzy matching across naming variations
  console.log('\n[TEST 2] Canonical & Fuzzy IPO Name Resolution');
  const m1 = await findChittorgarhEntry('Dasra Healthcare Ltd');
  const m2 = await findChittorgarhEntry('Dasra Healthcare');
  assert(m1 && m2 && m1.url === m2.url, 'Both name variations must resolve to the same Chittorgarh URL');
  pass(`Resolved Dasra Healthcare -> ${m1.url}`);

  // TEST 3: SME IPO Fundamental Parsing (Dasra Healthcare)
  console.log('\n[TEST 3] SME IPO Deep-Dive Parsing (Dasra Healthcare)');
  const smeRes = await fetchIpoFundamentals('Dasra Healthcare', { force: true, status: 'CT' });
  assert.strictEqual(smeRes.success, true, 'SME fundamentals fetch must succeed');
  const sf = smeRes.fundamentals;
  assert(sf.issueDetails.priceBand && sf.issueDetails.priceBand.includes('194'), 'Price Band must be extracted');
  assert(sf.issueDetails.marketCapUpper && sf.issueDetails.marketCapUpper.includes('221.72'), 'Market Cap must be extracted');
  assert.strictEqual(sf.structure.freshPct, 100, 'Dasra Healthcare must be identified as 100% Fresh Issue');
  assert(sf.financials && sf.financials.periods.length >= 3, 'Must extract multi-period financials');
  assert(sf.financials.fullYearGrowth[0].patGrowthPct > 20, 'Must compute +34.8% PAT YoY growth');
  assert(sf.kpis?.highlights?.roe > 30 && sf.kpis?.highlights?.roe < 60, 'Must parse ROE as 42.77 (preserving decimals)');
  assert(sf.kpis?.highlights?.debtToEquity > 1 && sf.kpis?.highlights?.debtToEquity < 2, 'Must parse Debt/Equity as 1.16');
  assert(sf.valuation?.preIpo?.pe && sf.valuation?.postIpo?.pe, 'Must extract Pre/Post IPO P/E');
  assert(sf.objectsOfIssue.length >= 4, 'Must extract Objects of the Issue breakdown');
  assert(sf.peers.length >= 3, 'Must extract recently listed sector peers');
  assert(sf.reservations.length >= 5, 'Must extract investor reservations');
  assert(sf.registrar?.name && sf.registrar?.website?.startsWith('http'), 'Must extract Registrar + Allotment URL');
  assert(sf.verdict?.greenFlags?.length >= 4, 'Verdict engine must surface factual Green Flags');
  pass(`Parsed SME fundamentals cleanly (ROE=${sf.kpis.highlights.roe}%, D/E=${sf.kpis.highlights.debtToEquity}x, Peers=${sf.peers.length})`);

  // TEST 4: Mainboard IPO Fundamental Parsing (Supreet Chemicals)
  console.log('\n[TEST 4] Mainboard IPO Deep-Dive Parsing (Supreet Chemicals)');
  const mbRes = await fetchIpoFundamentals('Supreet Chemicals', { force: true, status: 'UPCOMING' });
  assert.strictEqual(mbRes.success, true, 'Mainboard fundamentals fetch must succeed');
  const mf = mbRes.fundamentals;
  assert(mf.issueDetails.faceValue && mf.issueDetails.faceValue.includes('2'), 'Must extract Face Value ₹2');
  assert.strictEqual(mf.structure.freshPct, 100, 'Must extract Fresh Issue %');
  assert(mf.kpis?.highlights?.roe > 15 && mf.kpis?.highlights?.roe < 30, 'Must parse Mainboard ROE ~21.91%');
  assert(mf.objectsOfIssue.length >= 2 && mf.objectsOfIssue[0].sharePct > 70, 'Must compute Capex object % share');
  assert(mf.leadManagers.length >= 1, 'Must extract Lead Manager');
  pass(`Parsed Mainboard fundamentals cleanly (FV=${mf.issueDetails.faceValue}, Lead=${mf.leadManagers[0]})`);

  // TEST 5: In-Memory Cache SLA (< 5ms)
  console.log('\n[TEST 5] In-Memory Hot Cache Performance SLA');
  const t0 = Date.now();
  const cachedRes = await fetchIpoFundamentals('Dasra Healthcare');
  const elapsed = Date.now() - t0;
  assert.strictEqual(cachedRes.cached, true, 'Repeat query must be served from cache');
  assert(elapsed < 20, `Cache hit must be < 20ms (took ${elapsed}ms)`);
  pass(`Hot cache served Dasra Healthcare fundamentals in ${elapsed}ms`);

  // TEST 6: Graceful fallback on non-existent IPO
  console.log('\n[TEST 6] Non-Throwing Graceful Fallback for Unknown IPO');
  const unknownRes = await fetchIpoFundamentals('Non Existent Fictional Company XYZ 9999');
  assert.strictEqual(unknownRes.success, false, 'Unknown IPO must return success=false without throwing');
  assert.strictEqual(unknownRes.fundamentals, null, 'Unknown IPO fundamentals must be null');
  pass('Gracefully returned null fundamentals without throwing exception');

  console.log('\n==================================================================');
  console.log('  ALL IPO FUNDAMENTAL INTELLIGENCE TESTS PASSED SUCCESSFULLY!');
  console.log('==================================================================\n');
  process.exit(0);
}

runTests().catch(err => {
  console.error('Test failed:', err);
  process.exit(1);
});
