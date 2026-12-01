// src/services/combat/hexa-auto-setup.service.ts
import { execSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import type { Page } from 'puppeteer-core';
import { AccountAuthManager } from '../../auth/account-auth.manager.js';
import { SentinelWatchdog } from '../../sentinel-watchdog.js';
import {
  DiscoveredAccountInventory,
  DiscoveredJobInstance,
  DiscoveredNpcInstance,
  DiscoveredSummonInstance,
  DiscoveredWeaponInstance,
  PlannedMcJob,
  PlannedMcSubskill,
  PlannedPartySlot,
  PlannedSummonSlot,
  PlannedWeaponSlot,
  ResolvedDeckTarget,
  SieteMutationStepLog
} from '../../domain/siete/index.js';
import { SieteAutoSetupService } from './siete-auto-setup.service.js';

export interface HexaAutoSetupOptions {
  accountId?: string;
  deckTarget?: string | number;
  dryRun?: boolean;
  activateDeck?: boolean;
  force?: boolean;
  activeProcessCommands?: string[];
}

export interface HexaDeckSlotSummary {
  priority: number;
  name: string;
  groupName: string;
  setType: 'Set A' | 'Set B' | 'Ex A' | 'Ex B';
  npcCount: number;
  weaponCount: number;
  mcJobName: string;
  hp: number;
  exists: boolean;
  isEmpty: boolean;
}

export interface HexaAvailableJobsSummary {
  kengo: boolean;
  yamato: boolean;
  onmyoji: boolean;
  paladin: boolean;
}

export interface HexaAutoSetupPlan {
  mcJob: PlannedMcJob;
  party: PlannedPartySlot[];
  weapons: PlannedWeaponSlot[];
  summons: PlannedSummonSlot[];
  notes: string[];
}

export interface HexaVerifiedLiveDeck {
  priority: number;
  name: string;
  groupName: string;
  mcJobName: string;
  mcSubskills: string[];
  npcs: string[];
  weapons: string[];
  summons: string[];
  subSummons: string[];
  hp: number;
}

export interface HexaAutoSetupResult {
  mode: 'dry_run' | 'live_apply' | 'blocked_conflict';
  accountId: string;
  executedAt: string;
  deckTarget: ResolvedDeckTarget;
  conflictCheck: {
    hasConflict: boolean;
    conflictingProcesses: string[];
    reason?: string;
  };
  blockedByActiveWorkflow: boolean;
  playerProfile?: {
    id: string;
    name: string;
    rank: string;
  };
  slotSummaries: HexaDeckSlotSummary[];
  availableJobs: HexaAvailableJobsSummary;
  katzeliaStatus?: {
    owned: boolean;
    level: number;
    evolution: number;
    isFlb: boolean;
  };
  plan: HexaAutoSetupPlan;
  mutations: SieteMutationStepLog[];
  allMutationsSucceeded: boolean;
  temperanceAutoSwapped: boolean;
  measuredHp?: number;
  verifiedLiveDeck?: HexaVerifiedLiveDeck;
}

const WIND_ATTRIBUTE = 4;
const HEXA_COMFORT_HP_THRESHOLD = 75_000;

const SCAN_DECK_PRIORITIES: number[] = Array.from(
  new Set([
    // Wind Set A & Set B
    41, 42, 43, 44, 45, 46,
    111, 112, 113, 114, 115, 116,
    // Key Set A/B decks for cross-element summons & Extra weapons
    11, 21, 31, 51, 61, 133,
    // All Ex A (151..216)
    151, 152, 153, 154, 155, 156,
    161, 162, 163, 164, 165, 166,
    171, 172, 173, 174, 175, 176,
    181, 182, 183, 184, 185, 186,
    191, 192, 193, 194, 195, 196,
    201, 202, 203, 204, 205, 206,
    211, 212, 213, 214, 215, 216,
    // All Ex B (221..286)
    221, 222, 223, 224, 225, 226,
    231, 232, 233, 234, 235, 236,
    241, 242, 243, 244, 245, 246,
    251, 252, 253, 254, 255, 256,
    261, 262, 263, 264, 265, 266,
    271, 272, 273, 274, 275, 276,
    281, 282, 283, 284, 285, 286
  ])
);

const CANDIDATE_EXTRA_PRIORITIES: number[] = [
  181, 182, 183, 184, 185, 186,
  251, 252, 253, 254, 255, 256,
  211, 212, 213, 214, 215, 216,
  151, 152, 153, 154, 155, 156,
  161, 162, 163, 164, 165, 166,
  171, 172, 173, 174, 175, 176,
  191, 192, 193, 194, 195, 196,
  201, 202, 203, 204, 205, 206,
  221, 222, 223, 224, 225, 226,
  231, 232, 233, 234, 235, 236,
  241, 242, 243, 244, 245, 246,
  261, 262, 263, 264, 265, 266,
  271, 272, 273, 274, 275, 276,
  281, 282, 283, 284, 285, 286
];

function isDefaultOrBlankDeckName(name: string): boolean {
  const trimmed = name.trim();
  if (!trimmed) return true;
  return /^(?:party\s*\d*|編成\s*\d*|fire|water|earth|wind|light|dark)$/i.test(trimmed);
}

function isPopulatedNonHexaDeck(summary: HexaDeckSlotSummary): boolean {
  if (/hexa|tengen/i.test(summary.name)) return false;
  return summary.npcCount >= 2 || summary.weaponCount >= 5;
}

function formatExtraSlotTable(summaries: HexaDeckSlotSummary[]): string {
  const extraRows = summaries.filter(s => s.exists && (s.setType === 'Ex A' || s.setType === 'Ex B'));
  return extraRows
    .map(
      s =>
        `  Prio ${s.priority} (${s.setType} | ${s.groupName || '-'}) "${s.name || '<blank>'}" | MC=${s.mcJobName || '-'} | NPCs=${s.npcCount} | Wpns=${s.weaponCount} | Empty=${s.isEmpty}`
    )
    .join('\n');
}

export class HexaAutoSetupService {
  private readonly sieteSvc: SieteAutoSetupService;

  constructor(sieteSvc?: SieteAutoSetupService) {
    this.sieteSvc = sieteSvc ?? new SieteAutoSetupService();
  }

  /**
   * Detects active combat/workflow bun processes on the host targeting the same account.
   */
  public static detectActiveWorkflowConflictFromProcessList(
    processCommands: string[],
    accountId: string = 'acc1'
  ): { hasConflict: boolean; conflictingProcesses: string[]; reason?: string } {
    const accLower = accountId.toLowerCase();
    const matches = processCommands.filter(cmd => {
      const lower = String(cmd || '').toLowerCase();
      if (!lower) return false;
      if (lower.includes('run-hexa-setup')) return false;
      const isCombatRunner =
        lower.includes('run-workflow.ts') ||
        lower.includes('run-honor-park.ts') ||
        lower.includes('run-farm.ts') ||
        lower.includes('run-leech.ts') ||
        lower.includes('run-daily-host.ts') ||
        lower.includes('run-daily.ts') ||
        lower.includes('run-event-raid.ts') ||
        lower.includes('run-clear-event.ts') ||
        lower.includes('run-arcarum') ||
        lower.includes('gw-nm95');
      if (!isCombatRunner) return false;
      const mentionsOtherAcc = /\bacc\d+\b/i.test(lower) && !lower.includes(accLower);
      return !mentionsOtherAcc;
    });

    if (matches.length > 0) {
      return {
        hasConflict: true,
        conflictingProcesses: matches,
        reason: `Active workflow detected on ${accountId} (${matches.length} process(es)); live deck mutation skipped to avoid disrupting active combat.`
      };
    }

    return { hasConflict: false, conflictingProcesses: [] };
  }

  /**
   * Inspects running `bun` processes on the host OS for active CDP/combat conflicts.
   */
  public static detectActiveWorkflowConflict(accountId: string = 'acc1'): {
    hasConflict: boolean;
    conflictingProcesses: string[];
    reason?: string;
  } {
    try {
      const isWin = process.platform === 'win32';
      const raw = isWin
        ? execSync(
            'powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \\"name=\'bun.exe\'\\" | Select-Object -ExpandProperty CommandLine"',
            { encoding: 'utf-8', timeout: 4000 }
          )
        : execSync('ps -eo args', { encoding: 'utf-8', timeout: 4000 });
      const lines = raw
        .split(/\r?\n/)
        .map(s => s.trim())
        .filter(Boolean);
      return this.detectActiveWorkflowConflictFromProcessList(lines, accountId);
    } catch {
      return { hasConflict: false, conflictingProcesses: [] };
    }
  }

  /**
   * Ensures the CDP page is on `#mypage`, authenticated, and free of CAPTCHA blocks.
   */
  private async ensureAuthenticatedSession(
    page: Page,
    accountId: string
  ): Promise<{ id: string; name: string; rank: string }> {
    const currentUrl = page.url() || '';
    if (!currentUrl.includes('game.granbluefantasy.jp') || !currentUrl.includes('#mypage')) {
      await page.goto('https://game.granbluefantasy.jp/#mypage', {
        waitUntil: 'domcontentloaded',
        timeout: 15000
      });
    }

    await page
      .waitForFunction(
        () => {
          const g = (window as any).Game;
          const h = window.location.hash || '';
          return Boolean(
            (g && g.userId && g.userId !== 0 && g.userId !== '0') ||
              h.includes('authentication') ||
              document.querySelector('.btn-auth-platform, .prt-select-auth')
          );
        },
        { timeout: 7000 }
      )
      .catch(() => null);

    const sentinel = new SentinelWatchdog(page, undefined, { skipBrowserWaitOnHalt: true });
    const hasCaptcha = await sentinel.inspectForVerification(true);
    if (hasCaptcha) {
      throw new Error(
        `CAPTCHA / verification challenge detected on ${accountId}. Solve it manually in windowed mode before running Hexa setup.`
      );
    }

    const authState = await page
      .evaluate(() => ({
        hash: window.location.hash || '',
        hasAuthBtn: Boolean(document.querySelector('.btn-auth-platform, .prt-select-auth'))
      }))
      .catch(() => ({ hash: '', hasAuthBtn: false }));

    if (authState.hash.includes('authentication') || authState.hasAuthBtn) {
      throw new Error(
        `Account ${accountId} is on #authentication (not logged in). Run "bun run account:setup ${accountId} --windowed" or sync cookies first.`
      );
    }

    const profile = await AccountAuthManager.getVerifiedProfile(page);
    if (!profile) {
      throw new Error(
        `Unable to verify authenticated profile on ${accountId} (URL: ${page.url()}). Run "bun run account:setup ${accountId} --windowed" to verify login.`
      );
    }

    return {
      id: String(profile.id),
      name: String(profile.name),
      rank: String(profile.rank)
    };
  }

  /**
   * Batch-scans Wind decks, Extra groups, and key Set A/B decks without navigating away from `#mypage`.
   */
  public async discoverLiveState(
    page: Page,
    accountId: string = 'acc1',
    extraPriorities: number[] = []
  ): Promise<{
    inventory: DiscoveredAccountInventory;
    slotSummaries: HexaDeckSlotSummary[];
  }> {
    const prioritiesToScan = Array.from(new Set([...extraPriorities, ...SCAN_DECK_PRIORITIES]));

    const npcMap = new Map<number, DiscoveredNpcInstance>();
    const weaponMap = new Map<number, DiscoveredWeaponInstance>();
    const summonMap = new Map<string, DiscoveredSummonInstance>();
    const jobMap = new Map<string, DiscoveredJobInstance>();
    const summaryMap = new Map<number, HexaDeckSlotSummary>();

    const batchSize = 8;
    for (let i = 0; i < prioritiesToScan.length; i += batchSize) {
      const batch = prioritiesToScan.slice(i, i + batchSize);
      const batchResults = await Promise.all(
        batch.map(async p => {
          const res = await this.sieteSvc.gbfAjax(page, `party/deck/${p}`, 'GET');
          return { priority: p, res };
        })
      );

      for (const { priority, res } of batchResults) {
        const d = res.data?.deck;
        const resolved = this.sieteSvc.resolveDeckTarget(priority);

        if (!d || !d.pc) {
          summaryMap.set(priority, {
            priority,
            name: '',
            groupName: '',
            setType: resolved.setType,
            npcCount: 0,
            weaponCount: 0,
            mcJobName: '',
            hp: 0,
            exists: false,
            isEmpty: false
          });
          continue;
        }

        const deckName = String(d.name || '').trim();
        const groupName = String(d.group_name || '').trim();
        const mcJobName = String(d.pc.job?.master?.name || '');
        const hp = Number(d.pc.damage_info?.hp || d.pc.param?.hp || 0);

        const npcs = Object.values(d.npc || {}).filter((n: any) => Boolean(n?.master?.id || n?.param?.id)) as any[];
        const weapons = Object.values(d.pc.weapons || {}).filter((w: any) =>
          Boolean(w?.master?.id || w?.param?.id)
        ) as any[];

        const npcCount = npcs.length;
        const weaponCount = weapons.length;
        const isEmpty =
          (npcCount === 0 || (weaponCount <= 1 && isDefaultOrBlankDeckName(deckName))) &&
          npcCount < 2 &&
          weaponCount < 5;

        summaryMap.set(priority, {
          priority,
          name: deckName,
          groupName,
          setType: resolved.setType,
          npcCount,
          weaponCount,
          mcJobName,
          hp,
          exists: true,
          isEmpty
        });

        if (d.pc.job?.master?.name && d.pc.job?.param?.id) {
          const masterId = String(d.pc.job.master.id);
          jobMap.set(masterId, {
            userJobId: Number(d.pc.job.param.id),
            masterId,
            name: String(d.pc.job.master.name),
            seenInDeck: priority
          });
        }

        for (const n of npcs) {
          if (n?.master?.name && n?.param?.id) {
            const userNpcId = Number(n.param.id);
            npcMap.set(userNpcId, {
              userNpcId,
              masterId: String(n.master.id),
              name: String(n.master.name),
              attribute: Number(n.master.attribute || 0),
              level: Number(n.param.level || 80),
              evolution: Number(n.param.evolution || 4)
            });
          }
        }

        for (const w of weapons) {
          if (w?.master?.name && w?.param?.id) {
            const userWeaponId = Number(w.param.id);
            weaponMap.set(userWeaponId, {
              userWeaponId,
              masterId: String(w.master.id),
              name: String(w.master.name),
              attribute: Number(w.master.attribute || 0),
              level: Number(w.param.level || 150),
              arousalForm: w.param?.arousal?.form_name
                ? `${w.param.arousal.form_name} Lv${w.param.arousal.level || ''}`.trim()
                : null,
              skill1: w.skill1?.name || null,
              skill2: w.skill2?.name || null,
              skill3: w.skill3?.name || null
            });
          }
        }

        const allDeckSummons = [
          ...Object.values(d.pc.summons || {}),
          ...Object.values(d.pc.sub_summons || {})
        ] as any[];
        for (const s of allDeckSummons) {
          if (s?.master?.name && s?.param?.id) {
            const userSummonId = String(s.param.id);
            summonMap.set(userSummonId, {
              userSummonId,
              masterId: String(s.master.id),
              name: String(s.master.name),
              attribute: Number(s.master.attribute || 0),
              level: Number(s.param.level || 150),
              evolution: Number(s.param.evolution || 4)
            });
          }
        }
      }
    }

    const slotSummaries = CANDIDATE_EXTRA_PRIORITIES.map(p => summaryMap.get(p)).filter(
      (s): s is HexaDeckSlotSummary => Boolean(s)
    );

    const inventory: DiscoveredAccountInventory = {
      accountId,
      scannedPriorities: prioritiesToScan,
      jobs: Array.from(jobMap.values()),
      subskills: [
        { abilityId: '3040', name: 'Dispel', defaultPos: 0 },
        { abilityId: '200211', name: 'No More Doubt', defaultPos: 1 },
        { abilityId: '270', name: 'Pandemonium', defaultPos: 2 }
      ],
      npcs: Array.from(npcMap.values()),
      weapons: Array.from(weaponMap.values()),
      summons: Array.from(summonMap.values())
    };

    return { inventory, slotSummaries };
  }

  /**
   * Selects a safe unused Party Set Extra slot without overwriting any existing farm deck.
   */
  public selectSafeExtraSlot(
    summaries: HexaDeckSlotSummary[],
    explicitDeck?: string | number,
    force: boolean = false
  ): ResolvedDeckTarget {
    const byPriority = new Map<number, HexaDeckSlotSummary>(summaries.map(s => [s.priority, s]));

    if (explicitDeck !== undefined && explicitDeck !== '') {
      const target = this.sieteSvc.resolveDeckTarget(explicitDeck);
      if (target.maxWeaponSlots !== 13) {
        throw new Error(
          `Hexachromatic Hierarch requires Party Set Extra (13 weapon slots). "${target.label}" only has ${target.maxWeaponSlots} slots.`
        );
      }
      const summary = byPriority.get(target.priority);
      if (summary && !summary.exists) {
        throw new Error(`Requested deck ${target.label} is locked or unavailable on this account.`);
      }
      if (summary && isPopulatedNonHexaDeck(summary) && !force) {
        throw new Error(
          `Refusing to overwrite populated non-Hexa deck ${target.label} ("${summary.name}", NPCs=${summary.npcCount}, Weapons=${summary.weaponCount}). Pass --force to override or omit --deck to auto-pick an empty slot.\n${formatExtraSlotTable(summaries)}`
        );
      }
      return target;
    }

    // 1. Reuse an existing Extra slot already named Hexa / Tengen
    const existingHexa = summaries.find(
      s => s.exists && (s.setType === 'Ex A' || s.setType === 'Ex B') && /hexa|tengen/i.test(s.name)
    );
    if (existingHexa) {
      return this.sieteSvc.resolveDeckTarget(existingHexa.priority);
    }

    // Helper for strict safety check
    const isSafeUnused = (priority: number): boolean => {
      const s = byPriority.get(priority);
      return Boolean(s && s.exists && s.isEmpty && !isPopulatedNonHexaDeck(s));
    };

    // 2. Wind Ex A slots 182..186 (strictly skip 181!)
    for (const p of [182, 183, 184, 185, 186]) {
      if (isSafeUnused(p)) {
        return this.sieteSvc.resolveDeckTarget(p);
      }
    }

    // 3. Wind Ex B slots 251..256
    for (const p of [251, 252, 253, 254, 255, 256]) {
      if (isSafeUnused(p)) {
        return this.sieteSvc.resolveDeckTarget(p);
      }
    }

    // 4. Flex Ex A (211..216) then remaining Ex B (221..286)
    const fallbackExtraOrder: number[] = [
      211, 212, 213, 214, 215, 216,
      221, 222, 223, 224, 225, 226,
      231, 232, 233, 234, 235, 236,
      241, 242, 243, 244, 245, 246,
      261, 262, 263, 264, 265, 266,
      271, 272, 273, 274, 275, 276,
      281, 282, 283, 284, 285, 286
    ];
    for (const p of fallbackExtraOrder) {
      if (isSafeUnused(p)) {
        return this.sieteSvc.resolveDeckTarget(p);
      }
    }

    throw new Error(
      `No unused/safe Party Set Extra slot found across Wind Ex A (182..186), Wind Ex B (251..256), or Flex Ex A/B (211..286).\nPlease specify --deck <priority> --force to choose which deck to overwrite:\n${formatExtraSlotTable(summaries)}`
    );
  }

  /**
   * Queries `/party/jobs/{targetPriority}/all_job/{classType}` for Row IV, Row V, EX II, Origin jobs.
   */
  private async discoverJobs(
    page: Page,
    targetPriority: number,
    existingJobs: DiscoveredJobInstance[]
  ): Promise<{
    jobs: DiscoveredJobInstance[];
    availableJobs: HexaAvailableJobsSummary;
  }> {
    const jobMap = new Map<string, DiscoveredJobInstance>(existingJobs.map(j => [j.masterId, j]));

    for (const ct of [3, 4, 6, 7]) {
      const jRes = await this.sieteSvc.gbfAjax(page, `party/jobs/${targetPriority}/all_job/${ct}`, 'GET');
      if (jRes.data?.jobs) {
        for (const [jobId, j] of Object.entries(jRes.data.jobs) as [string, any][]) {
          if (j?.param?.id && Number(j.param.id) > 0 && j?.name) {
            jobMap.set(String(jobId), {
              userJobId: Number(j.param.id),
              masterId: String(jobId),
              name: String(j.name),
              classType: ct
            });
          }
        }
      }
    }

    const jobs = Array.from(jobMap.values());
    const hasJob = (nameOrId: string) =>
      jobs.some(j => j.masterId === nameOrId || j.name.toLowerCase() === nameOrId.toLowerCase());

    return {
      jobs,
      availableJobs: {
        kengo: hasJob('220301') || hasJob('kengo'),
        yamato: hasJob('yamato'),
        onmyoji: hasJob('onmyoji'),
        paladin: hasJob('paladin')
      }
    };
  }

  /**
   * Synthesizes the Wind Kengo Hexachromatic Hierarch 13-weapon / 7-summon setup plan.
   */
  public synthesizeWindHexaPlan(
    inventory: DiscoveredAccountInventory,
    deckTarget: ResolvedDeckTarget,
    availableJobs: HexaAvailableJobsSummary
  ): {
    plan: HexaAutoSetupPlan;
    katzeliaStatus: { owned: boolean; level: number; evolution: number; isFlb: boolean };
  } {
    const notes: string[] = [];

    // 1. MC Class: Kengo (220301) + Dispel / No More Doubt / Pandemonium
    const kengoJob = inventory.jobs.find(
      j => j.masterId === '220301' || j.name.toLowerCase() === 'kengo'
    );
    if (!kengoJob) {
      throw new Error(
        `Required MC class "Kengo" (220301) not unlocked/discovered on ${inventory.accountId}. Available: [${inventory.jobs.map(j => j.name).join(', ')}]`
      );
    }

    const subskills: PlannedMcSubskill[] = [
      { setPos: 0, abilityId: '3040', name: 'Dispel' },
      { setPos: 1, abilityId: '200211', name: 'No More Doubt' },
      { setPos: 2, abilityId: '270', name: 'Pandemonium' }
    ];
    const mcJob: PlannedMcJob = {
      userJobId: kengoJob.userJobId,
      masterId: kengoJob.masterId,
      name: kengoJob.name,
      subskills
    };

    notes.push(
      `Unlocked Hexa classes spotted: Kengo=${availableJobs.kengo}, Yamato=${availableJobs.yamato}, Onmyoji=${availableJobs.onmyoji}, Paladin=${availableJobs.paladin}.`
    );

    // 2. Wind Party (100% Wind attribute === 4)
    const windNpcs = inventory.npcs.filter(n => n.attribute === WIND_ATTRIBUTE);
    const usedNpcIds = new Set<number>();

    const pickWindNpc = (priorityKeys: string[]): DiscoveredNpcInstance | undefined => {
      for (const key of priorityKeys) {
        const lower = key.toLowerCase();
        const candidates = windNpcs.filter(
          n =>
            !usedNpcIds.has(n.userNpcId) &&
            (n.masterId === lower || n.name.toLowerCase() === lower || n.name.toLowerCase().includes(lower))
        );
        if (candidates.length > 0) {
          candidates.sort((a, b) => b.level - a.level);
          const chosen = candidates[0];
          usedNpcIds.add(chosen.userNpcId);
          return chosen;
        }
      }
      const fallback = windNpcs.find(n => !usedNpcIds.has(n.userNpcId));
      if (fallback) usedNpcIds.add(fallback.userNpcId);
      return fallback;
    };

    const slotSpecs: Array<{ slot: 1 | 2 | 3 | 4 | 5; role: 'frontline' | 'backline'; keys: string[] }> = [
      { slot: 1, role: 'frontline', keys: ['3040438000', 'charlotta'] },
      { slot: 2, role: 'frontline', keys: ['3040313000', 'catura'] },
      { slot: 3, role: 'frontline', keys: ['3040036000', 'seofon', '3040486000', 'kaguya'] },
      { slot: 4, role: 'backline', keys: ['3040166000', 'katzelia', '3040163000', 'estarriola'] },
      {
        slot: 5,
        role: 'backline',
        keys: ['3040486000', 'kaguya', '3040452000', 'ewiyar', '3040163000', 'estarriola', '3040427000', 'lich']
      }
    ];

    const party: PlannedPartySlot[] = [];
    for (const spec of slotSpecs) {
      const picked = pickWindNpc(spec.keys);
      if (picked) {
        party.push({
          slot: spec.slot,
          role: spec.role,
          userNpcId: picked.userNpcId,
          masterId: picked.masterId,
          name: picked.name,
          level: picked.level,
          evolution: picked.evolution
        });
      }
    }

    if (party.length < 5) {
      throw new Error(
        `Insufficient Wind NPCs discovered (${party.length}/5). Found Wind NPCs: [${windNpcs.map(n => n.name).join(', ')}]`
      );
    }

    const katzeliaNpc = windNpcs.find(n => n.masterId === '3040166000' || n.name.toLowerCase().includes('katzelia'));
    const katzeliaStatus = katzeliaNpc
      ? {
          owned: true,
          level: katzeliaNpc.level,
          evolution: katzeliaNpc.evolution,
          isFlb: katzeliaNpc.evolution >= 5 || katzeliaNpc.level >= 100
        }
      : { owned: false, level: 0, evolution: 0, isFlb: false };

    if (katzeliaStatus.owned && !katzeliaStatus.isFlb) {
      notes.push(
        `Katzelia is currently ${katzeliaStatus.evolution}★ Lv${katzeliaStatus.level} (still provides backline DEF/ATK passive; 5★ FLB Lv100 adds Domain/S4 procs).`
      );
    } else if (katzeliaStatus.isFlb) {
      notes.push(`Katzelia 5★ FLB Lv${katzeliaStatus.level} detected — optimal backline/swap-in Hexa synergy.`);
    }

    // 3. 13-Slot Wind Primal (Zephyrus) Weapon Grid — NO Ring of Wandergale (Null-element boss!)
    const usedWeaponIds = new Set<number>();

    const pickWeapon = (
      priorityKeys: string[],
      options: { requireWindAttr?: boolean; preferDefenseAwakening?: boolean; excludeNames?: string[] } = {}
    ): DiscoveredWeaponInstance | undefined => {
      for (const key of priorityKeys) {
        const lower = key.toLowerCase();
        const candidates = inventory.weapons.filter(w => {
          if (usedWeaponIds.has(w.userWeaponId)) return false;
          if (options.requireWindAttr && w.attribute !== WIND_ATTRIBUTE) return false;
          if (options.excludeNames?.some(ex => w.name.toLowerCase().includes(ex.toLowerCase()))) return false;
          return w.masterId === lower || w.name.toLowerCase() === lower || w.name.toLowerCase().includes(lower);
        });
        if (candidates.length > 0) {
          candidates.sort((a, b) => {
            if (options.preferDefenseAwakening) {
              const rankA = a.arousalForm?.toLowerCase().includes('def')
                ? 2
                : a.arousalForm?.toLowerCase().includes('special')
                  ? 1
                  : 0;
              const rankB = b.arousalForm?.toLowerCase().includes('def')
                ? 2
                : b.arousalForm?.toLowerCase().includes('special')
                  ? 1
                  : 0;
              if (rankB !== rankA) return rankB - rankA;
            }
            return b.level - a.level;
          });
          const best = candidates[0];
          usedWeaponIds.add(best.userWeaponId);
          return best;
        }
      }
      return undefined;
    };

    const weapons: PlannedWeaponSlot[] = [];

    // Slot 1: Wind Unsigned Kaneshige (1040909600)
    const mh = pickWeapon(['1040909600', 'unsigned kaneshige'], { requireWindAttr: true });
    if (!mh) {
      throw new Error(
        `Wind Unsigned Kaneshige (1040909600) not found in scanned decks on ${inventory.accountId}.`
      );
    }
    weapons.push({
      slot: 1,
      role: 'mainhand',
      userWeaponId: mh.userWeaponId,
      masterId: mh.masterId,
      name: mh.name,
      level: mh.level,
      arousalForm: mh.arousalForm
    });

    // Core Slots 2..10 (strictly exclude Ring of Wandergale)
    const coreSpecs: Array<{
      slot: number;
      keys: string[];
      preferDefenseAwakening?: boolean;
      requireWindAttr?: boolean;
    }> = [
      { slot: 2, keys: ['1040024300', 'sette di spade'], preferDefenseAwakening: true },
      { slot: 3, keys: ['1040024300', 'sette di spade'], preferDefenseAwakening: true },
      { slot: 4, keys: ['1040024200', 'claíomh solais díon', 'claiomh solais dion'] },
      { slot: 5, keys: ['1040024200', 'claíomh solais díon', 'claiomh solais dion'] },
      { slot: 6, keys: ['1040116800', 'piercing galewing'] },
      { slot: 7, keys: ['1040116800', 'piercing galewing'] },
      { slot: 8, keys: ['1040212600', 'spear of renunciation'] },
      { slot: 9, keys: ['1040117200', "kaguya's folding fan"] },
      {
        slot: 10,
        keys: [
          '1040024300', 'sette di spade',
          '1040117200', "kaguya's folding fan",
          '1040029400', 'orderbringer',
          '1040108200', 'reunion',
          '1040212700', 'vortex of the void',
          '1040418000', 'coruscant crozier'
        ]
      }
    ];

    for (const spec of coreSpecs) {
      const w =
        pickWeapon(spec.keys, {
          preferDefenseAwakening: spec.preferDefenseAwakening,
          requireWindAttr: spec.requireWindAttr,
          excludeNames: ['ring of wandergale']
        }) ??
        pickWeapon(
          [
            '1040029400', 'orderbringer',
            '1040108200', 'reunion',
            '1040212700', 'vortex of the void',
            '1040418000', 'coruscant crozier',
            '1040813900', 'daur da blao',
            '1040705200', "indra's edge"
          ],
          { requireWindAttr: true, excludeNames: ['ring of wandergale'] }
        );

      if (w) {
        weapons.push({
          slot: spec.slot,
          role: 'core',
          userWeaponId: w.userWeaponId,
          masterId: w.masterId,
          name: w.name,
          level: w.level,
          arousalForm: w.arousalForm
        });
      }
    }

    // Extra Slots 11..13 (STRICTLY Extra-legal weapon series only: Draconic, NWF, Ultima, World, Bahamut Coda, Militis, Sephira)
    if (deckTarget.maxWeaponSlots === 13) {
      const extraSpecs: Array<{ slot: number; keys: string[]; windDraconicCheck?: boolean }> = [
        {
          slot: 11,
          keys: ['draconic', '1040813300', 'melody of judgement'],
          windDraconicCheck: true
        },
        {
          slot: 12,
          keys: ['1040418200', 'theater of temperance']
        },
        {
          slot: 13,
          keys: ['1040907600', 'ultima blade', '1040815400', 'worldvexing angelos', '1040007400', 'sword of bahamut coda']
        }
      ];

      const extraFallbackPool = [
        '1040813300', 'melody of judgement',
        '1040418200', 'theater of temperance',
        '1040907600', 'ultima blade',
        '1040815400', 'worldvexing angelos',
        '1040007400', 'sword of bahamut coda',
        '1040106700', 'dagger of bahamut coda',
        '1040015200', 'sephira emerald sword'
      ];

      for (const spec of extraSpecs) {
        let picked: DiscoveredWeaponInstance | undefined;
        if (spec.windDraconicCheck) {
          // Only pick Draconic if it is Wind-element
          picked = pickWeapon(['draconic'], { requireWindAttr: true });
        }
        if (!picked) {
          picked =
            pickWeapon(spec.keys.filter(k => k !== 'draconic')) ??
            pickWeapon(extraFallbackPool);
        }
        if (picked) {
          weapons.push({
            slot: spec.slot,
            role: 'extra',
            userWeaponId: picked.userWeaponId,
            masterId: picked.masterId,
            name: picked.name,
            level: picked.level,
            arousalForm: picked.arousalForm
          });
        }
      }
    }

    if (weapons.length < 13) {
      notes.push(
        `Warning: Planned ${weapons.length}/13 weapon slots (missing slots will remain unequipped unless additional Extra-legal weapons are present).`
      );
    }

    // 4. 7-Slot Wind Hexa Summons — NO Belial, NO Judgement!
    const usedSummonIds = new Set<string>();
    const pickSummon = (priorityKeys: string[], minLevel: number = 1): DiscoveredSummonInstance | undefined => {
      for (const key of priorityKeys) {
        const lower = key.toLowerCase();
        const candidates = inventory.summons.filter(
          s =>
            !usedSummonIds.has(s.userSummonId) &&
            s.level >= minLevel &&
            (s.masterId === lower || s.name.toLowerCase() === lower || s.name.toLowerCase().includes(lower))
        );
        if (candidates.length > 0) {
          candidates.sort((a, b) => b.level - a.level);
          const best = candidates[0];
          usedSummonIds.add(best.userSummonId);
          return best;
        }
      }
      return undefined;
    };

    const summons: PlannedSummonSlot[] = [];

    const mainSum = pickSummon(['2040098000', 'zephyrus']);
    if (!mainSum) {
      throw new Error(`Main summon Zephyrus (2040098000) not discovered on ${inventory.accountId}.`);
    }
    summons.push({
      equipment: 'summon',
      slot: 1,
      role: 'main',
      userSummonId: mainSum.userSummonId,
      masterId: mainSum.masterId,
      name: mainSum.name,
      level: mainSum.level
    });

    // Sub Slot 2..4
    const fixedSubSpecs: Array<{ slot: number; keys: string[] }> = [
      { slot: 2, keys: ['2040425000', 'triple zero'] },
      { slot: 3, keys: ['2040408000', 'beelzebub'] },
      { slot: 4, keys: ['2040158000', 'qilin'] }
    ];
    for (const spec of fixedSubSpecs) {
      const s = pickSummon(spec.keys);
      if (s) {
        summons.push({
          equipment: 'summon',
          slot: spec.slot,
          role: 'sub',
          userSummonId: s.userSummonId,
          masterId: s.masterId,
          name: s.name,
          level: s.level
        });
      }
    }

    // Sub Slot 5: Lucifer (ONLY if >= Lv230) -> Bahamut (Lv250) -> Yatima
    const sub5 =
      pickSummon(['2040056000', 'lucifer'], 230) ??
      pickSummon(['2040003000', 'bahamut', '2040417000', 'yatima']);
    if (sub5) {
      summons.push({
        equipment: 'summon',
        slot: 5,
        role: 'sub',
        userSummonId: sub5.userSummonId,
        masterId: sub5.masterId,
        name: sub5.name,
        level: sub5.level
      });
    }

    // Sub-Aura Slot 1: Grand Order (+10% Null-Element Amplify)
    const subAura1 = pickSummon(['2040065000', 'grand order']);
    if (subAura1) {
      summons.push({
        equipment: 'sub_summon',
        slot: 1,
        role: 'sub_aura',
        userSummonId: subAura1.userSummonId,
        masterId: subAura1.masterId,
        name: subAura1.name,
        level: subAura1.level
      });
    }

    // Sub-Aura Slot 2: Raphael (+15% Wind DMG Cap) — will auto-swap to Temperance if live HP < 75,000
    const subAura2 = pickSummon(['2040202000', 'raphael', '2040316000', 'temperance']);
    if (subAura2) {
      summons.push({
        equipment: 'sub_summon',
        slot: 2,
        role: 'sub_aura',
        userSummonId: subAura2.userSummonId,
        masterId: subAura2.masterId,
        name: subAura2.name,
        level: subAura2.level
      });
    }

    notes.push(
      'Null-element compliance: excluded Ring of Wandergale, Judgement (0% Seraphic vs Hexa), and Belial (-30% Max HP).'
    );
    notes.push('Recommended Friend Support Summon: Lucifer Lv250 (sustain + cap) or Zephyrus Lv250.');

    return {
      plan: { mcJob, party, weapons, summons, notes },
      katzeliaStatus
    };
  }

  private parseVerifiedLiveDeck(liveDeck: any, fallbackPriority: number): HexaVerifiedLiveDeck | undefined {
    if (!liveDeck) return undefined;
    return {
      priority: Number(liveDeck.priority || fallbackPriority),
      name: String(liveDeck.name || ''),
      groupName: String(liveDeck.group_name || ''),
      mcJobName: String(liveDeck.pc?.job?.master?.name || ''),
      mcSubskills: (liveDeck.pc?.set_action || [])
        .map((a: any) => a?.name)
        .filter(Boolean)
        .map(String),
      npcs: Object.entries(liveDeck.npc || {})
        .filter(([, v]: [string, any]) => v?.master?.name)
        .map(([k, v]: [string, any]) => `Slot ${k}: ${v.master.name} (Lv${v.param?.level})`),
      weapons: Object.entries(liveDeck.pc?.weapons || {})
        .filter(([, v]: [string, any]) => v?.master?.name)
        .map(([k, v]: [string, any]) => `Slot ${k}: ${v.master.name} (Lv${v.param?.level})`),
      summons: Object.entries(liveDeck.pc?.summons || {})
        .filter(([, v]: [string, any]) => v?.master?.name)
        .map(([k, v]: [string, any]) => `Slot ${k}: ${v.master.name} (Lv${v.param?.level})`),
      subSummons: Object.entries(liveDeck.pc?.sub_summons || {})
        .filter(([, v]: [string, any]) => v?.master?.name)
        .map(([k, v]: [string, any]) => `Sub ${k}: ${v.master.name} (Lv${v.param?.level})`),
      hp: Number(liveDeck.pc?.damage_info?.hp || liveDeck.pc?.param?.hp || 0)
    };
  }

  /**
   * Executes Wind Hexa deck audit or live Party Set Extra setup on GBF via CDP AJAX.
   */
  public async executeAutoSetup(
    page: Page,
    options: HexaAutoSetupOptions = {}
  ): Promise<HexaAutoSetupResult> {
    const accountId = options.accountId ?? 'acc1';
    const dryRun = Boolean(options.dryRun);
    const conflictCheck = options.activeProcessCommands
      ? HexaAutoSetupService.detectActiveWorkflowConflictFromProcessList(options.activeProcessCommands, accountId)
      : HexaAutoSetupService.detectActiveWorkflowConflict(accountId);

    const playerProfile = await this.ensureAuthenticatedSession(page, accountId);

    const explicitPriorityList =
      options.deckTarget !== undefined && options.deckTarget !== ''
        ? [this.sieteSvc.resolveDeckTarget(options.deckTarget).priority]
        : [];

    const { inventory, slotSummaries } = await this.discoverLiveState(page, accountId, explicitPriorityList);
    const deckTarget = this.selectSafeExtraSlot(slotSummaries, options.deckTarget, Boolean(options.force));

    const { jobs, availableJobs } = await this.discoverJobs(page, deckTarget.priority, inventory.jobs);
    inventory.jobs = jobs;

    const { plan, katzeliaStatus } = this.synthesizeWindHexaPlan(inventory, deckTarget, availableJobs);

    const mutations: SieteMutationStepLog[] = [];
    let temperanceAutoSwapped = false;

    if (!dryRun && conflictCheck.hasConflict && !options.force) {
      return {
        mode: 'blocked_conflict',
        accountId,
        executedAt: new Date().toISOString(),
        deckTarget,
        conflictCheck,
        blockedByActiveWorkflow: true,
        playerProfile,
        slotSummaries,
        availableJobs,
        katzeliaStatus,
        plan,
        mutations,
        allMutationsSucceeded: false,
        temperanceAutoSwapped: false
      };
    }

    if (!dryRun) {
      const p = deckTarget.priority;

      // Phase 1: Change MC Class -> Kengo BEFORE equipping Unsigned Kaneshige
      const jobRes = await this.sieteSvc.gbfAjax(page, 'party/update_job', 'POST', {
        special_token: null,
        deck_num: p,
        job_id: plan.mcJob.userJobId
      });
      mutations.push({
        phase: 'mc_class',
        description: `Set MC Class to ${plan.mcJob.name} (userJobId=${plan.mcJob.userJobId})`,
        endpoint: 'party/update_job',
        success: Boolean(jobRes.ok && (jobRes.data?.result ?? true) && jobRes.data?.success !== false),
        detail: jobRes.ok ? 'OK' : jobRes.errorText
      });

      // Phase 2: Clear & Set MC Subskills
      for (const pos of [0, 1, 2]) {
        await this.sieteSvc.gbfAjax(page, 'party_ability_subaction/action', 'POST', {
          special_token: null,
          ability_id: null,
          deck_num: p,
          set_pos: pos
        });
      }
      for (const sk of plan.mcJob.subskills) {
        const skRes = await this.sieteSvc.gbfAjax(page, 'party_ability_subaction/action', 'POST', {
          special_token: null,
          ability_id: sk.abilityId,
          deck_num: p,
          set_pos: sk.setPos
        });
        mutations.push({
          phase: 'mc_subskill',
          description: `Set Subskill Slot ${sk.setPos + 1} to ${sk.name} (abilityId=${sk.abilityId})`,
          endpoint: 'party_ability_subaction/action',
          success: Boolean(skRes.ok && skRes.data?.success !== false),
          detail: skRes.ok ? 'OK' : skRes.errorText
        });
      }

      // Phase 3: Clear NPC Slots 2..5 & Equip Wind Party Slots 1..5
      for (const slot of [2, 3, 4, 5]) {
        await this.sieteSvc.gbfAjax(page, 'party/update_equipment', 'POST', {
          special_token: null,
          priority: p,
          equipment: 'npc',
          equipment_id: null,
          set_num: slot
        });
      }
      for (const member of plan.party) {
        const npcRes = await this.sieteSvc.gbfAjax(page, 'party/update_equipment', 'POST', {
          special_token: null,
          priority: p,
          equipment: 'npc',
          equipment_id: member.userNpcId,
          set_num: member.slot,
          multi_chara_check: false
        });
        mutations.push({
          phase: 'party_npc',
          description: `Set Party Slot ${member.slot} (${member.role}) to ${member.name} (userNpcId=${member.userNpcId})`,
          endpoint: 'party/update_equipment',
          success: Boolean(npcRes.ok && npcRes.data?.success !== false),
          detail: npcRes.ok ? 'OK' : npcRes.errorText
        });
      }

      // Phase 4: Clear Weapons 2..13 & Equip 13-Slot Wind Hexa Grid
      await this.sieteSvc.gbfAjax(page, 'party/update_equipment', 'POST', {
        special_token: null,
        priority: p,
        equipment: 'weapon',
        equipment_id: null,
        set_num: 2,
        all_assets_flag: 1
      });
      for (const wpn of plan.weapons) {
        const wpnRes = await this.sieteSvc.gbfAjax(page, 'party/update_equipment', 'POST', {
          special_token: null,
          priority: p,
          equipment: 'weapon',
          equipment_id: wpn.userWeaponId,
          set_num: wpn.slot,
          limit_weapon_check: false
        });
        mutations.push({
          phase: 'weapon_grid',
          description: `Set Weapon Slot ${wpn.slot} (${wpn.role}) to ${wpn.name} (userWeaponId=${wpn.userWeaponId})`,
          endpoint: 'party/update_equipment',
          success: Boolean(wpnRes.ok && wpnRes.data?.success !== false),
          detail: wpnRes.ok ? 'OK' : wpnRes.errorText
        });
      }

      // Phase 5: Clear & Equip 7-Slot Wind Hexa Summons
      for (const slot of [2, 3, 4, 5]) {
        await this.sieteSvc.gbfAjax(page, 'party/update_equipment', 'POST', {
          special_token: null,
          priority: p,
          equipment: 'summon',
          equipment_id: null,
          set_num: slot
        });
      }
      for (const slot of [1, 2]) {
        await this.sieteSvc.gbfAjax(page, 'party/update_equipment', 'POST', {
          special_token: null,
          priority: p,
          equipment: 'sub_summon',
          equipment_id: null,
          set_num: slot
        });
      }
      for (const sum of plan.summons) {
        const sumRes = await this.sieteSvc.gbfAjax(page, 'party/update_equipment', 'POST', {
          special_token: null,
          priority: p,
          equipment: sum.equipment,
          equipment_id: sum.userSummonId,
          set_num: sum.slot,
          limit_summon_check: 0
        });
        mutations.push({
          phase: 'summon_grid',
          description: `Set ${sum.role === 'sub_aura' ? 'Sub-Aura' : 'Summon'} Slot ${sum.slot} to ${sum.name} (userSummonId=${sum.userSummonId})`,
          endpoint: 'party/update_equipment',
          success: Boolean(sumRes.ok && sumRes.data?.success !== false),
          detail: sumRes.ok ? 'OK' : sumRes.errorText
        });
      }

      if (options.activateDeck) {
        await this.sieteSvc.gbfAjax(page, 'party/update_last_used_deck', 'POST', {
          special_token: null,
          deck_num: p
        });
      }
    }

    // Live verification via GET /party/deck/{priority}
    const verifyRes = await this.sieteSvc.gbfAjax(page, `party/deck/${deckTarget.priority}`, 'GET');
    let liveDeck = verifyRes.data?.deck;
    let verifiedLiveDeck = this.parseVerifiedLiveDeck(liveDeck, deckTarget.priority);
    let measuredHp = verifiedLiveDeck?.hp;

    // Auto-swap Sub-Aura Slot 2 Raphael -> Temperance (+30% Wind HP) if live HP < 75,000
    if (!dryRun && measuredHp !== undefined && measuredHp < HEXA_COMFORT_HP_THRESHOLD) {
      const temperance = inventory.summons.find(
        s => s.masterId === '2040316000' || s.name.toLowerCase().includes('temperance')
      );
      const currentSubAura2 = plan.summons.find(s => s.equipment === 'sub_summon' && s.slot === 2);
      if (temperance && currentSubAura2 && currentSubAura2.userSummonId !== temperance.userSummonId) {
        const prevHp = measuredHp;
        const swapRes = await this.sieteSvc.gbfAjax(page, 'party/update_equipment', 'POST', {
          special_token: null,
          priority: deckTarget.priority,
          equipment: 'sub_summon',
          equipment_id: temperance.userSummonId,
          set_num: 2,
          limit_summon_check: 0
        });
        const swapOk = Boolean(swapRes.ok && swapRes.data?.success !== false);
        mutations.push({
          phase: 'summon_grid',
          description: `Auto-swap Sub-Aura Slot 2 ${currentSubAura2.name} -> ${temperance.name} Lv${temperance.level} (HP ${prevHp.toLocaleString()} < ${HEXA_COMFORT_HP_THRESHOLD.toLocaleString()})`,
          endpoint: 'party/update_equipment',
          success: swapOk,
          detail: swapOk ? 'OK' : swapRes.errorText
        });

        if (swapOk) {
          temperanceAutoSwapped = true;
          const idx = plan.summons.findIndex(s => s.equipment === 'sub_summon' && s.slot === 2);
          if (idx >= 0) {
            plan.summons[idx] = {
              equipment: 'sub_summon',
              slot: 2,
              role: 'sub_aura',
              userSummonId: temperance.userSummonId,
              masterId: temperance.masterId,
              name: temperance.name,
              level: temperance.level
            };
          }
          const reVerifyRes = await this.sieteSvc.gbfAjax(page, `party/deck/${deckTarget.priority}`, 'GET');
          liveDeck = reVerifyRes.data?.deck;
          verifiedLiveDeck = this.parseVerifiedLiveDeck(liveDeck, deckTarget.priority);
          measuredHp = verifiedLiveDeck?.hp;
          plan.notes.push(
            `Sub-Aura Slot 2 auto-swapped Raphael -> Temperance Lv${temperance.level} (+30% Wind HP): HP ${prevHp.toLocaleString()} -> ${(measuredHp ?? 0).toLocaleString()}.`
          );
        }
      }
    }

    const allMutationsSucceeded = mutations.length === 0 ? true : mutations.every(m => m.success);

    return {
      mode: dryRun ? 'dry_run' : 'live_apply',
      accountId,
      executedAt: new Date().toISOString(),
      deckTarget,
      conflictCheck,
      blockedByActiveWorkflow: false,
      playerProfile,
      slotSummaries,
      availableJobs,
      katzeliaStatus,
      plan,
      mutations,
      allMutationsSucceeded,
      temperanceAutoSwapped,
      measuredHp,
      verifiedLiveDeck
    };
  }

  /**
   * Persists the Hexa setup report JSON to logs/hexa-wind-setup-report.json.
   */
  public static saveReport(result: HexaAutoSetupResult): string {
    const logsDir = path.resolve(process.cwd(), 'logs');
    if (!fs.existsSync(logsDir)) {
      fs.mkdirSync(logsDir, { recursive: true });
    }
    const outPath = path.join(logsDir, 'hexa-wind-setup-report.json');
    fs.writeFileSync(outPath, `${JSON.stringify(result, null, 2)}\n`, 'utf-8');
    return outPath;
  }

  /**
   * Formats a concise human-readable console summary.
   */
  public formatConsoleSummary(result: HexaAutoSetupResult): string {
    const lines: string[] = [];
    const { plan, deckTarget, verifiedLiveDeck } = result;
    lines.push('==============================================================================');
    lines.push(`  HEXA (HEXACHROMATIC HIERARCH) WIND SETUP — [${result.accountId}] -> ${deckTarget.label}`);
    lines.push('==============================================================================');
    lines.push(`  Mode          : ${result.mode.toUpperCase()}`);
    if (result.playerProfile) {
      lines.push(`  Player        : ${result.playerProfile.name} (Rank ${result.playerProfile.rank} | ID ${result.playerProfile.id})`);
    }
    lines.push(`  Target Slot   : ${deckTarget.label}`);
    lines.push(
      `  Jobs Spotted  : Kengo=${result.availableJobs.kengo} | Yamato=${result.availableJobs.yamato} | Onmyoji=${result.availableJobs.onmyoji} | Paladin=${result.availableJobs.paladin}`
    );
    if (result.mutations.length > 0) {
      const okCount = result.mutations.filter(m => m.success).length;
      lines.push(`  Mutations     : ${okCount}/${result.mutations.length} succeeded`);
    }
    if (result.measuredHp !== undefined) {
      lines.push(
        `  Live Deck HP  : ${result.measuredHp.toLocaleString()} HP${result.temperanceAutoSwapped ? ' (Temperance auto-swapped)' : ''}`
      );
    }

    lines.push('\n  [1] MC CLASS & SUBSKILLS:');
    lines.push(`      Class     : ${plan.mcJob.name} (masterId=${plan.mcJob.masterId}, userJobId=${plan.mcJob.userJobId})`);
    for (const sk of plan.mcJob.subskills) {
      lines.push(`      Subskill ${sk.setPos + 1}: ${sk.name} (abilityId=${sk.abilityId})`);
    }

    lines.push('\n  [2] WIND PARTY (100% Wind Slots 1-5):');
    for (const m of plan.party) {
      lines.push(
        `      Slot ${m.slot} (${m.role.padEnd(9)}): ${m.name} (Lv${m.level}, ${m.evolution}★, userNpcId=${m.userNpcId})`
      );
    }

    lines.push(`\n  [3] WEAPON GRID (${plan.weapons.length}/${deckTarget.maxWeaponSlots} Slots):`);
    for (const w of plan.weapons) {
      const arousalTag = w.arousalForm ? ` [${w.arousalForm}]` : '';
      lines.push(
        `      Slot ${String(w.slot).padStart(2, ' ')} (${w.role.padEnd(8)}): ${w.name} Lv${w.level}${arousalTag} (userWeaponId=${w.userWeaponId})`
      );
    }

    lines.push('\n  [4] SUMMONS (No Belial, No Judgement):');
    for (const s of plan.summons) {
      const label =
        s.role === 'main' ? 'Main Slot 1' : s.role === 'sub' ? `Sub Slot ${s.slot} ` : `Sub-Aura ${s.slot} `;
      lines.push(`      ${label}     : ${s.name} Lv${s.level} (userSummonId=${s.userSummonId})`);
    }

    if (plan.notes.length > 0) {
      lines.push('\n  [5] NOTES:');
      for (const n of plan.notes) {
        lines.push(`      - ${n}`);
      }
    }

    if (verifiedLiveDeck && result.mode === 'live_apply') {
      lines.push(`\n  [6] VERIFIED LIVE DECK (/party/deck/${verifiedLiveDeck.priority}):`);
      lines.push(
        `      MC: ${verifiedLiveDeck.mcJobName} [${verifiedLiveDeck.mcSubskills.join(', ')}] | HP: ${verifiedLiveDeck.hp.toLocaleString()}`
      );
      lines.push(`      NPCs    : ${verifiedLiveDeck.npcs.join(' | ')}`);
      lines.push(`      Weapons : ${verifiedLiveDeck.weapons.join(' | ')}`);
      lines.push(
        `      Summons : ${verifiedLiveDeck.summons.join(' | ')} || ${verifiedLiveDeck.subSummons.join(' | ')}`
      );
    }

    lines.push('==============================================================================');
    return lines.join('\n');
  }
}
