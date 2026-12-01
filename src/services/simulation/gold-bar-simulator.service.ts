// src/services/simulation/gold-bar-simulator.service.ts
import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import type {
  SimAggregateStats,
  SimBlindspotResult,
  SimComparisonReport,
  SimPartyArchetype,
  SimRaidType,
  SimRunMetrics,
  SimWorldConfig
} from '../../domain/simulation/index.js';
import type { WorkflowTemplate } from '../../types/workflow.types.js';
import { TemplateParser } from '../../templates/template-parser.js';
import { UniversalWorkflowEngine } from '../../engines/universal-workflow.engine.js';
import { RaidEvaluator, RaidVelocityTracker, type RaidCandidate } from '../../engines/raid-evaluator.js';
import { goldBarTracker } from '../telemetry/gold-bar-tracker.service.js';
import { eternitySandTracker } from '../telemetry/eternity-sand-tracker.service.js';
import { discordDmRelay } from '../../relay/discord-dm-relay.js';
import { discordPresence } from '../../relay/discord-presence.js';
import { computeBlueChestProbability, createSeededRng, GoldBarRaidWorld } from './gold-bar-raid-world.service.js';
import { MockGbfPageAdapter } from './mock-gbf-page.adapter.js';

export interface MonteCarloOptions {
  raidType: SimRaidType;
  partyArchetype: SimPartyArchetype;
  runs?: number;
  seed?: number;
  useRealEngine?: boolean;
}

export interface ComparisonOptions {
  runs?: number;
  seed?: number;
  useRealEngine?: boolean;
}

function percentile(sortedAsc: number[], p: number): number {
  if (sortedAsc.length === 0) return 0;
  const idx = Math.min(sortedAsc.length - 1, Math.max(0, Math.floor((sortedAsc.length - 1) * p)));
  return sortedAsc[idx];
}

function buildStats(
  raidType: SimRaidType,
  partyArchetype: SimPartyArchetype,
  results: SimRunMetrics[],
  fatalAborts = 0
): SimAggregateStats {
  const runs = results.length;
  const completedRuns = results.filter(r => r.outcome !== 'ABORTED').length;
  const durationsSec = results.map(r => r.durationSimMs / 1000).sort((a, b) => a - b);
  const honorsArr = results.map(r => r.honors).sort((a, b) => a - b);

  const avgDurationSec =
    durationsSec.length > 0 ? durationsSec.reduce((a, b) => a + b, 0) / durationsSec.length : 0;
  const p50DurationSec = percentile(durationsSec, 0.5);
  const p95DurationSec = percentile(durationsSec, 0.95);
  const avgHonors = honorsArr.length > 0 ? Math.round(honorsArr.reduce((a, b) => a + b, 0) / honorsArr.length) : 0;
  const p10Honors = Math.round(percentile(honorsArr, 0.1));

  const blueChestCount = results.filter(r => r.blueChest).length;
  const goldBarCount = results.filter(r => r.goldBar).length;
  const eternitySandCount = results.filter(r => r.eternitySand).length;
  const targetMetCount = results.filter(r => r.honors >= 1_500_000).length;
  const turn2Count = results.filter(r => r.hadTurn2).length;

  const runsPerHour = avgDurationSec > 0 ? 3600 / avgDurationSec : 0;
  const honorsPerHour = runsPerHour * avgHonors;
  const goldBarsPerHour = runs > 0 ? (goldBarCount / runs) * runsPerHour : 0;

  // Analytical expected GB/hr using exact Blue Chest + Host/MVP physics to eliminate small-sample noise
  const targetRef = raidType === 'akasha' ? 1_450_000 : 1_450_000;
  const blueChestGbRate = raidType === 'akasha' ? 0.02 : 0.023;
  const hostMvpRate = raidType === 'akasha' ? 0.0015 : 0.003;
  const avgExpectedGbPerRun =
    results.length > 0
      ? results.reduce((sum, r) => {
          const bcProb = computeBlueChestProbability(r.honors, targetRef);
          return sum + bcProb * blueChestGbRate + (r.honors >= 1_500_000 ? hostMvpRate : 0);
        }, 0) / results.length
      : 0;
  const expectedGoldBarsPerHour = avgExpectedGbPerRun * runsPerHour;

  return {
    raidType,
    partyArchetype,
    runs,
    completedRuns,
    avgDurationSec: Math.round(avgDurationSec * 100) / 100,
    p50DurationSec: Math.round(p50DurationSec * 100) / 100,
    p95DurationSec: Math.round(p95DurationSec * 100) / 100,
    avgHonors,
    p10Honors,
    blueChestCount,
    blueChestRatePct: runs > 0 ? Math.round((blueChestCount / runs) * 1000) / 10 : 0,
    goldBarCount,
    goldBarRatePct: runs > 0 ? Math.round((goldBarCount / runs) * 1000) / 10 : 0,
    eternitySandCount,
    runsPerHour: Math.round(runsPerHour * 10) / 10,
    honorsPerHour: Math.round(honorsPerHour),
    goldBarsPerHour: Math.round(goldBarsPerHour * 1000) / 1000,
    expectedGoldBarsPerHour: Math.round(expectedGoldBarsPerHour * 1000) / 1000,
    blueChestTargetMetRatePct: runs > 0 ? Math.round((targetMetCount / runs) * 1000) / 10 : 0,
    turn2FallbackRatePct: runs > 0 ? Math.round((turn2Count / runs) * 1000) / 10 : 0,
    fatalAborts,
    results
  };
}

function buildLegacyBaselineTemplate(archetype: SimPartyArchetype): WorkflowTemplate {
  if (archetype === 'akasha_current_10step') {
    const base = TemplateParser.loadTemplate('gb-akasha');
    return {
      ...base,
      name: 'Sim Baseline - Akasha Old 10-Step',
      speedProfile: 'fast',
      telemetryMode: 'off',
      steps: [
        { code: 'wait_element', name: 'Wait Load', target: '.btn-attack-start', timeoutMs: 5000 },
        { code: 'quick_call', name: 'Quick Summon Call (Legacy)', ensureCast: true, waitForNetwork: 'summon_result.json' },
        { code: 'skill', name: 'C4S1', character: 4, skill: 1, ensureCast: true, waitForNetwork: 'ability_result.json' },
        { code: 'skill', name: 'C4S3 -> C1', character: 4, skill: 3, targetCharacter: 1, ensureCast: true, waitForNetwork: 'ability_result.json' },
        { code: 'skill', name: 'C4S4', character: 4, skill: 4, ensureCast: true, waitForNetwork: 'ability_result.json' },
        { code: 'skill', name: 'C2S1', character: 2, skill: 1, ensureCast: true, waitForNetwork: 'ability_result.json' },
        { code: 'skill', name: 'C3S1', character: 3, skill: 1, ensureCast: true, waitForNetwork: 'ability_result.json' },
        { code: 'attack', name: 'Attack', ensureCast: true, waitForNetwork: 'normal_attack_result.json' },
        { code: 'reload', name: 'Reload' },
        { code: 'confirm_result', name: 'Confirm Result' }
      ]
    };
  }

  if (archetype === 'pbhl_dark_old_12step') {
    const base = TemplateParser.loadTemplate('gb-pbhl');
    return {
      ...base,
      name: 'Sim Baseline - PBHL Old Dark 12-Step',
      element: 'Dark',
      deckPriority: 133,
      supporterPriority: ['Hades'],
      speedProfile: 'fast',
      telemetryMode: 'off',
      steps: [
        { code: 'wait_element', name: 'Wait Load', target: '.btn-attack-start', timeoutMs: 5000 },
        { code: 'quick_call', name: 'Quick Summon Call (Legacy)', ensureCast: true, waitForNetwork: 'summon_result.json' },
        { code: 'skill', name: 'C4S1', character: 4, skill: 1, ensureCast: true, waitForNetwork: 'ability_result.json' },
        { code: 'skill', name: 'C4S3 -> C1', character: 4, skill: 3, targetCharacter: 1, ensureCast: true, waitForNetwork: 'ability_result.json' },
        { code: 'skill', name: 'C4S4', character: 4, skill: 4, ensureCast: true, waitForNetwork: 'ability_result.json' },
        { code: 'skill', name: 'C2S1', character: 2, skill: 1, ensureCast: true, waitForNetwork: 'ability_result.json' },
        { code: 'skill', name: 'C3S1', character: 3, skill: 1, ensureCast: true, waitForNetwork: 'ability_result.json' },
        { code: 'attack', name: 'Attack 1', ensureCast: true, waitForNetwork: 'normal_attack_result.json' },
        { code: 'reload', name: 'Reload 1' },
        { code: 'attack', name: 'Attack 2', ensureCast: true, waitForNetwork: 'normal_attack_result.json' },
        { code: 'reload', name: 'Reload 2' },
        { code: 'confirm_result', name: 'Confirm Result' }
      ]
    };
  }

  return TemplateParser.loadTemplate(archetype === 'akasha_eresh_opt_9step' ? 'gb-akasha' : 'gb-pbhl');
}

export class GoldBarSimulatorService {
  /**
   * Executes an operation with global trackers, Discord alerts, and workspace logs isolated.
   */
  public async withIsolatedEngine<T>(
    template: WorkflowTemplate,
    worldConfig: SimWorldConfig,
    fn: (ctx: {
      world: GoldBarRaidWorld;
      adapter: MockGbfPageAdapter;
      engine: UniversalWorkflowEngine;
      tempLogPath: string;
    }) => Promise<T>
  ): Promise<T> {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gbf-sim-'));
    const tempLogPath = path.join(tempDir, 'sim.md');

    const origRecordGb = goldBarTracker.recordDrop.bind(goldBarTracker);
    const origRecordSand = eternitySandTracker.recordDrop.bind(eternitySandTracker);
    const origDmConfigured = discordDmRelay.isConfigured.bind(discordDmRelay);
    const origPresenceUpdate = discordPresence.updateStatus.bind(discordPresence);

    (goldBarTracker as any).recordDrop = async () => null;
    (eternitySandTracker as any).recordDrop = async () => null;
    (discordDmRelay as any).isConfigured = () => false;
    (discordPresence as any).updateStatus = () => {};

    const world = new GoldBarRaidWorld(worldConfig);
    const adapter = new MockGbfPageAdapter(world);
    adapter.installGlobals();

    const safeTemplate: WorkflowTemplate = {
      ...template,
      logPath: tempLogPath,
      humanMotor: false,
      stopOnCaptcha: false
    };
    const mockSentinel = {
      assertSafe: async () => {},
      inspectForVerification: async () => false,
      isArmed: false,
      setSessionContext: () => {}
    } as any;

    const engine = new UniversalWorkflowEngine(adapter.page, mockSentinel, safeTemplate, 'sim-acc1');
    (engine as any).appendRunLog = () => {};
    (engine as any).ensureLogDirExists = () => {};
    (engine.ctx.alertRelay as any).sendEmergencyAlert = async () => false;
    (engine.combatResolution as any).broadcastGoldBarFound = async () => {};
    (engine.combatResolution as any).broadcastEternitySandFound = async () => {};

    try {
      return await fn({ world, adapter, engine, tempLogPath });
    } finally {
      try {
        engine.telemetry.detachResponseListener();
      } catch {
        // ignore
      }
      adapter.uninstallGlobals();
      (goldBarTracker as any).recordDrop = origRecordGb;
      (eternitySandTracker as any).recordDrop = origRecordSand;
      (discordDmRelay as any).isConfigured = origDmConfigured;
      (discordPresence as any).updateStatus = origPresenceUpdate;
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  }

  /**
   * Executes one or more full runs via the REAL UniversalWorkflowEngine + MockGbfPageAdapter.
   */
  public async runEngineSimulation(options: MonteCarloOptions): Promise<SimAggregateStats> {
    const runs = options.runs ?? 5;
    const seed = options.seed ?? 2026;
    const template = buildLegacyBaselineTemplate(options.partyArchetype);
    const faults =
      options.partyArchetype === 'akasha_current_10step' || options.partyArchetype === 'pbhl_dark_old_12step'
        ? { simulateSlowConfirmPoll: true, simulateSlowSkillSettle: true }
        : {};

    return await this.withIsolatedEngine(
      template,
      { seed, raidType: options.raidType, partyArchetype: options.partyArchetype, faults },
      async ({ world, adapter, engine, tempLogPath }) => {
        const results: SimRunMetrics[] = [];
        let prevSimClock = 0;

        for (let i = 1; i <= runs; i++) {
          world.resetForNewRun();
          adapter.syncUiFromWorld();
          const wallStart = Date.now();
          engine.ctx.state.stopRequested = false;

          await engine.runLoop({ runs: 1, logPath: tempLogPath, autoReplenishAp: false, autoReplenishEp: true });
          const durationWallMs = Date.now() - wallStart;
          const durationSimMs = Math.max(1000, world.simClockMs - prevSimClock);
          prevSimClock = world.simClockMs;

          const room = world.activeRoom;
          const drop = room?.dropOutcome || (room ? world.rollRoomDrop(room) : undefined);
          results.push({
            runNumber: i,
            raidId: room?.raidId || 'N/A',
            raidType: options.raidType,
            partyArchetype: options.partyArchetype,
            durationSimMs,
            durationWallMs,
            honors: engine.ctx.state.currentScore,
            damage: room?.myDamage || engine.ctx.state.currentScore * 100,
            turns: world.attackCountThisTurn,
            outcome: engine.ctx.state.currentBattleOutcome || 'PENDING',
            blueChest: Boolean(drop?.blueChest),
            goldBar: Boolean(drop?.goldBar),
            eternitySand: Boolean(drop?.eternitySand),
            hadTurn2: world.attackCountThisTurn >= 2,
            hadLockoutOrRetry: world.hadLockoutOrRetry,
            confirmResultElapsedMs: world.confirmResultElapsedMs,
            reloadCount: world.reloadCount,
            stepReceipts: engine.ctx.state.lastRunAuditReport?.receipts,
            errors: []
          });
        }

        return buildStats(options.raidType, options.partyArchetype, results);
      }
    );
  }

  /**
   * Executes fast deterministic calibrated Monte Carlo iterations across realistic room/phase variance.
   */
  public runCalibratedMonteCarlo(options: MonteCarloOptions): SimAggregateStats {
    const runs = options.runs ?? 50;
    const seed = options.seed ?? 2026;
    const rng = createSeededRng(seed);
    const faults =
      options.partyArchetype === 'akasha_current_10step' || options.partyArchetype === 'pbhl_dark_old_12step'
        ? { simulateSlowConfirmPoll: true, simulateSlowSkillSettle: true }
        : {};
    const world = new GoldBarRaidWorld({
      seed,
      raidType: options.raidType,
      partyArchetype: options.partyArchetype,
      faults
    });

    const results: SimRunMetrics[] = [];
    for (let i = 1; i <= runs; i++) {
      world.resetForNewRun();
      if (world.activeJoinedRaids.length >= 3) {
        world.tickWorld(260);
      }
      if (world.pendingRaids.length >= 4) {
        world.claimAllPending();
      }
      const startClock = world.simClockMs;
      let room = world.finderRooms.find(r => !r.hasEnded && r.hpPct >= 25 && r.currentPlayers < r.maxPlayers);
      if (!room) {
        world.refreshFinderRooms();
        room = world.finderRooms[0];
      }
      const joined = world.attemptJoinFinderRoom(room.raidId);
      if (!joined.ok) {
        world.tickWorld(260);
        world.claimAllPending();
        world.attemptJoinFinderRoom(room.raidId);
      }
      if (world.epRemaining <= 0) {
        world.useSoulBerry();
      }
      world.startSelectedRaid();

      world.castQuickCall();
      if (
        options.partyArchetype === 'akasha_eresh_opt_9step' ||
        options.partyArchetype === 'pbhl_fire_opt_15step'
      ) {
        world.performReload();
      }

      if (options.partyArchetype === 'akasha_current_10step') {
        world.castSkill(4, 1);
        world.castSkill(4, 3, 1);
        world.castSkill(4, 4);
        world.castSkill(2, 1);
        world.castSkill(3, 1);
        world.executeAttack();
        world.performReload();
      } else if (options.partyArchetype === 'akasha_eresh_opt_9step') {
        world.castSkill(4, 4);
        world.castSkill(2, 1);
        world.castSkill(3, 1);
        world.executeAttack();
        world.performReload();
      } else if (options.partyArchetype === 'pbhl_dark_old_12step') {
        world.castSkill(4, 1);
        world.castSkill(4, 3, 1);
        world.castSkill(4, 4);
        world.castSkill(2, 1);
        world.castSkill(3, 1);
        world.executeAttack();
        world.performReload();
        world.executeAttack();
        world.performReload();
      } else {
        // pbhl_fire_opt_15step: Turn 1 burst with reloads after C3S3 & C1S3 -> exit_if_score (1.5M) -> optional Turn 2
        world.castSkill(4, 4);
        world.castSkill(4, 1);
        world.castSkill(3, 3);
        world.performReload();
        world.castSkill(1, 3);
        world.performReload();
        world.executeAttack();
        world.performReload();
        if (room.myHonors < 1_500_000) {
          world.castSkill(1, 1);
          world.castSkill(2, 1);
          world.executeAttack();
          world.performReload();
        }
      }

      world.finishConfirmResult();
      const drop = world.rollRoomDrop(room);
      const jitterMs = Math.round((rng() * 2 - 1) * 1800);
      const durationSimMs = Math.max(12_000, world.simClockMs - startClock + jitterMs);

      results.push({
        runNumber: i,
        raidId: room.raidId,
        raidType: options.raidType,
        partyArchetype: options.partyArchetype,
        durationSimMs,
        durationWallMs: 1,
        honors: room.myHonors,
        damage: room.myDamage,
        turns: world.attackCountThisTurn,
        outcome: room.hasEnded ? 'WIN' : 'PENDING',
        blueChest: drop.blueChest,
        goldBar: drop.goldBar,
        eternitySand: drop.eternitySand,
        hadTurn2: world.attackCountThisTurn >= 2,
        hadLockoutOrRetry: false,
        confirmResultElapsedMs: world.confirmResultElapsedMs,
        reloadCount: world.reloadCount,
        errors: []
      });
    }

    return buildStats(options.raidType, options.partyArchetype, results);
  }

  public async runMonteCarlo(options: MonteCarloOptions): Promise<SimAggregateStats> {
    if (options.useRealEngine) {
      return await this.runEngineSimulation(options);
    }
    return this.runCalibratedMonteCarlo(options);
  }

  public async runComparisonSuite(options: ComparisonOptions = {}): Promise<SimComparisonReport> {
    const runsPerStrategy = options.runs ?? 50;
    const seed = options.seed ?? 2026;
    const useRealEngine = Boolean(options.useRealEngine);

    const [akashaBefore, akashaAfter, pbhlBefore, pbhlAfter] = await Promise.all([
      this.runMonteCarlo({ raidType: 'akasha', partyArchetype: 'akasha_current_10step', runs: runsPerStrategy, seed, useRealEngine }),
      this.runMonteCarlo({ raidType: 'akasha', partyArchetype: 'akasha_eresh_opt_9step', runs: runsPerStrategy, seed, useRealEngine }),
      this.runMonteCarlo({ raidType: 'pbhl', partyArchetype: 'pbhl_dark_old_12step', runs: runsPerStrategy, seed, useRealEngine }),
      this.runMonteCarlo({ raidType: 'pbhl', partyArchetype: 'pbhl_fire_opt_15step', runs: runsPerStrategy, seed, useRealEngine })
    ]);

    return {
      runsPerStrategy,
      seed,
      akashaBefore,
      akashaAfter,
      pbhlBefore,
      pbhlAfter
    };
  }

  /**
   * Executes all 15 blindspot verification scenarios through real UniversalWorkflowEngine & engine services.
   */
  public async runBlindspotAuditSuite(): Promise<SimBlindspotResult[]> {
    const scenarios: Array<{ id: SimBlindspotResult['id']; title: string; run: () => Promise<string> }> = [
      { id: 'BS-01', title: 'No "death" substring in production quick_call + fatal abort trap check', run: () => this.bs01DeathNameTrap() },
      { id: 'BS-02', title: 'Wrong active party deck auto-switches to target deck (133 Akasha / 83 PBHL)', run: () => this.bs02DeckMismatch() },
      { id: 'BS-03', title: 'Missing supporter rejected under strictSupporter, fallback works otherwise', run: () => this.bs03SupporterFallback() },
      { id: 'BS-04', title: 'Quick call + reload completes KO swap (Nier C4 & Alanaan C4)', run: () => this.bs04QuickCallSwap() },
      { id: 'BS-05', title: 'handleSkill fast-confirm skips settle poll when next step is reload', run: () => this.bs05SkillFastConfirm() },
      { id: 'BS-06', title: 'RaidEvaluator & RaidVelocityTracker reject dying/stalled/overcapped + race recovery', run: () => this.bs06RoomFilterAndRace() },
      { id: 'BS-07', title: '3-raid backup limit & 5-pending unclaimed sweep claim all pending cleanly', run: () => this.bs07LimitsAndPendingSweep() },
      { id: 'BS-08', title: 'PBHL Water phase (75% HP) falls through exit_if_score into Turn 2 >= 1.5M', run: () => this.bs08PbhlWaterTurn2Fallback() },
      { id: 'BS-09', title: 'PBHL Wind phase (55% HP) hits >= 1.5M Turn 1 & exits early cleanly', run: () => this.bs09PbhlWindEarlyExit() },
      { id: 'BS-10', title: 'Targeted skill (C4S3->C1) modal + lockout popup recovery + pre-cooldown check', run: () => this.bs10TargetAndLockout() },
      { id: 'BS-11', title: 'EP depleted triggers Soul Berry replenish when autoBerry enabled, refuses when off', run: () => this.bs11EpSoulBerry() },
      { id: 'BS-12', title: 'handleConfirmResult fast-exits alive assist raid & claims Gold Bar on kill', run: () => this.bs12ConfirmResultFastExitAndLoot() },
      { id: 'BS-13', title: 'Party wipe triggers cheer recovery (WIPED_CHEERED) cleanly', run: () => this.bs13PartyWipeCheer() },
      { id: 'BS-14', title: 'Unacknowledged attack triggers 1 verification reload & deduplicates next reload', run: () => this.bs14AttackReloadDedupe() },
      { id: 'BS-15', title: 'telemetryMode off + turbo speed + Blue Chest/Gold Bar probability scaling', run: () => this.bs15TelemetryOffAndDropCurve() }
    ];

    const out: SimBlindspotResult[] = [];
    for (const s of scenarios) {
      const start = Date.now();
      try {
        const details = await s.run();
        out.push({ id: s.id, title: s.title, passed: true, durationMs: Date.now() - start, details });
      } catch (err: any) {
        out.push({
          id: s.id,
          title: s.title,
          passed: false,
          durationMs: Date.now() - start,
          details: err?.message || String(err)
        });
      }
    }
    return out;
  }

  private async bs01DeathNameTrap(): Promise<string> {
    const akasha = TemplateParser.loadTemplate('gb-akasha');
    const pbhl = TemplateParser.loadTemplate('gb-pbhl');

    for (const tmpl of [akasha, pbhl]) {
      for (const st of tmpl.steps) {
        if ((st.code === 'quick_call' || st.code === 'summon') && (st.name || '').toLowerCase().includes('death')) {
          throw new Error(`Unsafe "death" substring found in ${tmpl.name}: ${st.name}`);
        }
      }
    }

    // Mutate a temporary copy to prove the engine's mandatory Death summon safeguard STILL traps when named "death"
    const deathTmpl: WorkflowTemplate = {
      ...akasha,
      steps: [
        { code: 'wait_element', name: 'Wait', target: '.btn-attack-start', timeoutMs: 2000 },
        { code: 'quick_call', name: 'Mandatory Death Summon', ensureCast: true, waitForNetwork: 'summon_result.json' },
        { code: 'confirm_result', name: 'Confirm Result' }
      ]
    };

    const aborted = await this.withIsolatedEngine(
      deathTmpl,
      { raidType: 'akasha', partyArchetype: 'akasha_eresh_opt_9step', seed: 101 },
      async ({ world, engine }) => {
        const room = world.finderRooms[0];
        world.attemptJoinFinderRoom(room.raidId);
        world.startSelectedRaid();
        engine.combatExecution.handleQuickCall = async () => false;
        const ok = await (engine as any).executeStepPipeline(1);
        return { ok, fatalStepAbort: Boolean((engine.ctx.state as any).fatalStepAbort), stopRequested: engine.ctx.state.stopRequested };
      }
    );

    assert.strictEqual(aborted.ok, false, 'Mandatory Death quick_call failure must return false');
    assert.strictEqual(aborted.fatalStepAbort, true, 'Mandatory Death quick_call must set fatalStepAbort=true');
    assert.strictEqual(aborted.stopRequested, true, 'Mandatory Death quick_call must set stopRequested=true');
    return 'Production templates clean; mandatory "death" trap verified fatalStepAbort=true on failure.';
  }

  private async bs02DeckMismatch(): Promise<string> {
    const akasha = TemplateParser.loadTemplate('gb-akasha');
    const pbhl = TemplateParser.loadTemplate('gb-pbhl');

    const akDeck = await this.withIsolatedEngine(
      akasha,
      { raidType: 'akasha', partyArchetype: 'akasha_eresh_opt_9step', seed: 201, faults: { wrongInitialDeckPriority: 11 } },
      async ({ world, adapter, engine }) => {
        adapter.syncUiFromWorld();
        const ok = await engine.questNavigation.selectSupporterAndStartQuest(false, true);
        return { ok, finalDeck: world.currentDeckPriority };
      }
    );
    assert.strictEqual(akDeck.ok, true, 'Akasha must recover from Deck 11 mismatch and start battle');
    assert.strictEqual(akDeck.finalDeck, 133, `Expected Akasha switched to Deck 133, got ${akDeck.finalDeck}`);

    const pbDeck = await this.withIsolatedEngine(
      pbhl,
      { raidType: 'pbhl', partyArchetype: 'pbhl_fire_opt_15step', seed: 202, faults: { wrongInitialDeckPriority: 11 } },
      async ({ world, adapter, engine }) => {
        adapter.syncUiFromWorld();
        const ok = await engine.questNavigation.selectSupporterAndStartQuest(false, true);
        return { ok, finalDeck: world.currentDeckPriority };
      }
    );
    assert.strictEqual(pbDeck.ok, true, 'PBHL must recover from Deck 11 mismatch and start battle');
    assert.strictEqual(pbDeck.finalDeck, 83, `Expected PBHL switched to Deck 83, got ${pbDeck.finalDeck}`);
    return 'Auto-switched initial Deck 11 -> 133 (Akasha) and Deck 11 -> 83 (PBHL).';
  }

  private async bs03SupporterFallback(): Promise<string> {
    const pbhl = TemplateParser.loadTemplate('gb-pbhl');
    const strictBlocked = await this.withIsolatedEngine(
      { ...pbhl, strictSupporter: true },
      { raidType: 'pbhl', partyArchetype: 'pbhl_fire_opt_15step', seed: 301, faults: { missingPrimarySupporter: true } },
      async ({ world, engine }) => {
        world.attemptJoinFinderRoom(world.finderRooms[0].raidId);
        return await engine.questNavigation.selectSupporterCard(['Agni']);
      }
    );
    assert.strictEqual(strictBlocked, false, 'strictSupporter=true must reject missing Agni');

    const relaxedAllowed = await this.withIsolatedEngine(
      { ...pbhl, strictSupporter: false },
      { raidType: 'pbhl', partyArchetype: 'pbhl_fire_opt_15step', seed: 302, faults: { missingPrimarySupporter: true } },
      async ({ world, engine }) => {
        world.attemptJoinFinderRoom(world.finderRooms[0].raidId);
        return await engine.questNavigation.selectSupporterCard(['Agni']);
      }
    );
    assert.strictEqual(relaxedAllowed, true, 'strictSupporter=false must allow fallback supporter');
    return 'strictSupporter rejected fallback cleanly; non-strict selected Colossus/fallback.';
  }

  private async bs04QuickCallSwap(): Promise<string> {
    const akasha = TemplateParser.loadTemplate('gb-akasha');
    const akRes = await this.withIsolatedEngine(
      akasha,
      { raidType: 'akasha', partyArchetype: 'akasha_eresh_opt_9step', seed: 401 },
      async ({ world, engine, tempLogPath }) => {
        await engine.runLoop({ runs: 1, logPath: tempLogPath, autoReplenishAp: false, autoReplenishEp: true });
        return {
          c4Name: world.characters[4].name,
          swapped: world.alliesSwapped,
          skills: [...world.skillsCastThisRun],
          honors: engine.ctx.state.currentScore
        };
      }
    );
    assert.strictEqual(akRes.swapped, true);
    assert.strictEqual(akRes.c4Name, 'Nier');
    assert(akRes.skills.includes('C4S4') && akRes.skills.includes('C2S1') && akRes.skills.includes('C3S1'));

    const pbhl = TemplateParser.loadTemplate('gb-pbhl');
    const pbRes = await this.withIsolatedEngine(
      pbhl,
      { raidType: 'pbhl', partyArchetype: 'pbhl_fire_opt_15step', seed: 402, faults: { forcePbhlHpPct: 55 } },
      async ({ world, engine, tempLogPath }) => {
        await engine.runLoop({ runs: 1, logPath: tempLogPath, autoReplenishAp: false, autoReplenishEp: true });
        return {
          c4Name: world.characters[4].name,
          swapped: world.alliesSwapped,
          skills: [...world.skillsCastThisRun]
        };
      }
    );
    assert.strictEqual(pbRes.swapped, true);
    assert.strictEqual(pbRes.c4Name, 'Alanaan');
    assert(pbRes.skills.includes('C4S4') && pbRes.skills.includes('C4S1') && pbRes.skills.includes('C3S3') && pbRes.skills.includes('C1S3'));
    return `Akasha swapped->${akRes.c4Name} (${akRes.skills.join(',')}); PBHL swapped->${pbRes.c4Name} (${pbRes.skills.join(',')}).`;
  }

  private async bs05SkillFastConfirm(): Promise<string> {
    const akasha = TemplateParser.loadTemplate('gb-akasha');
    const fastTmpl: WorkflowTemplate = {
      ...akasha,
      telemetryMode: 'off',
      speedProfile: 'turbo',
      steps: [
        { code: 'skill', name: 'C3S1 before reload', character: 3, skill: 1, ensureCast: true, waitForNetwork: 'ability_result.json' },
        { code: 'reload', name: 'Reload F5' }
      ]
    };

    const res = await this.withIsolatedEngine(
      fastTmpl,
      { raidType: 'akasha', partyArchetype: 'akasha_eresh_opt_9step', seed: 501 },
      async ({ world, engine }) => {
        world.attemptJoinFinderRoom(world.finderRooms[0].raidId);
        world.startSelectedRaid();
        engine.ctx.state.activeStepNum = 1;
        const t0 = Date.now();
        const ok = await engine.combatExecution.handleSkill(fastTmpl.steps[0]);
        const elapsedMs = Date.now() - t0;
        return { ok, elapsedMs, receipt: engine.ctx.state.lastStepReceipt };
      }
    );

    assert.strictEqual(res.ok, true);
    assert(res.elapsedMs < 500, `Expected fast-confirm before reload (<500ms), took ${res.elapsedMs}ms`);
    assert.strictEqual(res.receipt?.status, 'CONFIRMED_NETWORK');
    assert.strictEqual(res.receipt?.recastTransition, '0->cd');
    return `handleSkill skipped settle wait in ${res.elapsedMs}ms (receipt=${res.receipt?.recastTransition}).`;
  }

  private async bs06RoomFilterAndRace(): Promise<string> {
    RaidVelocityTracker.clear();
    const now = Date.now();
    // Simulate a fast-burning raid (80% -> 10% in 6s -> TTD < 2s)
    RaidVelocityTracker.recordObservation('raid-dying-fast', 80, 12, now - 6000);
    RaidVelocityTracker.recordObservation('raid-dying-fast', 10, 17, now);

    // Simulate a stalled 1-player room (84% -> 84% over 45s)
    RaidVelocityTracker.recordObservation('raid-stalled', 84, 1, now - 45000);
    RaidVelocityTracker.recordObservation('raid-stalled', 84, 1, now - 20000);
    RaidVelocityTracker.recordObservation('raid-stalled', 84, 1, now);

    const candidates: RaidCandidate[] = [
      { index: 0, raidId: 'raid-low-hp', hpPct: 12, players: 5, maxPlayers: 18, remainingTimeSec: 4000 },
      { index: 1, raidId: 'raid-overcap', hpPct: 75, players: 14, maxPlayers: 18, remainingTimeSec: 4000 },
      { index: 2, raidId: 'raid-dying-fast', hpPct: 10, players: 17, maxPlayers: 18, remainingTimeSec: 4000 },
      { index: 3, raidId: 'raid-stalled', hpPct: 84, players: 1, maxPlayers: 18, remainingTimeSec: 4000, hostAbandoned: true },
      { index: 4, raidId: 'raid-healthy', hpPct: 78, players: 4, maxPlayers: 18, remainingTimeSec: 5000 }
    ];

    const evalRes = RaidEvaluator.selectBestCandidate(candidates, {
      minHpPct: 25,
      maxHpPct: 100,
      minPlayers: 1,
      maxPlayers: 8,
      skipHostAbandoned: true
    });
    assert(evalRes.best, 'Expected healthy candidate to be selected');
    assert.strictEqual(evalRes.best.raidId, 'raid-healthy', `Expected raid-healthy, got ${evalRes.best.raidId}`);

    // Race-before-enter recovery via engine finder loop
    const akasha = TemplateParser.loadTemplate('gb-akasha');
    const raceOk = await this.withIsolatedEngine(
      akasha,
      { raidType: 'akasha', partyArchetype: 'akasha_eresh_opt_9step', seed: 602, faults: { finderPreset: 'race_before_enter' } },
      async ({ engine }) => {
        return await engine.questNavigation.joinAssistRaidAndStartQuest(3, true);
      }
    );
    assert.strictEqual(raceOk, true, 'Engine must recover from FULL_OR_ENDED race and join next Finder room');

    // Slot 4 .disable cooldown livelock regression (PBHL starting on Slot 3 under turbo profile)
    const pbhl = TemplateParser.loadTemplate('gb-pbhl');
    const cooldownSwitchOk = await this.withIsolatedEngine(
      pbhl,
      {
        raidType: 'pbhl',
        partyArchetype: 'pbhl_fire_opt_15step',
        seed: 603,
        faults: { finderSlotDisableCooldownMs: 650 }
      },
      async ({ engine, world }) => {
        const ok = await engine.questNavigation.joinAssistRaidAndStartQuest(4, true);
        return { ok, raidType: world.activeRoom?.raidType, questId: world.activeRoom?.questId };
      }
    );
    assert.strictEqual(cooldownSwitchOk.ok, true, 'PBHL turbo must wait out .disable cooldown and switch Slot 3 -> Slot 4');
    assert.strictEqual(cooldownSwitchOk.questId, '301061', 'PBHL must join quest 301061 after Slot 4 switch');

    return `Selected ${evalRes.best.raidId} over 4 poisoned rooms; recovered from race_before_enter and Slot 4 .disable cooldown.`;
  }

  private async bs07LimitsAndPendingSweep(): Promise<string> {
    const akasha = TemplateParser.loadTemplate('gb-akasha');

    // 1. 5 pending battles claim sweep
    const swept = await this.withIsolatedEngine(
      akasha,
      { raidType: 'akasha', partyArchetype: 'akasha_eresh_opt_9step', seed: 701, faults: { initialPendingCount: 5 } },
      async ({ world, engine, tempLogPath }) => {
        assert.strictEqual(world.pendingRaids.length, 5);
        await engine.milestoneSweeper.claimPendingBattles(tempLogPath, 0, akasha.questUrl);
        return world.pendingRaids.filter(r => !r.pendingClaimed).length;
      }
    );
    assert.strictEqual(swept, 0, 'claimPendingBattles must clear all 5 unclaimed battles');

    // 2. 3-raid backup limit modal detection
    const modalKind = await this.withIsolatedEngine(
      akasha,
      { raidType: 'akasha', partyArchetype: 'akasha_eresh_opt_9step', seed: 702, faults: { initialActiveJoinedCount: 3 } },
      async ({ world, engine }) => {
        world.attemptJoinFinderRoom(world.finderRooms[0].raidId);
        return await engine.questNavigation.waitForSupporterOrModal(500);
      }
    );
    assert.strictEqual(modalKind, 'ACTIVE_RAID_LIMIT_3');
    return 'Cleared 5 pending unclaimed battles via MilestoneSweeper; detected ACTIVE_RAID_LIMIT_3 modal.';
  }

  private async bs08PbhlWaterTurn2Fallback(): Promise<string> {
    const pbhl = TemplateParser.loadTemplate('gb-pbhl');
    const res = await this.withIsolatedEngine(
      pbhl,
      { raidType: 'pbhl', partyArchetype: 'pbhl_fire_opt_15step', seed: 801, faults: { forcePbhlHpPct: 79.5 } },
      async ({ world, engine, tempLogPath }) => {
        await engine.runLoop({ runs: 1, logPath: tempLogPath, autoReplenishAp: false, autoReplenishEp: true });
        return {
          attacks: world.attackCountThisTurn,
          honors: engine.ctx.state.currentScore,
          skills: [...world.skillsCastThisRun]
        };
      }
    );

    assert.strictEqual(res.attacks, 2, `Expected Water phase (75% HP) to execute 2 turns, got ${res.attacks}`);
    assert(res.skills.includes('C1S1') || res.skills.includes('C2S1'), 'Expected Turn 2 skills to fire in Water phase');
    assert(res.honors >= 1_500_000, `Expected honors >= 1,500,000 after Turn 2 fallback, got ${res.honors}`);
    return `PBHL Water (75% HP) fell back cleanly to Turn 2 (${res.skills.join(',')}), honors=${res.honors.toLocaleString()}.`;
  }

  private async bs09PbhlWindEarlyExit(): Promise<string> {
    const pbhl = TemplateParser.loadTemplate('gb-pbhl');
    const res = await this.withIsolatedEngine(
      pbhl,
      { raidType: 'pbhl', partyArchetype: 'pbhl_fire_opt_15step', seed: 901, faults: { forcePbhlHpPct: 55 } },
      async ({ world, engine, tempLogPath }) => {
        await engine.runLoop({ runs: 1, logPath: tempLogPath, autoReplenishAp: false, autoReplenishEp: true });
        return {
          attacks: world.attackCountThisTurn,
          honors: engine.ctx.state.currentScore,
          skills: [...world.skillsCastThisRun],
          finalHash: world.currentHash
        };
      }
    );

    assert.strictEqual(res.attacks, 1, `Expected Wind phase (55% HP) to exit after Turn 1, got ${res.attacks}`);
    assert(!res.skills.includes('C2S1'), 'Turn 2 Zeta S1 must be skipped after exit_if_score >= 1.5M');
    assert(res.honors >= 1_500_000, `Expected Turn 1 Wind honors >= 1.5M, got ${res.honors}`);
    assert(res.finalHash.includes('#quest/assist'), `Expected return to #quest/assist, got ${res.finalHash}`);
    return `PBHL Wind (55% HP) hit ${res.honors.toLocaleString()} honors in 1 turn and exited early.`;
  }

  private async bs10TargetAndLockout(): Promise<string> {
    const legacy = buildLegacyBaselineTemplate('akasha_current_10step');
    const targetOk = await this.withIsolatedEngine(
      legacy,
      {
        raidType: 'akasha',
        partyArchetype: 'akasha_current_10step',
        seed: 1001,
        faults: { serverLockoutOnce: true }
      },
      async ({ world, engine }) => {
        world.attemptJoinFinderRoom(world.finderRooms[0].raidId);
        world.startSelectedRaid();
        world.castQuickCall(); // swap Ewiyar -> Nier
        engine.ctx.state.activeStepNum = 4; // C4S3 -> C1
        const c4s3Step = legacy.steps[3];
        const ok = await engine.combatExecution.handleSkill(c4s3Step);
        return { ok, skills: [...world.skillsCastThisRun], hadRetry: world.hadLockoutOrRetry };
      }
    );
    assert.strictEqual(targetOk.ok, true, 'C4S3 -> C1 must survive lockout popup and select ally target');
    assert(targetOk.skills.includes('C4S3->C1'), `Expected C4S3->C1 in cast log: ${targetOk.skills}`);
    assert.strictEqual(targetOk.hadRetry, true);
    return `Targeted C4S3->C1 recovered from lockout popup (${targetOk.skills.join(',')}).`;
  }

  private async bs11EpSoulBerry(): Promise<string> {
    const pbhl = TemplateParser.loadTemplate('gb-pbhl');

    const denied = await this.withIsolatedEngine(
      pbhl,
      { raidType: 'pbhl', partyArchetype: 'pbhl_fire_opt_15step', seed: 1101, faults: { initialEp: 0, autoBerry: false } },
      async ({ world, adapter, engine }) => {
        adapter.syncUiFromWorld();
        return await engine.questNavigation.selectSupporterAndStartQuest(false, false);
      }
    );
    assert.strictEqual(denied, false, 'autoReplenishEp=false must abort when EP is 0');

    const replenished = await this.withIsolatedEngine(
      pbhl,
      { raidType: 'pbhl', partyArchetype: 'pbhl_fire_opt_15step', seed: 1102, faults: { initialEp: 0, autoBerry: true } },
      async ({ world, adapter, engine }) => {
        adapter.syncUiFromWorld();
        const ok = await engine.questNavigation.selectSupporterAndStartQuest(false, true);
        return { ok, epAfter: world.epRemaining };
      }
    );
    assert.strictEqual(replenished.ok, true, 'autoReplenishEp=true must consume Soul Berry & start raid');
    assert(replenished.epAfter >= 4, `Expected EP >= 4 after Soul Berry + start (-1), got ${replenished.epAfter}`);
    return `Denied EP=0 when autoBerry off; replenished & started (EP=${replenished.epAfter}) when on.`;
  }

  private async bs12ConfirmResultFastExitAndLoot(): Promise<string> {
    const akasha = TemplateParser.loadTemplate('gb-akasha');

    // Alive assist raid fast-exit
    const aliveFast = await this.withIsolatedEngine(
      akasha,
      { raidType: 'akasha', partyArchetype: 'akasha_eresh_opt_9step', seed: 1201 },
      async ({ world, engine }) => {
        world.attemptJoinFinderRoom(world.finderRooms[0].raidId);
        world.startSelectedRaid();
        const t0 = Date.now();
        await engine.combatResolution.handleConfirmResult();
        return {
          elapsedMs: Date.now() - t0,
          outcome: engine.ctx.state.currentBattleOutcome,
          hash: world.currentHash
        };
      }
    );
    assert(aliveFast.elapsedMs < 900, `Alive assist confirm_result must fast-exit < 900ms, took ${aliveFast.elapsedMs}ms`);
    assert.strictEqual(aliveFast.outcome, 'PENDING');
    assert(aliveFast.hash.includes('#quest/assist'));

    // Boss dies mid-burst -> Gold Bar DOM check
    const killedLoot = await this.withIsolatedEngine(
      akasha,
      {
        raidType: 'akasha',
        partyArchetype: 'akasha_eresh_opt_9step',
        seed: 1202,
        faults: { forceBossDiesOnAttack: true, injectGoldBarOnKill: true }
      },
      async ({ world, engine }) => {
        world.attemptJoinFinderRoom(world.finderRooms[0].raidId);
        world.startSelectedRaid();
        await engine.combatExecution.handleAttack({ code: 'attack', waitForNetwork: 'normal_attack_result.json' });
        await engine.combatResolution.handleConfirmResult();
        return {
          goldBars: engine.ctx.state.totalGoldBarsAccumulated,
          blueChests: engine.ctx.state.totalBlueChestsAccumulated
        };
      }
    );
    assert.strictEqual(killedLoot.goldBars, 1, 'Expected Gold Bar DOM drop counted when boss died');
    assert(killedLoot.blueChests >= 1);
    return `Alive [PENDING] fast-exited in ${aliveFast.elapsedMs}ms; boss-kill path captured Gold Bar + Blue Chest.`;
  }

  private async bs13PartyWipeCheer(): Promise<string> {
    const akasha = TemplateParser.loadTemplate('gb-akasha');
    const wipeRes = await this.withIsolatedEngine(
      akasha,
      { raidType: 'akasha', partyArchetype: 'akasha_eresh_opt_9step', seed: 1301, faults: { forcePartyWipeOnAttack: true } },
      async ({ world, engine }) => {
        world.attemptJoinFinderRoom(world.finderRooms[0].raidId);
        world.startSelectedRaid();
        await engine.combatExecution.handleAttack({ code: 'attack', waitForNetwork: 'normal_attack_result.json' });
        await engine.combatResolution.handleConfirmResult();
        return {
          outcome: engine.ctx.state.currentBattleOutcome,
          revivedC1: world.characters[1].alive,
          hash: world.currentHash
        };
      }
    );
    assert.strictEqual(wipeRes.outcome, 'WIPED_CHEERED');
    assert.strictEqual(wipeRes.revivedC1, true);
    assert(wipeRes.hash.includes('#quest/assist'));
    return `Handled party wipe via Cheer -> outcome=${wipeRes.outcome}, returned to #quest/assist.`;
  }

  private async bs14AttackReloadDedupe(): Promise<string> {
    const akasha = TemplateParser.loadTemplate('gb-akasha');
    const dedupe = await this.withIsolatedEngine(
      akasha,
      { raidType: 'akasha', partyArchetype: 'akasha_eresh_opt_9step', seed: 1401, faults: { dropAttackNetworkOnce: true } },
      async ({ world, engine }) => {
        world.attemptJoinFinderRoom(world.finderRooms[0].raidId);
        world.startSelectedRaid();
        const atkOk = await engine.combatExecution.handleAttack({ code: 'attack', waitForNetwork: 'normal_attack_result.json' });
        const reloadsAfterAtk = world.reloadCount;
        await engine.combatExecution.handleReload({ code: 'reload' });
        const reloadsAfterReloadStep = world.reloadCount;
        return { atkOk, reloadsAfterAtk, reloadsAfterReloadStep, turn: engine.ctx.state.currentTurn };
      }
    );
    assert.strictEqual(dedupe.atkOk, true);
    assert.strictEqual(dedupe.reloadsAfterAtk, 1, 'Dropped attack packet must trigger 1 reload verification');
    assert.strictEqual(dedupe.reloadsAfterReloadStep, 1, 'Following reload step must deduplicate redundant reload');
    assert.strictEqual(dedupe.turn, 2);
    return `Unacknowledged attack reloaded once (Turn=${dedupe.turn}), next reload skipped (count=${dedupe.reloadsAfterReloadStep}).`;
  }

  private async bs15TelemetryOffAndDropCurve(): Promise<string> {
    const akasha = TemplateParser.loadTemplate('gb-akasha');
    const pbhl = TemplateParser.loadTemplate('gb-pbhl');

    assert.strictEqual(akasha.telemetryMode, 'off');
    assert.strictEqual(akasha.speedProfile, 'turbo');
    assert.strictEqual(pbhl.telemetryMode, 'off');
    assert.strictEqual(pbhl.speedProfile, 'turbo');

    const offCheck = await this.withIsolatedEngine(
      akasha,
      { raidType: 'akasha', partyArchetype: 'akasha_eresh_opt_9step', seed: 1501 },
      async ({ engine }) => engine.stepMonitor.isOffMode()
    );
    assert.strictEqual(offCheck, true);

    const lowProb = computeBlueChestProbability(850_000, 1_450_000);
    const fullProb = computeBlueChestProbability(1_550_000, 1_450_000);
    assert(lowProb < 0.6 && lowProb > 0.35, `Expected ~48% blue chest below threshold, got ${lowProb}`);
    assert.strictEqual(fullProb, 1.0, 'Expected 100% blue chest at >= 1.5M honors');
    return `telemetryMode=off + turbo verified; Blue Chest scaling ${Math.round(lowProb * 100)}% (850k) -> 100% (1.55M).`;
  }
}

export const goldBarSimulator = new GoldBarSimulatorService();
