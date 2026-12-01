// src/domain/simulation/gold-bar-sim.types.ts
import type { StepExecutionReceipt, WorkflowStep } from '../../types/workflow.types.js';

export type SimRaidType = 'akasha' | 'pbhl';

export type SimPartyArchetype =
  | 'akasha_current_10step'
  | 'akasha_eresh_opt_9step'
  | 'pbhl_dark_old_12step'
  | 'pbhl_fire_opt_15step';

export type SimElement = 'Fire' | 'Water' | 'Earth' | 'Wind' | 'Light' | 'Dark' | 'Null';

export interface SimPhaseBand {
  minHpPctExclusive: number;
  maxHpPctInclusive: number;
  element: SimElement;
  fireMultiplier: number;
  darkMultiplier: number;
  triggerRiskPct: number;
}

export interface SimSkillState {
  character: number;
  skill: number;
  name: string;
  recast: number;
  maxRecast: number;
  available: boolean;
  needsTarget?: boolean;
}

export interface SimCharacterState {
  slot: 1 | 2 | 3 | 4;
  name: string;
  hp: number;
  maxHp: number;
  alive: boolean;
  isSubAlly?: boolean;
  skills: Record<1 | 2 | 3 | 4, SimSkillState>;
}

export interface SimDropOutcome {
  blueChest: boolean;
  blueChestRate: number;
  goldBar: boolean;
  goldBarFromBlueChest: boolean;
  goldBarFromHostOrMvp: boolean;
  eternitySand: boolean;
}

export interface SimRaidRoom {
  raidId: string;
  raidType: SimRaidType;
  questId: string;
  chapterId: string;
  bossName: string;
  maxHp: number;
  currentHp: number;
  hpPct: number;
  currentPlayers: number;
  maxPlayers: number;
  createdAtMs: number;
  elapsedSec: number;
  remainingSec: number;
  hostAbandoned: boolean;
  burnPctPerSec: number;
  joinRatePerSec: number;
  hasEnded: boolean;
  isJoined: boolean;
  myJoinedAtMs: number;
  myTurn: number;
  myDamage: number;
  myHonors: number;
  partyDead: boolean;
  enemyElement: SimElement;
  summonAvailable: boolean;
  pendingClaimed: boolean;
  dropOutcome?: SimDropOutcome;
}

export interface SimNetworkEventSpec {
  url: string;
  status: number;
  json: Record<string, any>;
}

export type SimBlindspotScenarioId =
  | 'BS-01'
  | 'BS-02'
  | 'BS-03'
  | 'BS-04'
  | 'BS-05'
  | 'BS-06'
  | 'BS-07'
  | 'BS-08'
  | 'BS-09'
  | 'BS-10'
  | 'BS-11'
  | 'BS-12'
  | 'BS-13'
  | 'BS-14'
  | 'BS-15';

export interface SimFaultInjectionConfig {
  /** Override deck slide at supporter screen to test DeckVerify auto-switching / rejection */
  wrongInitialDeckPriority?: number;
  /** Remove archetype's primary supporter summon from supporter pool */
  missingPrimarySupporter?: boolean;
  /** Make first click on supporter/room encounter a raid that already ended/filled */
  raceRoomDiesBeforeEnter?: boolean;
  /** Populate finder with dying/stalled/over-capped rooms alongside or before good rooms */
  finderPreset?: 'normal' | 'all_dying_or_stalled' | 'race_before_enter';
  /** Simulate N active lingering raids before starting (e.g. 3 triggers 3-raid backup limit) */
  initialActiveJoinedCount?: number;
  /** Simulate N unclaimed completed raids before starting (e.g. 5 triggers pending limit) */
  initialPendingCount?: number;
  /** Starting EP (0 forces Soul Berry replenishment flow) */
  initialEp?: number;
  /** Override whether autoBerry replenishment is allowed */
  autoBerry?: boolean;
  /** Force specific PBHL HP% on join (e.g. 75 = Water phase, 55 = Wind phase) */
  forcePbhlHpPct?: number;
  /** Drop network response packet once for the first skill cast (to verify fallback/fast path) */
  dropSkillNetworkOnce?: boolean;
  /** Drop network response packet once for normal_attack_result.json (verifies reload recovery + dedupe) */
  dropAttackNetworkOnce?: boolean;
  /** Trigger server ability/summon lockout popup once and recover on retry */
  serverLockoutOnce?: boolean;
  /** Delay confirm_result poll as pre-fix engine did (3.5s) to measure regression vs fix */
  simulateSlowConfirmPoll?: boolean;
  /** Delay pre-reload skill settle as pre-fix engine did to measure regression vs fix */
  simulateSlowSkillSettle?: boolean;
  /** Force enemy defeat mid-burst so confirm_result claims result popup / loot */
  forceBossDiesOnAttack?: boolean;
  /** Inject Gold Bar drop when boss dies */
  injectGoldBarOnKill?: boolean;
  /** Force party wipe on attack step (tests WIPED_CHEERED handling) */
  forcePartyWipeOnAttack?: boolean;
  /** Inject fatal "death" word into quick_call name to verify abort sentinel safeguard */
  injectMandatoryDeathName?: boolean;
  /** Fail quick_call network & mutation to test mandatory death abort vs normal resilience */
  failQuickCallOnce?: boolean;
  /** Force a specific skill step to already be on cooldown before click */
  forceSkillPreCooldown?: { character: number; skill: number };
  /** Simulate GBF Finder .disable cooldown (ms) after navigation/refresh, starting on Slot 3 for PBHL */
  finderSlotDisableCooldownMs?: number;
}

export interface SimWorldConfig {
  seed?: number;
  raidType: SimRaidType;
  partyArchetype: SimPartyArchetype;
  /** Simulated run budget in virtual ms */
  baseNavMs?: number;
  faults?: SimFaultInjectionConfig;
}

export interface SimRunMetrics {
  runNumber: number;
  raidId: string;
  raidType: SimRaidType;
  partyArchetype: SimPartyArchetype;
  durationSimMs: number;
  durationWallMs: number;
  honors: number;
  damage: number;
  turns: number;
  outcome: string;
  blueChest: boolean;
  goldBar: boolean;
  eternitySand: boolean;
  hadTurn2: boolean;
  hadLockoutOrRetry: boolean;
  confirmResultElapsedMs: number;
  reloadCount: number;
  stepReceipts?: StepExecutionReceipt[];
  stepsExecuted?: WorkflowStep[];
  errors: string[];
}

export interface SimAggregateStats {
  raidType: SimRaidType;
  partyArchetype: SimPartyArchetype;
  runs: number;
  completedRuns: number;
  avgDurationSec: number;
  p50DurationSec: number;
  p95DurationSec: number;
  avgHonors: number;
  p10Honors: number;
  blueChestCount: number;
  blueChestRatePct: number;
  goldBarCount: number;
  goldBarRatePct: number;
  eternitySandCount: number;
  runsPerHour: number;
  honorsPerHour: number;
  goldBarsPerHour: number;
  expectedGoldBarsPerHour: number;
  blueChestTargetMetRatePct: number;
  turn2FallbackRatePct: number;
  fatalAborts: number;
  results: SimRunMetrics[];
}

export interface SimBlindspotResult {
  id: SimBlindspotScenarioId;
  title: string;
  passed: boolean;
  durationMs: number;
  details: string;
}

export interface SimComparisonReport {
  runsPerStrategy: number;
  seed: number;
  akashaBefore: SimAggregateStats;
  akashaAfter: SimAggregateStats;
  pbhlBefore: SimAggregateStats;
  pbhlAfter: SimAggregateStats;
}
