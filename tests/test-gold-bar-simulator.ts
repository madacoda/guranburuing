// tests/test-gold-bar-simulator.ts
import assert from 'assert';
import { goldBarSimulator } from '../src/services/simulation/index.js';

console.log('========================================================================');
console.log('   Gold Bar Akasha & PBHL Full Simulator & Blindspot Test Suite         ');
console.log('========================================================================\n');

console.log('--- 1. Running All 15 Real-Engine Blindspot Scenarios (BS-01 .. BS-15) ---');
const blindspots = await goldBarSimulator.runBlindspotAuditSuite();
for (const b of blindspots) {
  console.log(`  [${b.passed ? 'PASS' : 'FAIL'}] ${b.id} (${b.durationMs}ms): ${b.title} -> ${b.details}`);
  assert(b.passed, `Blindspot ${b.id} failed: ${b.details}`);
}
assert.strictEqual(blindspots.length, 15, 'Expected exactly 15 blindspot scenarios');
console.log('  ✅ [PASS] 15/15 blindspot scenarios passed through real UniversalWorkflowEngine & services\n');

console.log('--- 2. Running 50-Run Comparison Suite (Before vs After Akasha & PBHL) ---');
const report = await goldBarSimulator.runComparisonSuite({ runs: 50, seed: 2026 });

// Akasha assertions: > 30% speedup, >= 1.5M avg honors, higher expected GB/hr
const akashaSpeedup = (report.akashaBefore.avgDurationSec - report.akashaAfter.avgDurationSec) / report.akashaBefore.avgDurationSec;
console.log(
  `  Akasha: ${report.akashaBefore.avgDurationSec.toFixed(2)}s (${report.akashaBefore.expectedGoldBarsPerHour.toFixed(3)} GB/hr) -> ` +
  `${report.akashaAfter.avgDurationSec.toFixed(2)}s (${report.akashaAfter.expectedGoldBarsPerHour.toFixed(3)} GB/hr) | Speedup=${(akashaSpeedup * 100).toFixed(1)}%`
);
assert(akashaSpeedup > 0.3, `Expected Akasha >30% faster, got ${(akashaSpeedup * 100).toFixed(1)}%`);
assert(report.akashaAfter.avgHonors >= 1_500_000, `Expected Akasha optimized avgHonors >= 1.5M, got ${report.akashaAfter.avgHonors}`);
assert(
  report.akashaAfter.expectedGoldBarsPerHour > report.akashaBefore.expectedGoldBarsPerHour,
  'Expected optimized Akasha expectedGoldBarsPerHour > legacy baseline'
);

// PBHL assertions: Fire Deck 83 faster, higher honors, higher blue chest target hit %, higher expected GB/hr than old Dark
console.log(
  `  PBHL:   ${report.pbhlBefore.avgDurationSec.toFixed(2)}s, Honors=${report.pbhlBefore.avgHonors.toLocaleString()}, Target%=${report.pbhlBefore.blueChestTargetMetRatePct}% (${report.pbhlBefore.expectedGoldBarsPerHour.toFixed(3)} GB/hr) -> ` +
  `${report.pbhlAfter.avgDurationSec.toFixed(2)}s, Honors=${report.pbhlAfter.avgHonors.toLocaleString()}, Target%=${report.pbhlAfter.blueChestTargetMetRatePct}% (${report.pbhlAfter.expectedGoldBarsPerHour.toFixed(3)} GB/hr)`
);
assert(
  report.pbhlAfter.avgDurationSec < report.pbhlBefore.avgDurationSec,
  'Expected Fire Deck 83 PBHL faster than Dark 12-step baseline'
);
assert(
  report.pbhlAfter.avgHonors > report.pbhlBefore.avgHonors,
  'Expected Fire Deck 83 PBHL avgHonors > old Dark baseline'
);
assert(
  report.pbhlAfter.blueChestTargetMetRatePct >= report.pbhlBefore.blueChestTargetMetRatePct,
  'Expected Fire Deck 83 PBHL >= 1.5M target rate >= Dark baseline'
);
assert(
  report.pbhlAfter.expectedGoldBarsPerHour > report.pbhlBefore.expectedGoldBarsPerHour,
  'Expected Fire Deck 83 PBHL expectedGoldBarsPerHour > old Dark baseline'
);
console.log('  ✅ [PASS] Monte Carlo comparison validated improvements for both Akasha & PBHL\n');

console.log('--- 3. Verifying End-to-End Real-Engine Loop Parity (1 Run Each) ---');
const akReal = await goldBarSimulator.runMonteCarlo({ raidType: 'akasha', partyArchetype: 'akasha_eresh_opt_9step', runs: 1, seed: 99, useRealEngine: true });
const pbReal = await goldBarSimulator.runMonteCarlo({ raidType: 'pbhl', partyArchetype: 'pbhl_fire_opt_15step', runs: 1, seed: 99, useRealEngine: true });
assert.strictEqual(akReal.completedRuns, 1);
assert.strictEqual(pbReal.completedRuns, 1);
assert(akReal.avgHonors >= 1_500_000, `Expected real-engine Akasha run >= 1.5M honors, got ${akReal.avgHonors}`);
assert(pbReal.avgHonors >= 1_500_000, `Expected real-engine PBHL run >= 1.5M honors, got ${pbReal.avgHonors}`);
console.log(`  ✅ [PASS] Real-engine runs completed (Akasha=${akReal.avgHonors.toLocaleString()} pt, PBHL=${pbReal.avgHonors.toLocaleString()} pt)\n`);

console.log('--- 4. Verifying One-Time Per-Scope DeckVerify Caching Regression ---');
{
  const { TemplateParser } = await import('../src/templates/template-parser.js');
  const pbhlTmpl = TemplateParser.loadTemplate('gb-pbhl');

  await goldBarSimulator.withIsolatedEngine(
    pbhlTmpl,
    { raidType: 'pbhl', partyArchetype: 'pbhl_fire_opt_15step', seed: 4444 },
    async ({ world, adapter, engine }) => {
      let verifyCalls = 0;
      const origVerify = engine.questNavigation.ensureTargetDeckSelectedAndVerified.bind(engine.questNavigation);
      engine.questNavigation.ensureTargetDeckSelectedAndVerified = async () => {
        verifyCalls++;
        return await origVerify();
      };

      // A. Failed mount must NOT mark deck verified
      const origWaitMount = engine.combatResolution.waitForBattleToMount.bind(engine.combatResolution);
      engine.combatResolution.waitForBattleToMount = async () => false;
      adapter.syncUiFromWorld();
      const failedStart = await engine.questNavigation.selectSupporterAndStartQuest(false, true);
      assert.strictEqual(failedStart, false, 'Simulated failed mount should return false');
      assert.strictEqual(verifyCalls, 1, 'Failed mount run still attempted DeckVerify');

      // B. Restore normal mount: Run 1 verifies once; Run 2 in same Slot 4 skips DeckVerify
      engine.combatResolution.waitForBattleToMount = origWaitMount;
      world.tickWorld(260);
      world.claimAllPending();
      world.resetForNewRun();
      adapter.syncUiFromWorld();
      const run1Ok = await engine.questNavigation.selectSupporterAndStartQuest(false, true);
      assert.strictEqual(run1Ok, true, 'Run 1 after failed mount must start cleanly');
      assert.strictEqual(verifyCalls, 2, 'Run 1 must verify deck since failed mount did not cache');

      world.tickWorld(260);
      world.claimAllPending();
      world.resetForNewRun();
      adapter.syncUiFromWorld();
      const run2Ok = await engine.questNavigation.selectSupporterAndStartQuest(false, true);
      assert.strictEqual(run2Ok, true, 'Run 2 in same Slot 4 scope must start cleanly');
      assert.strictEqual(verifyCalls, 2, 'Run 2 in same Slot 4 scope must skip DeckVerify completely');

      // C. Switching to a different Finder slot (e.g. Slot 3) verifies once for that new slot
      world.tickWorld(260);
      world.claimAllPending();
      world.resetForNewRun();
      adapter.syncUiFromWorld();
      const runSlot3Ok = await engine.questNavigation.joinAssistRaidAndStartQuest(3, true);
      assert.strictEqual(runSlot3Ok, true, 'Switch to Slot 3 scope must start cleanly');
      assert.strictEqual(verifyCalls, 3, 'New raid slot scope must verify once');

      world.tickWorld(260);
      world.claimAllPending();
      world.resetForNewRun();
      adapter.syncUiFromWorld();
      const runSlot3AgainOk = await engine.questNavigation.joinAssistRaidAndStartQuest(3, true);
      assert.strictEqual(runSlot3AgainOk, true, 'Repeat run in Slot 3 must start cleanly');
      assert.strictEqual(verifyCalls, 3, 'Repeat run in Slot 3 must skip DeckVerify');
    }
  );
  console.log('  ✅ [PASS] Verified DeckVerify runs once per raid slot/quest scope and skips repeats safely\n');
}

console.log('========================================================================');
console.log('🎉 ALL GOLD BAR SIMULATOR & BLINDSPOT TESTS PASSED (100%)');
console.log('========================================================================\n');
