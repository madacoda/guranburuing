// src/services/simulation/gold-bar-raid-world.service.ts
import type {
  SimCharacterState,
  SimDropOutcome,
  SimElement,
  SimPartyArchetype,
  SimPhaseBand,
  SimRaidRoom,
  SimRaidType,
  SimSkillState,
  SimWorldConfig
} from '../../domain/simulation/index.js';
import { decodeDeckPriority } from '../../engines/universal/quest-navigation.service.js';

export interface SimRaidSpec {
  raidType: SimRaidType;
  questId: string;
  chapterId: string;
  bossName: string;
  maxHp: number;
  maxPlayers: number;
  blueChestTargetHonors: number;
  blueChestGoldBarRate: number;
  hostOrMvpGoldBarRate: number;
  eternitySandRate: number;
}

export interface SimArchetypeProfile {
  archetype: SimPartyArchetype;
  raidType: SimRaidType;
  element: Exclude<SimElement, 'Null'>;
  deckPriority: number;
  deckName: string;
  leaderName: string;
  summonName: string;
  supporterName: string;
  supporterLevel: number;
  weaponAlt: string;
  frontlineNames: [string, string, string, string];
  subAlly4Name: string;
  /** Base Turn-1 honors before element phase multiplier and variance */
  turn1BaseHonors: number;
  /** Extra honors contributed by optional Turn-1 buff skills (e.g. C4S1, C4S3->C1) */
  turn1SkillVariance: number;
  /** Base Turn-2 honors when fallback executes */
  turn2BaseHonors: number;
  /** Base simulated cycle overheads (ms) */
  simTimingMs: {
    finderAndLoad: number;
    quickCallCast: number;
    quickCallNoReloadPenalty: number;
    reloadAction: number;
    skillCastBase: number;
    skillSettleBeforeReload: number;
    c4s3DoubleCaLockout: number;
    attackActionAndLockout: number;
    confirmResultAliveMs: number;
  };
}

export const SIM_RAID_SPECS: Record<SimRaidType, SimRaidSpec> = {
  akasha: {
    raidType: 'akasha',
    questId: '303251',
    chapterId: '303251',
    bossName: 'Akasha',
    maxHp: 1_250_000_000,
    maxPlayers: 18,
    blueChestTargetHonors: 1_450_000,
    blueChestGoldBarRate: 0.02,
    hostOrMvpGoldBarRate: 0.0015,
    eternitySandRate: 0.005
  },
  pbhl: {
    raidType: 'pbhl',
    questId: '301061',
    chapterId: '301061',
    bossName: 'Proto Bahamut (Impossible)',
    maxHp: 1_300_000_000,
    maxPlayers: 18,
    blueChestTargetHonors: 1_450_000,
    blueChestGoldBarRate: 0.023,
    hostOrMvpGoldBarRate: 0.003,
    eternitySandRate: 0.005
  }
};

export const PBHL_ELEMENT_PHASES: SimPhaseBand[] = [
  { minHpPctExclusive: 95, maxHpPctInclusive: 100, element: 'Dark', fireMultiplier: 1.0, darkMultiplier: 0.86, triggerRiskPct: 0.02 },
  { minHpPctExclusive: 87, maxHpPctInclusive: 95, element: 'Fire', fireMultiplier: 0.96, darkMultiplier: 0.86, triggerRiskPct: 0.02 },
  { minHpPctExclusive: 80, maxHpPctInclusive: 87, element: 'Earth', fireMultiplier: 1.0, darkMultiplier: 0.86, triggerRiskPct: 0.03 },
  { minHpPctExclusive: 70, maxHpPctInclusive: 80, element: 'Water', fireMultiplier: 0.52, darkMultiplier: 0.85, triggerRiskPct: 0.04 },
  { minHpPctExclusive: 60, maxHpPctInclusive: 70, element: 'Earth', fireMultiplier: 1.02, darkMultiplier: 0.86, triggerRiskPct: 0.04 },
  { minHpPctExclusive: 50, maxHpPctInclusive: 60, element: 'Wind', fireMultiplier: 1.38, darkMultiplier: 0.86, triggerRiskPct: 0.05 },
  { minHpPctExclusive: 0, maxHpPctInclusive: 50, element: 'Light', fireMultiplier: 1.04, darkMultiplier: 1.35, triggerRiskPct: 0.08 }
];

export const SIM_ARCHETYPE_PROFILES: Record<SimPartyArchetype, SimArchetypeProfile> = {
  akasha_current_10step: {
    archetype: 'akasha_current_10step',
    raidType: 'akasha',
    element: 'Dark',
    deckPriority: 133,
    deckName: 'Fire',
    leaderName: 'Fighter Origin',
    summonName: 'Yatima Lv250',
    supporterName: 'Hades',
    supporterLevel: 250,
    weaponAlt: 'Ereshkigal',
    frontlineNames: ['Gran', 'Ilsa', 'Seox', 'Ewiyar'],
    subAlly4Name: 'Nier',
    turn1BaseHonors: 1_780_000,
    turn1SkillVariance: 170_000,
    turn2BaseHonors: 520_000,
    simTimingMs: {
      finderAndLoad: 8_200,
      quickCallCast: 4_800,
      quickCallNoReloadPenalty: 4_200,
      reloadAction: 3_600,
      skillCastBase: 2_350,
      skillSettleBeforeReload: 1_100,
      c4s3DoubleCaLockout: 6_800,
      attackActionAndLockout: 7_200,
      confirmResultAliveMs: 4_500
    }
  },
  akasha_eresh_opt_9step: {
    archetype: 'akasha_eresh_opt_9step',
    raidType: 'akasha',
    element: 'Dark',
    deckPriority: 133,
    deckName: 'Fire',
    leaderName: 'Fighter Origin',
    summonName: 'Yatima Lv250',
    supporterName: 'Hades',
    supporterLevel: 250,
    weaponAlt: 'Ereshkigal',
    frontlineNames: ['Gran', 'Ilsa', 'Seox', 'Ewiyar'],
    subAlly4Name: 'Nier',
    turn1BaseHonors: 1_840_000,
    turn1SkillVariance: 120_000,
    turn2BaseHonors: 560_000,
    simTimingMs: {
      finderAndLoad: 5_400,
      quickCallCast: 1_450,
      quickCallNoReloadPenalty: 0,
      reloadAction: 2_350,
      skillCastBase: 1_450,
      skillSettleBeforeReload: 150,
      c4s3DoubleCaLockout: 0,
      attackActionAndLockout: 4_400,
      confirmResultAliveMs: 450
    }
  },
  pbhl_dark_old_12step: {
    archetype: 'pbhl_dark_old_12step',
    raidType: 'pbhl',
    element: 'Dark',
    deckPriority: 133,
    deckName: 'Fire',
    leaderName: 'Fighter Origin',
    summonName: 'Yatima Lv250',
    supporterName: 'Hades',
    supporterLevel: 250,
    weaponAlt: 'Ereshkigal',
    frontlineNames: ['Gran', 'Ilsa', 'Seox', 'Ewiyar'],
    subAlly4Name: 'Nier',
    turn1BaseHonors: 980_000,
    turn1SkillVariance: 100_000,
    turn2BaseHonors: 440_000,
    simTimingMs: {
      finderAndLoad: 8_200,
      quickCallCast: 4_800,
      quickCallNoReloadPenalty: 4_200,
      reloadAction: 3_600,
      skillCastBase: 2_350,
      skillSettleBeforeReload: 1_100,
      c4s3DoubleCaLockout: 6_800,
      attackActionAndLockout: 7_200,
      confirmResultAliveMs: 4_500
    }
  },
  pbhl_fire_opt_15step: {
    archetype: 'pbhl_fire_opt_15step',
    raidType: 'pbhl',
    element: 'Fire',
    deckPriority: 83,
    deckName: 'ubhlhs',
    leaderName: 'Sumaibito',
    summonName: 'Yatima Lv250',
    supporterName: 'Agni',
    supporterLevel: 250,
    weaponAlt: 'Sky Piercer',
    frontlineNames: ['Gran', 'Zeta', 'Percival', 'Orchid'],
    subAlly4Name: 'Alanaan',
    turn1BaseHonors: 1_680_000,
    turn1SkillVariance: 120_000,
    turn2BaseHonors: 640_000,
    simTimingMs: {
      finderAndLoad: 5_400,
      quickCallCast: 1_450,
      quickCallNoReloadPenalty: 0,
      reloadAction: 2_350,
      skillCastBase: 1_450,
      skillSettleBeforeReload: 150,
      c4s3DoubleCaLockout: 0,
      attackActionAndLockout: 4_600,
      confirmResultAliveMs: 450
    }
  }
};

/**
 * Deterministic Mulberry32 PRNG returning values in [0, 1).
 */
export function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function resolvePbhlPhase(hpPct: number): SimPhaseBand {
  for (const band of PBHL_ELEMENT_PHASES) {
    if (hpPct > band.minHpPctExclusive && hpPct <= band.maxHpPctInclusive) {
      return band;
    }
  }
  return PBHL_ELEMENT_PHASES[PBHL_ELEMENT_PHASES.length - 1];
}

export function computeBlueChestProbability(honors: number, targetHonors: number): number {
  if (honors <= 0) return 0;
  const ratio = honors / targetHonors;
  if (ratio >= 1) return 1.0;
  if (ratio <= 0.15) return ratio * 0.1;
  return Math.max(0.01, Math.min(0.99, Math.pow(ratio, 1.35)));
}

export function computeHonorsBucketMultiplier(
  rng: () => number,
  mean: number,
  spread = 0.08
): number {
  const jitter = (rng() * 2 - 1) * spread;
  return Math.max(0.5, mean * (1 + jitter));
}

export interface SupporterSlotCard {
  attr: string;
  label: string;
  level: number;
  text: string;
}

/**
 * Deterministic Stateful Raid World for Gold Bar Farm & Blindspot Simulation.
 */
export class GoldBarRaidWorld {
  public readonly rng: () => number;
  public readonly config: SimWorldConfig;
  public readonly raidSpec: SimRaidSpec;
  public readonly archetype: SimArchetypeProfile;

  public currentHash = 'https://game.granbluefantasy.jp/#quest/assist';
  public finderRooms: SimRaidRoom[] = [];
  public activeJoinedRaids: SimRaidRoom[] = [];
  public pendingRaids: SimRaidRoom[] = [];
  public activeRoom: SimRaidRoom | null = null;
  public selectedCandidate: SimRaidRoom | null = null;
  public characters: Record<1 | 2 | 3 | 4, SimCharacterState>;
  public alliesSwapped = false;
  public quickCallFired = false;
  public skillsCastThisRun: string[] = [];
  public attackCountThisTurn = 0;
  public currentDeckPriority: number;
  public activeModal: { kind: string; text: string } | null = null;
  public epRemaining: number;
  public simClockMs = 0;
  public reloadCount = 0;
  public confirmResultElapsedMs = 0;
  public hadLockoutOrRetry = false;
  public cheeredComplete = false;
  public pendingAttackReloadSync = false;
  private pendingHonorsSync = 0;
  public supporterCardsByAttr: Record<string, SupporterSlotCard[]> = {};

  private nextRaidSeq = 91000001;
  private raceConsumeUsed = false;
  private skillDropUsed = false;
  private attackDropUsed = false;
  private lockoutUsed = false;
  private quickCallFailUsed = false;
  private castBuffs: {
    sunDoubleStrike: boolean;
    alanaanS4: boolean;
    alanaanS1: boolean;
    percivalS3: boolean;
    tagTeam: boolean;
    nierS1: boolean;
    nierS3: boolean;
    nierS4: boolean;
    ilsaS1: boolean;
    seoxS1: boolean;
  } = this.createEmptyBuffs();

  constructor(config: SimWorldConfig) {
    this.config = config;
    this.rng = createSeededRng(config.seed ?? 42);
    this.raidSpec = SIM_RAID_SPECS[config.raidType];
    this.archetype = SIM_ARCHETYPE_PROFILES[config.partyArchetype];

    const faults = config.faults || {};
    this.currentDeckPriority = faults.wrongInitialDeckPriority ?? this.archetype.deckPriority;
    this.epRemaining = faults.initialEp ?? 25;
    this.characters = this.buildInitialCharacters();
    this.seedInitialWorldState();
  }

  private createEmptyBuffs() {
    return {
      sunDoubleStrike: false,
      alanaanS4: false,
      alanaanS1: false,
      percivalS3: false,
      tagTeam: false,
      nierS1: false,
      nierS3: false,
      nierS4: false,
      ilsaS1: false,
      seoxS1: false
    };
  }

  private buildInitialCharacters(): Record<1 | 2 | 3 | 4, SimCharacterState> {
    const names = this.archetype.frontlineNames;
    const preCd = this.config.faults?.forceSkillPreCooldown;
    const makeChar = (slot: 1 | 2 | 3 | 4, name: string): SimCharacterState => {
      const skills = {} as Record<1 | 2 | 3 | 4, SimSkillState>;
      for (const sk of [1, 2, 3, 4] as const) {
        const isPreCd = Boolean(preCd && preCd.character === slot && preCd.skill === sk);
        skills[sk] = {
          character: slot,
          skill: sk,
          name: `${name} S${sk}`,
          recast: isPreCd ? 5 : 0,
          maxRecast: 6,
          available: !isPreCd,
          needsTarget: slot === 4 && sk === 3 && this.archetype.element === 'Dark'
        };
      }
      return {
        slot,
        name,
        hp: 42000,
        maxHp: 42000,
        alive: true,
        skills
      };
    };

    return {
      1: makeChar(1, names[0]),
      2: makeChar(2, names[1]),
      3: makeChar(3, names[2]),
      4: makeChar(4, names[3])
    };
  }

  private seedInitialWorldState(): void {
    const faults = this.config.faults || {};

    const activeCount = faults.initialActiveJoinedCount ?? 0;
    for (let i = 0; i < activeCount; i++) {
      this.activeJoinedRaids.push(this.createRoom({ hpPct: 68, currentPlayers: 4, isJoined: true, burnPctPerSec: 0.4 }));
    }

    const pendingCount = faults.initialPendingCount ?? 0;
    for (let i = 0; i < pendingCount; i++) {
      const doneRoom = this.createRoom({ hpPct: 0, currentPlayers: 12, isJoined: true, hasEnded: true });
      doneRoom.myHonors = 1_750_000;
      doneRoom.dropOutcome = this.rollRoomDrop(doneRoom);
      this.pendingRaids.push(doneRoom);
    }

    this.refreshFinderRooms();
    this.buildSupporterPool();
  }

  public buildSupporterPool(): void {
    const missing = this.config.faults?.missingPrimarySupporter === true;
    const darkAttr = '6';
    const fireAttr = '1';
    const miscAttr = '0';

    const hadesList: SupporterSlotCard[] = missing && this.archetype.supporterName === 'Hades'
      ? [{ attr: darkAttr, label: 'Bahamut', level: 250, text: 'Lv250 Bahamut Rank 300' }]
      : [
          { attr: darkAttr, label: 'Hades', level: 250, text: 'Lv250 Hades Rank 350' },
          { attr: darkAttr, label: 'Bahamut', level: 250, text: 'Lv250 Bahamut Rank 320' }
        ];

    const agniList: SupporterSlotCard[] = missing && this.archetype.supporterName === 'Agni'
      ? [{ attr: fireAttr, label: 'Colossus Omega', level: 250, text: 'Lv250 Colossus Omega Rank 310' }]
      : [
          { attr: fireAttr, label: 'Agni', level: 250, text: 'Lv250 Agni Rank 350' },
          { attr: fireAttr, label: 'Shiva', level: 150, text: 'Lv150 Shiva Rank 300' }
        ];

    this.supporterCardsByAttr = {
      [fireAttr]: agniList,
      [darkAttr]: hadesList,
      [miscAttr]: [{ attr: miscAttr, label: 'Kaguya', level: 150, text: 'Lv150 Kaguya Rank 320' }]
    };
  }

  public createRoom(overrides: Partial<SimRaidRoom> = {}): SimRaidRoom {
    const raidId = String(this.nextRaidSeq++);
    const forcedPbhlHp = this.config.raidType === 'pbhl' ? this.config.faults?.forcePbhlHpPct : undefined;
    const rawHpPct = overrides.hpPct ?? forcedPbhlHp ?? Math.round((45 + this.rng() * 52) * 10) / 10;
    const hpPct = Math.max(0, Math.min(100, rawHpPct));
    const currentHp = Math.round((hpPct / 100) * this.raidSpec.maxHp);
    const element: SimElement =
      this.config.raidType === 'pbhl' ? resolvePbhlPhase(hpPct).element : 'Null';

    return {
      raidId,
      raidType: this.config.raidType,
      questId: this.raidSpec.questId,
      chapterId: this.raidSpec.chapterId,
      bossName: this.raidSpec.bossName,
      maxHp: this.raidSpec.maxHp,
      currentHp,
      hpPct,
      currentPlayers: overrides.currentPlayers ?? Math.max(1, Math.min(6, Math.floor(1 + this.rng() * 5))),
      maxPlayers: this.raidSpec.maxPlayers,
      createdAtMs: this.simClockMs,
      elapsedSec: overrides.elapsedSec ?? Math.floor(5 + this.rng() * 65),
      remainingSec: overrides.remainingSec ?? 5200,
      hostAbandoned: overrides.hostAbandoned ?? false,
      burnPctPerSec: overrides.burnPctPerSec ?? (forcedPbhlHp !== undefined ? 0.25 : 0.35 + this.rng() * 1.15),
      joinRatePerSec: overrides.joinRatePerSec ?? 0.1,
      hasEnded: overrides.hasEnded ?? hpPct <= 0,
      isJoined: overrides.isJoined ?? false,
      myJoinedAtMs: 0,
      myTurn: 1,
      myDamage: 0,
      myHonors: 0,
      partyDead: false,
      enemyElement: element,
      summonAvailable: true,
      pendingClaimed: false,
      ...overrides
    };
  }

  public refreshFinderRooms(): void {
    const preset = this.config.faults?.finderPreset || 'normal';
    if (preset === 'all_dying_or_stalled') {
      this.finderRooms = [
        this.createRoom({ hpPct: 9, currentPlayers: 14, burnPctPerSec: 4.5, hostAbandoned: false }),
        this.createRoom({ hpPct: 84, currentPlayers: 1, burnPctPerSec: 0, hostAbandoned: true }),
        this.createRoom({ hpPct: 72, currentPlayers: 17, burnPctPerSec: 5.5 }),
        this.createRoom({ hpPct: 78, currentPlayers: 3, burnPctPerSec: 0.7 })
      ];
      return;
    }

    if (preset === 'race_before_enter') {
      this.finderRooms = [
        this.createRoom({ hpPct: 86, currentPlayers: 4, burnPctPerSec: 0.8 }),
        this.createRoom({ hpPct: 91, currentPlayers: 3, burnPctPerSec: 0.7 })
      ];
      return;
    }

    this.finderRooms = [
      this.createRoom(),
      this.createRoom(),
      this.createRoom({ currentPlayers: Math.max(1, Math.floor(1 + this.rng() * 4)) })
    ];
  }

  public tickWorld(dtSec: number): void {
    if (dtSec <= 0) return;
    this.simClockMs += Math.round(dtSec * 1000);

    const applyBurn = (room: SimRaidRoom) => {
      if (room.hasEnded || room.currentHp <= 0) return;
      const hpDropPct = room.burnPctPerSec * dtSec;
      room.hpPct = Math.max(0, Math.round((room.hpPct - hpDropPct) * 100) / 100);
      room.currentHp = Math.round((room.hpPct / 100) * room.maxHp);
      room.elapsedSec += dtSec;
      if (room.raidType === 'pbhl') {
        room.enemyElement = resolvePbhlPhase(room.hpPct).element;
      }
      if (room.currentHp <= 0 || room.hpPct <= 0) {
        room.currentHp = 0;
        room.hpPct = 0;
        room.hasEnded = true;
      }
    };

    for (const room of this.finderRooms) applyBurn(room);
    for (const room of this.activeJoinedRaids) {
      applyBurn(room);
      if (room.hasEnded && !room.pendingClaimed) {
        if (!room.dropOutcome) {
          room.dropOutcome = this.rollRoomDrop(room);
        }
        if (!this.pendingRaids.some(r => r.raidId === room.raidId)) {
          this.pendingRaids.push(room);
        }
      }
    }
    this.activeJoinedRaids = this.activeJoinedRaids.filter(r => !r.hasEnded);
  }

  public resetForNewRun(): void {
    this.activeRoom = null;
    this.selectedCandidate = null;
    this.alliesSwapped = false;
    this.quickCallFired = false;
    this.skillsCastThisRun = [];
    this.attackCountThisTurn = 0;
    this.reloadCount = 0;
    this.confirmResultElapsedMs = 0;
    this.hadLockoutOrRetry = false;
    this.cheeredComplete = false;
    this.pendingAttackReloadSync = false;
    this.pendingHonorsSync = 0;
    this.castBuffs = this.createEmptyBuffs();
    this.characters = this.buildInitialCharacters();
    this.activeModal = null;
    this.currentHash = 'https://game.granbluefantasy.jp/#quest/assist';
    this.refreshFinderRooms();
  }

  public attemptJoinFinderRoom(raidId: string): { ok: boolean; status: 'SUPPORTER_READY' | 'FULL_OR_ENDED' | 'PENDING_LIMIT' | 'ACTIVE_RAID_LIMIT_3' } {
    this.simClockMs += Math.round(this.archetype.simTimingMs.finderAndLoad * 0.45);
    const room = this.finderRooms.find(r => r.raidId === raidId) || this.finderRooms[0];
    if (!room) {
      this.activeModal = { kind: 'FULL_OR_ENDED', text: 'This raid battle has already ended.' };
      return { ok: false, status: 'FULL_OR_ENDED' };
    }

    if (this.pendingRaids.length >= 5) {
      this.activeModal = {
        kind: 'PENDING_LIMIT',
        text: 'You have five or more pending battles. Please claim your unclaimed battle results.'
      };
      return { ok: false, status: 'PENDING_LIMIT' };
    }

    if (this.activeJoinedRaids.length >= 3) {
      this.activeModal = {
        kind: 'ACTIVE_RAID_LIMIT_3',
        text: 'You can only provide backup in up to three raid battles at the same time.'
      };
      return { ok: false, status: 'ACTIVE_RAID_LIMIT_3' };
    }

    if (
      (this.config.faults?.raceRoomDiesBeforeEnter || this.config.faults?.finderPreset === 'race_before_enter') &&
      !this.raceConsumeUsed
    ) {
      this.raceConsumeUsed = true;
      room.hasEnded = true;
      room.currentHp = 0;
      room.hpPct = 0;
      this.activeModal = { kind: 'FULL_OR_ENDED', text: 'This raid battle is already full or has ended.' };
      return { ok: false, status: 'FULL_OR_ENDED' };
    }

    if (room.hasEnded || room.currentPlayers >= room.maxPlayers) {
      this.activeModal = { kind: 'FULL_OR_ENDED', text: 'This raid battle has already ended.' };
      return { ok: false, status: 'FULL_OR_ENDED' };
    }

    this.selectedCandidate = room;
    this.activeModal = null;
    this.currentHash = `https://game.granbluefantasy.jp/#quest/supporter_raid/${room.raidId}/1/1`;
    return { ok: true, status: 'SUPPORTER_READY' };
  }

  public verifyAndSelectDeck(setName: string, groupId: string, slideIndex: number): void {
    const sets = ['setA', 'setB', 'setExtra'];
    if (!sets.includes(setName)) return;
    const gNum = parseInt(groupId, 10);
    if (!Number.isFinite(gNum)) return;
    this.currentDeckPriority = gNum * 10 + (slideIndex + 1);
  }

  public useSoulBerry(): boolean {
    if (this.config.faults?.autoBerry === false) return false;
    this.epRemaining += 5;
    this.activeModal = null;
    return true;
  }

  public startSelectedRaid(): { started: boolean; blockedReason?: string; startPayload?: Record<string, any> } {
    if (this.epRemaining <= 0) {
      this.activeModal = {
        kind: 'EP_DEPLETED',
        text: 'Not enough EP. Use Soul Berry to replenish EP?'
      };
      return { started: false, blockedReason: 'EP_DEPLETED' };
    }

    const room = this.selectedCandidate;
    if (!room || room.hasEnded) {
      this.activeModal = { kind: 'FULL_OR_ENDED', text: 'This raid battle has already ended.' };
      return { started: false, blockedReason: 'FULL_OR_ENDED' };
    }

    this.epRemaining = Math.max(0, this.epRemaining - 1);
    room.isJoined = true;
    room.myJoinedAtMs = this.simClockMs;
    room.myTurn = 1;
    room.currentPlayers = Math.min(room.maxPlayers, room.currentPlayers + 1);
    this.activeJoinedRaids.push(room);
    this.activeRoom = room;
    this.activeModal = null;
    this.simClockMs += Math.round(this.archetype.simTimingMs.finderAndLoad * 0.55);
    this.currentHash = `https://game.granbluefantasy.jp/#raid_multi/${room.raidId}`;

    const startPayload = {
      turn: room.myTurn,
      boss: {
        param: [{ hp: String(room.currentHp), hpmax: String(room.maxHp), name: room.bossName }]
      },
      player: {
        param: [1, 2, 3, 4].map(slot => ({
          name: this.characters[slot as 1 | 2 | 3 | 4].name,
          hp: String(this.characters[slot as 1 | 2 | 3 | 4].hp),
          hpmax: String(this.characters[slot as 1 | 2 | 3 | 4].maxHp)
        }))
      },
      summon_enable: 1,
      is_clear: false,
      finish: false
    };

    return { started: true, startPayload };
  }

  public castQuickCall(): {
    ok: boolean;
    networkDropped?: boolean;
    lockoutError?: boolean;
    damage: number;
    honors: number;
    payload: Record<string, any>;
  } {
    const room = this.activeRoom;
    if (!room || room.hasEnded) {
      return { ok: false, damage: 0, honors: 0, payload: { finish: true } };
    }

    if (this.config.faults?.failQuickCallOnce && !this.quickCallFailUsed) {
      this.quickCallFailUsed = true;
      this.hadLockoutOrRetry = true;
      return { ok: false, lockoutError: false, damage: 0, honors: 0, payload: { popup: { body: 'Summon temporarily unconfirmed' } } };
    }

    if (this.config.faults?.serverLockoutOnce && !this.lockoutUsed) {
      this.lockoutUsed = true;
      this.hadLockoutOrRetry = true;
      return {
        ok: false,
        lockoutError: true,
        damage: 0,
        honors: 0,
        payload: { popup: { body: 'Cannot use summon while turn is processing.' } }
      };
    }

    this.quickCallFired = true;
    room.summonAvailable = false;

    if (!this.alliesSwapped) {
      this.alliesSwapped = true;
      const oldSlot4 = this.characters[4];
      oldSlot4.alive = false;
      oldSlot4.hp = 0;
      const subName = this.archetype.subAlly4Name;
      this.characters[4] = {
        slot: 4,
        name: subName,
        hp: 42000,
        maxHp: 42000,
        alive: true,
        skills: {
          1: { character: 4, skill: 1, name: `${subName} S1`, recast: 0, maxRecast: 6, available: true },
          2: { character: 4, skill: 2, name: `${subName} S2`, recast: 0, maxRecast: 6, available: true },
          3: {
            character: 4,
            skill: 3,
            name: `${subName} S3`,
            recast: 0,
            maxRecast: 6,
            available: true,
            needsTarget: this.archetype.element === 'Dark'
          },
          4: { character: 4, skill: 4, name: `${subName} S4`, recast: 0, maxRecast: 6, available: true }
        }
      };
    }

    if (this.archetype.archetype === 'pbhl_fire_opt_15step') {
      this.castBuffs.sunDoubleStrike = true;
    }

    const damage = 14_500_000;
    const honors = Math.floor(damage / 100);
    room.myDamage += damage;
    room.myHonors += honors;
    room.currentHp = Math.max(1, room.currentHp - damage);
    room.hpPct = (room.currentHp / room.maxHp) * 100;

    this.simClockMs += this.archetype.simTimingMs.quickCallCast + this.archetype.simTimingMs.quickCallNoReloadPenalty;
    this.tickWorld(1.2);

    return {
      ok: true,
      damage,
      honors,
      payload: {
        scenario: [{ cmd: 'damage', to: 'boss', list: [{ value: damage }] }, { cmd: 'summon', effect: 1 }]
      }
    };
  }

  public castSkill(
    character: number,
    skill: number,
    targetCharacter?: number
  ): {
    ok: boolean;
    networkDropped?: boolean;
    lockoutError?: boolean;
    damage: number;
    honors: number;
    payload: Record<string, any>;
  } {
    const room = this.activeRoom;
    const charState = this.characters[character as 1 | 2 | 3 | 4];
    const skState = charState?.skills?.[skill as 1 | 2 | 3 | 4];
    if (!room || !charState || !skState || !charState.alive) {
      return { ok: false, damage: 0, honors: 0, payload: {} };
    }

    if (!skState.available || skState.recast > 0) {
      return { ok: false, damage: 0, honors: 0, payload: { popup: { body: 'Skill is on cooldown.' } } };
    }

    if (this.config.faults?.serverLockoutOnce && !this.lockoutUsed) {
      this.lockoutUsed = true;
      this.hadLockoutOrRetry = true;
      return {
        ok: false,
        lockoutError: true,
        damage: 0,
        honors: 0,
        payload: { popup: { body: 'Previous turn is still processing.' } }
      };
    }

    skState.recast = skState.maxRecast;
    skState.available = false;
    this.skillsCastThisRun.push(`C${character}S${skill}${targetCharacter ? `->C${targetCharacter}` : ''}`);

    if (this.archetype.element === 'Dark') {
      if (character === 4 && skill === 1) this.castBuffs.nierS1 = true;
      if (character === 4 && skill === 3) {
        this.castBuffs.nierS3 = true;
        this.simClockMs += this.archetype.simTimingMs.c4s3DoubleCaLockout;
      }
      if (character === 4 && skill === 4) this.castBuffs.nierS4 = true;
      if (character === 2 && skill === 1) this.castBuffs.ilsaS1 = true;
      if (character === 3 && skill === 1) this.castBuffs.seoxS1 = true;
    } else {
      if (character === 4 && skill === 4) this.castBuffs.alanaanS4 = true;
      if (character === 4 && skill === 1) this.castBuffs.alanaanS1 = true;
      if (character === 3 && skill === 3) this.castBuffs.percivalS3 = true;
    }

    let skillDamage = 2_400_000;
    let isAttackCmd = false;
    if (this.archetype.element === 'Fire' && character === 1 && skill === 3) {
      this.castBuffs.tagTeam = true;
      isAttackCmd = true;
      const phaseMult = resolvePbhlPhase(room.hpPct).fireMultiplier;
      skillDamage = Math.round(34_000_000 * phaseMult);
    } else if (this.archetype.element === 'Dark' && character === 4 && skill === 4) {
      skillDamage = 4_200_000;
    }

    const honors = Math.floor(skillDamage / 100);
    room.myDamage += skillDamage;
    room.myHonors += honors;
    room.currentHp = Math.max(1, room.currentHp - skillDamage);
    room.hpPct = (room.currentHp / room.maxHp) * 100;

    this.simClockMs += this.archetype.simTimingMs.skillCastBase;
    if (this.config.faults?.simulateSlowSkillSettle) {
      this.simClockMs += 1_100;
    }

    const dropNet = Boolean(this.config.faults?.dropSkillNetworkOnce && !this.skillDropUsed);
    if (dropNet) {
      this.skillDropUsed = true;
      this.hadLockoutOrRetry = true;
    }

    return {
      ok: true,
      networkDropped: dropNet,
      damage: skillDamage,
      honors,
      payload: {
        scenario: isAttackCmd
          ? [{ cmd: 'attack', is_tag_team: 1 }, { cmd: 'damage', to: 'boss', list: [{ value: skillDamage }] }]
          : [{ cmd: 'ability', character, skill }, { cmd: 'damage', to: 'boss', list: [{ value: skillDamage }] }]
      }
    };
  }

  public executeAttack(): {
    ok: boolean;
    networkDropped?: boolean;
    damage: number;
    honors: number;
    payload: Record<string, any>;
  } {
    const room = this.activeRoom;
    if (!room || room.hasEnded || room.partyDead) {
      return { ok: false, damage: 0, honors: 0, payload: { finish: true } };
    }

    const turnIdx = room.myTurn;
    let mult = 1.0;
    if (room.raidType === 'pbhl') {
      const band = resolvePbhlPhase(room.hpPct);
      mult = this.archetype.element === 'Fire' ? band.fireMultiplier : band.darkMultiplier;
    }

    let rawHonors = turnIdx === 1 ? this.archetype.turn1BaseHonors : this.archetype.turn2BaseHonors;
    if (this.archetype.element === 'Dark') {
      if (this.castBuffs.nierS1) rawHonors += 95_000;
      if (this.castBuffs.nierS3) rawHonors += 85_000;
      if (!this.castBuffs.nierS4 && turnIdx === 1) rawHonors *= 0.85;
      if (!this.castBuffs.ilsaS1 && turnIdx === 1) rawHonors *= 0.82;
      if (!this.castBuffs.seoxS1 && turnIdx === 1) rawHonors *= 0.88;
    } else {
      if (!this.castBuffs.alanaanS4 && turnIdx === 1) rawHonors *= 0.72;
      if (!this.castBuffs.alanaanS1 && turnIdx === 1) rawHonors *= 0.78;
      if (!this.castBuffs.percivalS3 && turnIdx === 1) rawHonors *= 0.76;
      if (!this.castBuffs.sunDoubleStrike && turnIdx === 1) rawHonors *= 0.82;
    }

    const phaseAdjusted = computeHonorsBucketMultiplier(this.rng, rawHonors * mult, 0.055);
    const honorsGain = Math.max(120_000, Math.round(phaseAdjusted - (turnIdx === 1 ? room.myHonors * 0.25 : 0)));
    const damageGain = honorsGain * 100;

    const dropNet = Boolean(this.config.faults?.dropAttackNetworkOnce && !this.attackDropUsed);
    if (dropNet) {
      this.attackDropUsed = true;
      this.hadLockoutOrRetry = true;
      this.pendingAttackReloadSync = true;
      this.pendingHonorsSync = honorsGain;
    } else {
      room.myDamage += damageGain;
      room.myHonors += honorsGain;
      room.myTurn += 1;
      room.currentHp = Math.max(0, room.currentHp - damageGain);
      room.hpPct = (room.currentHp / room.maxHp) * 100;
    }

    this.attackCountThisTurn++;
    this.simClockMs += this.archetype.simTimingMs.attackActionAndLockout;

    if (this.config.faults?.forcePartyWipeOnAttack) {
      room.partyDead = true;
      for (const slot of [1, 2, 3, 4] as const) {
        this.characters[slot].alive = false;
        this.characters[slot].hp = 0;
      }
    }

    if (!dropNet && (this.config.faults?.forceBossDiesOnAttack || room.currentHp <= 0)) {
      room.currentHp = 0;
      room.hpPct = 0;
      room.hasEnded = true;
      room.dropOutcome = this.rollRoomDrop(room);
      this.currentHash = `https://game.granbluefantasy.jp/#result_multi/${room.raidId}`;
    }

    if (!dropNet) {
      this.tickWorld(1.8);
    }

    return {
      ok: true,
      networkDropped: dropNet,
      damage: damageGain,
      honors: honorsGain,
      payload: {
        turn: room.myTurn,
        scenario: [{ cmd: 'attack' }, { cmd: 'damage', to: 'boss', list: [{ value: damageGain }] }]
      }
    };
  }

  public performReload(): void {
    this.reloadCount++;
    if (this.pendingAttackReloadSync && this.activeRoom) {
      const dmg = this.pendingHonorsSync * 100;
      this.activeRoom.myDamage += dmg;
      this.activeRoom.myHonors += this.pendingHonorsSync;
      this.activeRoom.myTurn += 1;
      this.activeRoom.currentHp = Math.max(0, this.activeRoom.currentHp - dmg);
      this.activeRoom.hpPct = (this.activeRoom.currentHp / this.activeRoom.maxHp) * 100;
      this.pendingHonorsSync = 0;
      this.pendingAttackReloadSync = false;
    }
    this.simClockMs += this.archetype.simTimingMs.reloadAction;
    if (this.config.faults?.simulateSlowConfirmPoll) {
      this.simClockMs += 600;
    }
    this.tickWorld(1.2);
  }

  public cheerWipedParty(): boolean {
    const room = this.activeRoom;
    if (!room || !room.partyDead) return false;
    room.partyDead = false;
    this.cheeredComplete = true;
    for (const slot of [1, 2, 3, 4] as const) {
      this.characters[slot].alive = true;
      this.characters[slot].hp = Math.round(this.characters[slot].maxHp * 0.5);
    }
    return true;
  }

  public finishConfirmResult(): void {
    const slowPoll = this.config.faults?.simulateSlowConfirmPoll === true;
    const isAlivePending = Boolean(this.activeRoom && !this.activeRoom.hasEnded && !this.activeRoom.partyDead);
    const delayMs = isAlivePending
      ? (slowPoll ? 4_100 : this.archetype.simTimingMs.confirmResultAliveMs)
      : 650;
    this.confirmResultElapsedMs += delayMs;
    this.simClockMs += delayMs;
    if (this.activeRoom && !this.activeRoom.dropOutcome) {
      this.activeRoom.dropOutcome = this.rollRoomDrop(this.activeRoom);
    }
    this.currentHash = 'https://game.granbluefantasy.jp/#quest/assist';
  }

  public claimAllPending(): { claimedCount: number; goldBars: number; sands: number; blueChests: number } {
    let goldBars = 0;
    let sands = 0;
    let blueChests = 0;
    const toClaim = this.pendingRaids.filter(r => !r.pendingClaimed);
    for (const r of toClaim) {
      r.pendingClaimed = true;
      if (!r.dropOutcome) r.dropOutcome = this.rollRoomDrop(r);
      if (r.dropOutcome.blueChest) blueChests++;
      if (r.dropOutcome.goldBar) goldBars++;
      if (r.dropOutcome.eternitySand) sands++;
    }
    this.pendingRaids = [];
    this.activeModal = null;
    this.currentHash = 'https://game.granbluefantasy.jp/#quest/assist';
    return { claimedCount: toClaim.length, goldBars, sands, blueChests };
  }

  public rollRoomDrop(room: SimRaidRoom): SimDropOutcome {
    const blueChestRate = computeBlueChestProbability(room.myHonors, this.raidSpec.blueChestTargetHonors);
    const blueChest = this.rng() < blueChestRate;
    const injectGb = Boolean(this.config.faults?.injectGoldBarOnKill);
    const goldBarFromBlueChest = injectGb || (blueChest && this.rng() < this.raidSpec.blueChestGoldBarRate);
    const goldBarFromHostOrMvp =
      !goldBarFromBlueChest && room.myHonors >= 1_500_000 && this.rng() < this.raidSpec.hostOrMvpGoldBarRate;
    const goldBar = goldBarFromBlueChest || goldBarFromHostOrMvp;
    const eternitySand = blueChest && this.rng() < this.raidSpec.eternitySandRate;

    return {
      blueChest,
      blueChestRate,
      goldBar,
      goldBarFromBlueChest,
      goldBarFromHostOrMvp,
      eternitySand
    };
  }

  public getDecodedExpectedDeck(): ReturnType<typeof decodeDeckPriority> {
    return decodeDeckPriority(this.currentDeckPriority);
  }
}
