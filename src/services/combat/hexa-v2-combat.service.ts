// src/services/combat/hexa-v2-combat.service.ts
import type { Page } from 'puppeteer-core';
import type { CombatExecutionService } from '../../engines/universal/combat-execution.service.js';
import type { CombatResolutionService } from '../../engines/universal/combat-resolution.service.js';
import type { UniversalContext } from '../../engines/universal/types.js';
import type { WorkflowStep } from '../../types/workflow.types.js';

export type HexaOmenKind =
  | 'iridis_40'
  | 'fatal_chain'
  | 'two_mil_hits'
  | 'triple_attack'
  | 'charge_attack'
  | 'hit_count'
  | 'dispel'
  | 'debuff_count'
  | 'skill_count'
  | 'skill_damage'
  | 'damage_threshold'
  | 'uncancelable_red'
  | 'none';

export interface ClassifiedHexaOmen {
  active: boolean;
  kind: HexaOmenKind;
  omenName: string;
  conditionText: string;
  requiredCount?: number;
  requiredDamage?: number;
  isRedUncancelable: boolean;
}

export interface LiveV2CombatState {
  turn: number;
  bossHpPct: number;
  bossName: string;
  omen: ClassifiedHexaOmen;
  fatalChainPct: number;
  fatalChainReady: boolean;
  chargeAttackOn: boolean;
  allGuarded: boolean;
  anyGuarded: boolean;
  allDead: boolean;
  cheerAvailable: boolean;
  summonEnabled: boolean;
  avgHpRatio: number;
  minHpRatio: number;
  mcAttr?: string;
  frontlineNames?: string[];
  readySkills: Record<string, boolean>;
  readySummons: Record<number, boolean>;
}

function parseDamageAmount(text: string): number | undefined {
  const manMatch = text.match(/(\d+(?:[.,]\d+)?)\s*万/);
  if (manMatch) {
    const val = Number(manMatch[1].replace(/,/g, ''));
    return Number.isFinite(val) ? Math.round(val * 10000) : undefined;
  }
  const numMatch = text.match(/(\d{1,3}(?:,\d{3})+|\d{6,})/);
  if (numMatch) {
    const val = Number(numMatch[1].replace(/,/g, ''));
    return Number.isFinite(val) ? val : undefined;
  }
  const mMatch = text.match(/(\d+(?:\.\d+)?)\s*m\b/i);
  if (mMatch) {
    const val = Number(mMatch[1]);
    return Number.isFinite(val) ? Math.round(val * 1_000_000) : undefined;
  }
  return undefined;
}

function parseCountTarget(text: string): number | undefined {
  const cleaned = text.replace(/2[,.]?000[,.]?000|200万/g, ' ');
  const m =
    cleaned.match(/(\d+)\s*(?:or\s*more\s*)?(?:times|hits?|attacks?|skills?|debuffs?|buffs?|dispels?|c\.?a\.?s?|charge\s*attacks?|triple\s*attacks?)/i) ||
    cleaned.match(/(\d+)\s*回/);
  if (m) {
    const n = Number(m[1]);
    return Number.isFinite(n) && n > 0 ? n : undefined;
  }
  const anyNum = cleaned.match(/\b(\d{1,3})\b/);
  if (anyNum) {
    const n = Number(anyNum[1]);
    return Number.isFinite(n) && n > 0 ? n : undefined;
  }
  return undefined;
}

/**
 * Pure, deterministic V2 omen classifier covering EN + JP Hexachromatic Hierarch omens.
 */
export function classifyHexaOmen(
  omenName: string,
  conditionText: string,
  bossHpPct: number,
  isRedUncancelable: boolean = false
): ClassifiedHexaOmen {
  const cleanName = (omenName || '').trim();
  const cleanCond = (conditionText || '').trim();
  if (!cleanName && !cleanCond) {
    return {
      active: false,
      kind: 'none',
      omenName: '',
      conditionText: '',
      isRedUncancelable: false
    };
  }

  const combined = `${cleanName} ${cleanCond}`.trim();
  const condLower = cleanCond.toLowerCase();
  const combinedLower = combined.toLowerCase();

  // 1. 40% Phase Shift: Iridis Liberatio
  if (
    /iridis\s*liberatio|liberatio|ヴィレ・フリート/i.test(combined) ||
    (isRedUncancelable && bossHpPct <= 42 && bossHpPct >= 38 && !/pearl|sky\s*dragon|六竜|真玉/i.test(combined))
  ) {
    return {
      active: true,
      kind: 'iridis_40',
      omenName: cleanName,
      conditionText: cleanCond,
      isRedUncancelable: true
    };
  }

  // 2. Uncancelable red omen
  if (isRedUncancelable || /uncancelable|cannot be canceled|解除不可/i.test(combinedLower)) {
    return {
      active: true,
      kind: 'uncancelable_red',
      omenName: cleanName,
      conditionText: cleanCond,
      isRedUncancelable: true
    };
  }

  // 3. Fatal Chain
  if (/fatal\s*chain|フェイタルチェイン|\bfc\b/i.test(condLower) || /fatal\s*chain|フェイタルチェイン/i.test(combinedLower)) {
    return {
      active: true,
      kind: 'fatal_chain',
      omenName: cleanName,
      conditionText: cleanCond,
      requiredCount: 1,
      isRedUncancelable: false
    };
  }

  // 4. 2,000,000+ damage x N hits (90% / 70% / 50% / 15% trials)
  if (/2[,.]?000[,.]?000|200万/i.test(cleanCond)) {
    return {
      active: true,
      kind: 'two_mil_hits',
      omenName: cleanName,
      conditionText: cleanCond,
      requiredCount: parseCountTarget(cleanCond) ?? 12,
      requiredDamage: 2_000_000,
      isRedUncancelable: false
    };
  }

  // 4b. Hexa 40% Pearl Trial ("Perform 18 Triple Attacks or 18 Charge Attacks" / Sky Dragons' Trial)
  // Must run BEFORE triple_attack so Wind Kengo keeps Charge Attack ON and clears via 18 CA.
  if (
    (/(?:triple\s*attack|トリプルアタック)/i.test(condLower) &&
      /(?:charge\s*attack|c\.?\s*a\.?|奥義)/i.test(condLower)) ||
    /sky\s*dragon|六竜|真玉/i.test(combinedLower)
  ) {
    return {
      active: true,
      kind: 'charge_attack',
      omenName: cleanName,
      conditionText: cleanCond,
      requiredCount: parseCountTarget(cleanCond) ?? 18,
      isRedUncancelable: false
    };
  }

  // 5. Triple Attack omen (4 TA)
  if (/triple\s*attack|トリプルアタック|\bta\b/i.test(condLower)) {
    return {
      active: true,
      kind: 'triple_attack',
      omenName: cleanName,
      conditionText: cleanCond,
      requiredCount: parseCountTarget(cleanCond) ?? 4,
      isRedUncancelable: false
    };
  }

  // 6. Charge Attack count or Charge Attack damage (5 CA / 18 CA Pearl / 20M CA DMG)
  if (/charge\s*attack|c\.?\s*a\.?|奥義/i.test(condLower)) {
    const isDmg = /damage|dmg|ダメージ/i.test(condLower) && !/times|回/i.test(condLower);
    return {
      active: true,
      kind: 'charge_attack',
      omenName: cleanName,
      conditionText: cleanCond,
      requiredCount: isDmg ? undefined : (parseCountTarget(cleanCond) ?? 5),
      requiredDamage: isDmg ? (parseDamageAmount(cleanCond) ?? 20_000_000) : undefined,
      isRedUncancelable: false
    };
  }

  // 7. Dispel buffs (3 dispels)
  if (/dispel|remove.*buff|強化効果.*(?:解除|無効)|ディスペル/i.test(condLower)) {
    return {
      active: true,
      kind: 'dispel',
      omenName: cleanName,
      conditionText: cleanCond,
      requiredCount: parseCountTarget(cleanCond) ?? 3,
      isRedUncancelable: false
    };
  }

  // 8. Debuff count (10 debuffs)
  if (/debuff|弱体効果/i.test(condLower)) {
    return {
      active: true,
      kind: 'debuff_count',
      omenName: cleanName,
      conditionText: cleanCond,
      requiredCount: parseCountTarget(cleanCond) ?? 10,
      isRedUncancelable: false
    };
  }

  // 9. Skill Damage threshold (20M Skill DMG)
  if (/skill\s*(?:dmg|damage)|アビリティダメージ/i.test(condLower)) {
    return {
      active: true,
      kind: 'skill_damage',
      omenName: cleanName,
      conditionText: cleanCond,
      requiredDamage: parseDamageAmount(cleanCond) ?? 20_000_000,
      isRedUncancelable: false
    };
  }

  // 10. Skill cast count (Use 5 skills)
  if (/(?:use|cast|activate).*skill|\bskills?\b|アビリティを/i.test(condLower)) {
    return {
      active: true,
      kind: 'skill_count',
      omenName: cleanName,
      conditionText: cleanCond,
      requiredCount: parseCountTarget(cleanCond) ?? 5,
      isRedUncancelable: false
    };
  }

  // 11. Hit count (36 hits / 40 hits)
  if (/\bhits?\b|回(?:攻撃|ダメージ)|回以上/i.test(condLower)) {
    return {
      active: true,
      kind: 'hit_count',
      omenName: cleanName,
      conditionText: cleanCond,
      requiredCount: parseCountTarget(cleanCond) ?? 36,
      isRedUncancelable: false
    };
  }

  // 12. Raw damage threshold (e.g. 25,000,000 DMG)
  return {
    active: true,
    kind: 'damage_threshold',
    omenName: cleanName,
    conditionText: cleanCond,
    requiredDamage: parseDamageAmount(cleanCond) ?? 25_000_000,
    isRedUncancelable: false
  };
}

/**
 * Extracts and classifies the active Battle System V2 omen from GBF's authoritative
 * `stage.pJsnData.special_skill_indicate` (or `status.special_skill_indicate`) array.
 */
export function extractV2OmenFromIndicate(indicateList: any[], bossHpPct: number): ClassifiedHexaOmen {
  if (!Array.isArray(indicateList) || indicateList.length === 0) {
    return classifyHexaOmen('', '', bossHpPct, false);
  }

  const hasContent = (entry: any): boolean => {
    if (!entry || typeof entry !== 'object') return false;
    const name = String(entry.special_skill_name || '').trim();
    const comment = String(entry.special_skill_comment || '').trim();
    const texts = Array.isArray(entry.interrupt_display_text)
      ? entry.interrupt_display_text.map((t: any) => String(t || '').trim()).filter(Boolean)
      : [];
    return Boolean(name || texts.length > 0 || comment);
  };

  const entry =
    indicateList.find(e => hasContent(e) && (Number(e.pos) === 0 || e.pos === undefined)) ||
    indicateList.find(hasContent);

  if (!entry) {
    return classifyHexaOmen('', '', bossHpPct, false);
  }

  const name = String(entry.special_skill_name || '').trim();
  const interruptTexts = Array.isArray(entry.interrupt_display_text)
    ? entry.interrupt_display_text.map((t: any) => String(t || '').trim()).filter(Boolean)
    : [];
  const condText =
    interruptTexts.length > 0
      ? interruptTexts.join(' / ')
      : String(entry.special_skill_comment || '').trim();
  const isRedUncancelable = interruptTexts.length === 0 || Number(entry.special_skill_type) === 2;

  return classifyHexaOmen(name, condText, bossHpPct, isRedUncancelable);
}

export class HexaV2CombatService {
  /**
   * Reads live V2 combat state, active omen, FC gauge, CA lock, guard status, and cooldowns.
   */
  public async readLiveV2State(page: Page): Promise<LiveV2CombatState> {
    const raw = await page
      .evaluate(() => {
        const stage = (window as any).stage;
        const gStatus = stage?.gGameStatus;
        const pJsn = stage?.pJsnData;

        const turn = Number(pJsn?.turn || gStatus?.turn || 1);

        // Boss HP%
        const rawBoss = gStatus?.boss?.param || pJsn?.boss?.param || stage?.gEnemyStatus || [];
        const bosses = Array.isArray(rawBoss) ? rawBoss : Object.values(rawBoss || {});
        const boss: any = bosses.find((b: any) => b && b.hp !== undefined) || bosses[0] || {};
        const maxHp = Number(boss?.hpmax || 1);
        const curHp = Number(boss?.hp ?? maxHp);
        const bossHpPct = maxHp > 0 ? (Math.max(0, curHp) / maxHp) * 100 : 100;
        const rawBossName = typeof boss?.name === 'object' && boss.name ? (boss.name.en || boss.name.ja || '') : boss?.name;
        const bossName = String(rawBossName || 'Boss');

        // Omen extraction (authoritative V2 special_skill_indicate + DOM/boss fallback)
        const indicateList = Array.isArray(pJsn?.special_skill_indicate)
          ? pJsn.special_skill_indicate
          : Array.isArray(pJsn?.status?.special_skill_indicate)
            ? pJsn.status.special_skill_indicate
            : [];

        const omenRoot = document.querySelector('.prt-special-skill, .prt-omen, .prt-cancel-condition') as HTMLElement | null;
        let omenName = '';
        let conditionText = '';
        let isRed = false;

        if (omenRoot && omenRoot.offsetParent !== null) {
          const nameEl = omenRoot.querySelector('.prt-omen-name, .txt-omen-name, .prt-special-name, .name') as HTMLElement | null;
          const condEl = omenRoot.querySelector('.prt-cancel-condition, .prt-omen-condition, .txt-omen-condition, .condition') as HTMLElement | null;
          omenName = (nameEl?.innerText || '').trim();
          conditionText = (condEl?.innerText || '').trim();
          const rootText = (omenRoot.innerText || '').trim();
          if (!conditionText && rootText) conditionText = rootText;
          if (!omenName && rootText) omenName = rootText.split('\n')[0]?.trim() || '';
          const cls = (omenRoot.className || '').toLowerCase();
          isRed =
            cls.includes('red') ||
            cls.includes('uncancel') ||
            cls.includes('type-2') ||
            Boolean(omenRoot.querySelector('.red, .uncancelable'));
        }

        if (!conditionText && !omenName) {
          const spec = boss?.special_skill || gStatus?.special_skill || pJsn?.special_skill;
          if (spec) {
            omenName = String(spec.name || spec.title || '');
            conditionText = String(spec.condition || spec.cancel_condition || spec.comment || '');
            if (spec.cancel_flag === 0 || spec.is_cancel === false) isRed = true;
          }
        }

        const isVisible = (sel: string): boolean => {
          const el = document.querySelector(sel) as HTMLElement | null;
          return Boolean(el && el.offsetParent !== null && window.getComputedStyle(el).display !== 'none');
        };

        // Player wipe / Cheer availability check
        const players = pJsn?.player?.param || gStatus?.player?.param || [];
        const playersList = (Array.isArray(players) ? players : Object.values(players || {})) as any[];
        const frontlineList = playersList.slice(0, 4);
        const allDead =
          Boolean(gStatus?.player?.all_dead) ||
          (playersList.length > 0 && playersList.every((p: any) => Number(p?.alive ?? 1) === 0));
        const cheerAvailable =
          !gStatus?.cheer_compleate &&
          (Boolean(pJsn?.cheer_status) || isVisible('.pop-cheer .btn-cheer') || isVisible('.prt-tips[cheer="1"]'));

        // Fatal Chain gauge (#prt-advanced-command .btn-cb-gauge + pJsnData.chain_burst_gauge)
        const fcBtn = document.querySelector('#prt-advanced-command .btn-cb-gauge, .btn-fatal-chain') as HTMLElement | null;
        const fcGaugeRaw = Number(
          pJsn?.chain_burst_gauge ??
            gStatus?.chain_burst_gauge ??
            pJsn?.fatal_chain_gauge ??
            gStatus?.fatal_chain_gauge ??
            gStatus?.fc_gauge ??
            pJsn?.fc_gauge ??
            fcBtn?.getAttribute('data-gauge') ??
            0
        );
        const fcLimit = Number(pJsn?.fatal_chain?.limit || 100) || 100;
        const fcReadyDom = Boolean(
          fcBtn &&
            fcBtn.offsetParent !== null &&
            window.getComputedStyle(fcBtn).display !== 'none' &&
            (fcBtn.classList.contains('ready') ||
              fcBtn.classList.contains('available') ||
              fcBtn.classList.contains('on') ||
              fcBtn.classList.contains('active') ||
              fcBtn.classList.contains('display-on')) &&
            !fcBtn.classList.contains('disabled') &&
            !fcBtn.classList.contains('off')
        );
        const fatalChainPct = Number.isFinite(fcGaugeRaw) ? fcGaugeRaw : fcReadyDom ? 100 : 0;
        const fatalChainReady = !allDead && (fatalChainPct >= fcLimit || fcReadyDom);

        // Charge attack ON/OFF toggle (.btn-lock.lock0 = ON, .lock1 = OFF)
        const lock1 = document.querySelector('.btn-lock.lock1') as HTMLElement | null;
        const chargeAttackOn = !(lock1 && lock1.offsetParent !== null && window.getComputedStyle(lock1).display !== 'none');

        // Guard status: authoritative pJsnData formation params + #prt-guard-buttons .btn-guard.pos{0..3}
        const formation = pJsn?.formation;
        let guardEligible = 0;
        let guardedCount = 0;
        if (formation && players) {
          for (let pos = 0; pos < 4; pos++) {
            const charIdx = formation[pos];
            const p = charIdx !== undefined ? players[charIdx] : undefined;
            if (!p || Number(p.alive) !== 1 || Number(p.is_guard_unavailable) === 1) continue;
            guardEligible++;
            if (Number(p.is_guard_status) === 1) guardedCount++;
          }
        }
        if (guardEligible === 0) {
          const guardBtns = (
            Array.from(document.querySelectorAll('#prt-guard-buttons .btn-guard, .btn-guard')) as HTMLElement[]
          ).filter(
            el =>
              el.offsetParent !== null &&
              window.getComputedStyle(el).display !== 'none' &&
              !el.classList.contains('disabled')
          );
          guardEligible = guardBtns.length;
          guardedCount = guardBtns.filter(
            el =>
              el.classList.contains('display-on') ||
              el.classList.contains('on') ||
              el.classList.contains('active') ||
              el.classList.contains('guard-on')
          ).length;
        }
        const allGuarded = guardEligible > 0 && guardedCount >= guardEligible;
        const anyGuarded = guardedCount > 0;

        // Summon enablement & readiness (slots 1..6)
        const summonBtn = document.querySelector('.btn-command-summon') as HTMLElement | null;
        const summonEnabled =
          gStatus?.summon_enable !== 0 &&
          gStatus?.summon_enable !== false &&
          !(summonBtn && summonBtn.classList.contains('summon-off'));

        const readySummons: Record<number, boolean> = {};
        const rawSummons = gStatus?.summon || pJsn?.summon;
        const summonsList = Array.isArray(rawSummons) ? rawSummons : Object.values(rawSummons || {});
        for (let slot = 1; slot <= 6; slot++) {
          const s: any =
            slot === 6 && (gStatus?.supporter || pJsn?.supporter)
              ? gStatus?.supporter || pJsn?.supporter
              : summonsList.find((item: any) => Number(item?.pos) === slot) || summonsList[slot - 1];
          if (s) {
            const recast = String(s.recast ?? '');
            readySummons[slot] = (recast === '0' || recast === '') && s.available_flag !== 0 && s.available_flag !== false;
          } else {
            const domSum = document.querySelector(
              slot === 6 ? '.lis-summon.supporter, .lis-summon[pos="6"]' : `.lis-summon[pos="${slot}"]`
            ) as HTMLElement | null;
            if (domSum) {
              const rAttr = domSum.getAttribute('summon-recast') || domSum.getAttribute('recast') || '';
              readySummons[slot] =
                !domSum.classList.contains('btn-summon-unavailable') &&
                !domSum.classList.contains('disabled') &&
                (rAttr === '0' || rAttr === '');
            } else {
              readySummons[slot] = false;
            }
          }
        }

        // Frontline HP ratios & live combat party inspection
        const mcAttr = frontlineList[0]?.attr !== undefined ? String(frontlineList[0].attr) : '';
        const frontlineNames = frontlineList.map((p: any) => String(p?.name || '').trim()).filter(Boolean);
        let totalHp = 0;
        let totalMaxHp = 0;
        let minHpRatio = 1.0;
        for (const p of frontlineList) {
          if (p && p.alive !== 0) {
            const c = Number(p.hp) || 0;
            const m = Number(p.hpmax) || 1;
            const ratio = c / m;
            totalHp += c;
            totalMaxHp += m;
            if (ratio < minHpRatio) minHpRatio = ratio;
          }
        }
        const avgHpRatio = totalMaxHp > 0 ? totalHp / totalMaxHp : 1.0;

        // Skill readiness map ("c-s" -> boolean)
        const readySkills: Record<string, boolean> = {};
        const abilityMap = pJsn?.ability || {};
        const charKeys = Object.keys(abilityMap);
        if (charKeys.length > 0) {
          for (const charKey of charKeys) {
            const charObj = abilityMap[charKey];
            if (!charObj || charObj.alive === 0) continue;
            const charPos = charObj.pos !== undefined ? Number(charObj.pos) : Number(charKey) - 1;
            const charNum = charPos + 1;
            if (charNum < 1 || charNum > 4) continue;
            const list = charObj.list || {};
            for (const [slotKey, abRaw] of Object.entries(list) as [string, any][]) {
              const slotNum = Number(slotKey);
              if (slotNum < 1 || slotNum > 4) continue;
              const ab = Array.isArray(abRaw) ? abRaw[0] : abRaw;
              if (!ab) continue;
              const recast = String(ab['ability-recast'] ?? '');
              const reqMet = ab['requirement_result_flag'] !== false;
              readySkills[`${charNum}-${slotNum}`] = (recast === '0' || recast === '') && reqMet;
            }
          }
        } else {
          for (let c = 1; c <= 4; c++) {
            for (let s = 1; s <= 4; s++) {
              const btn = document.querySelector(`.ability-character-num-${c}-${s}`) as HTMLElement | null;
              if (btn) {
                const recast = btn.getAttribute('ability-recast');
                readySkills[`${c}-${s}`] =
                  !btn.classList.contains('btn-ability-unavailable') &&
                  !btn.classList.contains('btn-ability-off') &&
                  (recast === '0' || recast === '' || recast === null);
              }
            }
          }
        }

        return {
          turn,
          bossHpPct,
          bossName,
          indicateList,
          omenName,
          conditionText,
          isRed,
          fatalChainPct,
          fatalChainReady,
          chargeAttackOn,
          allGuarded,
          anyGuarded,
          allDead,
          cheerAvailable,
          summonEnabled,
          avgHpRatio,
          minHpRatio,
          mcAttr,
          frontlineNames,
          readySkills,
          readySummons
        };
      })
      .catch(() => ({
        turn: 1,
        bossHpPct: 100,
        bossName: 'Boss',
        indicateList: [] as any[],
        omenName: '',
        conditionText: '',
        isRed: false,
        fatalChainPct: 0,
        fatalChainReady: false,
        chargeAttackOn: true,
        allGuarded: false,
        anyGuarded: false,
        allDead: false,
        cheerAvailable: false,
        summonEnabled: false,
        avgHpRatio: 1,
        minHpRatio: 1,
        mcAttr: '',
        frontlineNames: [] as string[],
        readySkills: {} as Record<string, boolean>,
        readySummons: {} as Record<number, boolean>
      }));

    const indicateOmen = extractV2OmenFromIndicate(raw.indicateList, raw.bossHpPct);
    const omen = indicateOmen.active
      ? indicateOmen
      : classifyHexaOmen(raw.omenName, raw.conditionText, raw.bossHpPct, raw.isRed);

    return {
      turn: raw.turn,
      bossHpPct: raw.bossHpPct,
      bossName: raw.bossName,
      omen,
      fatalChainPct: raw.fatalChainPct,
      fatalChainReady: raw.fatalChainReady,
      chargeAttackOn: raw.chargeAttackOn,
      allGuarded: raw.allGuarded,
      anyGuarded: raw.anyGuarded,
      allDead: raw.allDead,
      cheerAvailable: raw.cheerAvailable,
      summonEnabled: raw.summonEnabled,
      avgHpRatio: raw.avgHpRatio,
      minHpRatio: raw.minHpRatio,
      mcAttr: raw.mcAttr,
      frontlineNames: raw.frontlineNames,
      readySkills: raw.readySkills,
      readySummons: raw.readySummons
    };
  }

  /**
   * Activates V2 Fatal Chain (#prt-advanced-command .btn-cb-gauge) when gauge is 100%.
   */
  public async activateFatalChain(page: Page, combatResolution: CombatResolutionService): Promise<boolean> {
    await combatResolution.dismissCombatDrawersAndPopups();
    const netPromise = combatResolution.waitForNetworkResponse('fatal_chain_result.json', 3500);

    const clicked = await page
      .evaluate(() => {
        const fcBtn = document.querySelector('#prt-advanced-command .btn-cb-gauge, .btn-fatal-chain') as HTMLElement | null;
        if (!fcBtn || fcBtn.offsetParent === null || window.getComputedStyle(fcBtn).display === 'none') return false;
        if (fcBtn.classList.contains('disabled') || fcBtn.classList.contains('off')) return false;
        const $ = (window as any).$ || (window as any).Zepto;
        if ($) $(fcBtn).trigger('tap');
        fcBtn.click();
        return true;
      })
      .catch(() => false);

    if (!clicked) return false;

    const okSel = '.pop-confirm-fatal-chain .btn-usual-ok, .pop-fatal-chain .btn-usual-ok, .pop-usual:not(.pop-cheer) .btn-usual-ok';
    await page.waitForSelector(okSel, { visible: true, timeout: 1500 }).catch(() => null);
    await page
      .evaluate((sel: string) => {
        const okBtn = document.querySelector(sel) as HTMLElement | null;
        if (okBtn && okBtn.offsetParent !== null) {
          const $ = (window as any).$ || (window as any).Zepto;
          if ($) $(okBtn).trigger('tap');
          okBtn.click();
        }
      }, okSel)
      .catch(() => null);

    await netPromise;
    await combatResolution.waitForCombatInputReady(3500);
    console.log('[HexaV2] ⚡ Activated Fatal Chain.');
    return true;
  }

  /**
   * Sets V2 Charge Attack lock state (.btn-lock.lock0 = ON, .btn-lock.lock1 = OFF).
   */
  public async setChargeAttackToggle(page: Page, wantOn: boolean): Promise<boolean> {
    return await page
      .evaluate((targetOn: boolean) => {
        const lock0 = document.querySelector('.btn-lock.lock0') as HTMLElement | null;
        const lock1 = document.querySelector('.btn-lock.lock1') as HTMLElement | null;
        const $ = (window as any).$ || (window as any).Zepto;

        if (targetOn && lock1 && lock1.offsetParent !== null && window.getComputedStyle(lock1).display !== 'none') {
          if ($) $(lock1).trigger('tap');
          lock1.click();
          return true;
        }
        if (!targetOn && lock0 && lock0.offsetParent !== null && window.getComputedStyle(lock0).display !== 'none') {
          if ($) $(lock0).trigger('tap');
          lock0.click();
          return true;
        }
        return false;
      }, wantOn)
      .catch(() => false);
  }

  /**
   * Sequentially sets all eligible frontline characters to Guard (or unguards all),
   * waiting for GBF's `isProcessingUpdateGuard` XHR lock after each ally button.
   */
  public async toggleGuardAll(page: Page, wantGuard: boolean): Promise<boolean> {
    let anyEligible = false;

    for (let pos = 0; pos <= 3; pos++) {
      const check = await page
        .evaluate((pIdx: number, guardOn: boolean) => {
          const btn = document.querySelector(
            `#prt-guard-buttons .btn-guard.pos${pIdx}, #prt-guard-buttons .btn-guard[data-pos="${pIdx}"], .btn-guard.pos${pIdx}, .btn-guard[data-pos="${pIdx}"]`
          ) as HTMLElement | null;
          if (
            !btn ||
            btn.offsetParent === null ||
            window.getComputedStyle(btn).display === 'none' ||
            btn.classList.contains('disabled')
          ) {
            return { eligible: false, toggled: false };
          }

          const stage = (window as any).stage;
          const pJsn = stage?.pJsnData;
          const formationId = pJsn?.formation?.[pIdx];
          const param = formationId !== undefined ? pJsn?.player?.param?.[formationId] : undefined;
          if (param && (Number(param.alive) === 0 || Number(param.is_guard_unavailable) === 1)) {
            return { eligible: false, toggled: false };
          }

          const currentlyGuarded =
            btn.classList.contains('display-on') ||
            btn.classList.contains('on') ||
            btn.classList.contains('active') ||
            btn.classList.contains('guard-on') ||
            (param ? Number(param.is_guard_status) === 1 : false);

          if (currentlyGuarded === guardOn) {
            return { eligible: true, toggled: false };
          }

          const $ = (window as any).$ || (window as any).Zepto;
          if ($) $(btn).trigger('tap');
          btn.click();
          return { eligible: true, toggled: true };
        }, pos, wantGuard)
        .catch(() => ({ eligible: false, toggled: false }));

      if (check.eligible) anyEligible = true;
      if (!check.toggled) continue;

      await page
        .waitForFunction(
          (pIdx: number, guardOn: boolean) => {
            const btn = document.querySelector(
              `#prt-guard-buttons .btn-guard.pos${pIdx}, #prt-guard-buttons .btn-guard[data-pos="${pIdx}"], .btn-guard.pos${pIdx}, .btn-guard[data-pos="${pIdx}"]`
            ) as HTMLElement | null;
            const stage = (window as any).stage;
            const pJsn = stage?.pJsnData;
            const formationId = pJsn?.formation?.[pIdx];
            const param = formationId !== undefined ? pJsn?.player?.param?.[formationId] : undefined;
            const busy = Boolean((window as any).Game?.view?.setupView?.isProcessingUpdateGuard);
            if (busy) return false;
            if (!btn) return true;
            const domOn =
              btn.classList.contains('display-on') ||
              btn.classList.contains('on') ||
              btn.classList.contains('active') ||
              btn.classList.contains('guard-on');
            const paramOn = param ? Number(param.is_guard_status) === 1 : domOn;
            return domOn === guardOn && paramOn === guardOn;
          },
          { timeout: 1200 },
          pos,
          wantGuard
        )
        .catch(() => null);
      await new Promise(r => setTimeout(r, 80));
    }

    return anyEligible;
  }

  /**
   * Executes the V2 Omen-Aware Wind Kengo combat loop for Hexachromatic Hierarch
   * (acc1 Ex B Party 1 / Priority 251: Kengo + Charlotta + Catura + Seofon 150).
   */
  public async executeHexaWindCombatLoop(
    page: Page,
    combatExecution: CombatExecutionService,
    combatResolution: CombatResolutionService,
    ctx: UniversalContext,
    step: WorkflowStep,
    runNumber: number
  ): Promise<boolean> {
    const maxTurns = step.maxLoops || 35;
    const delayAfterAttack = step.delayAfterMs !== undefined ? step.delayAfterMs : 300;
    console.log(`[HexaV2] [Run ${runNumber}] Starting Wind Kengo V2 Omen-Aware Loop (maxTurns=${maxTurns})...`);

    for (let loopTurn = 1; loopTurn <= maxTurns; loopTurn++) {
      if (ctx.state.stopRequested) return false;
      if (ctx.template.stopOnCaptcha !== false) await ctx.sentinel.assertSafe();

      if (await combatResolution.tryCheerIfWiped()) {
        ctx.state.currentBattleOutcome = 'WIPED_CHEERED';
        return true;
      }
      if (await combatResolution.isBattleEnded()) {
        console.log(`[HexaV2] [Run ${runNumber}] Battle concluded before turn loop ${loopTurn}.`);
        return true;
      }

      await combatResolution.waitForCombatInputReady(6000);
      if (await combatResolution.tryCheerIfWiped()) {
        ctx.state.currentBattleOutcome = 'WIPED_CHEERED';
        return true;
      }
      if (await combatResolution.isBattleEnded()) return true;

      let state = await this.readLiveV2State(page);
      ctx.state.currentTurn = state.turn;
      if (state.allDead || state.cheerAvailable) {
        const cheered = await combatResolution.tryCheerIfWiped();
        ctx.state.currentBattleOutcome = cheered ? 'WIPED_CHEERED' : 'WIPED';
        return true;
      }

      if (loopTurn === 1) {
        console.log(
          `[HexaV2] [Run ${runNumber}] Live Combat Party: [${(state.frontlineNames || []).join(', ')}] (MC attr=${state.mcAttr || '?'})`
        );
        if (state.mcAttr && state.mcAttr !== '4') {
          console.warn(
            `⚠️ [HexaV2] WARNING: Non-Wind MC detected in Hexa combat (expected Wind attr=4, got attr=${state.mcAttr})!`
          );
        }
      }
      let summonUsedThisTurn = false;
      let preserveCaState = false;

      if (
        state.anyGuarded &&
        state.omen.kind !== 'iridis_40' &&
        state.omen.kind !== 'uncancelable_red'
      ) {
        await this.toggleGuardAll(page, false);
      }

      const omenTag = state.omen.active
        ? `OMEN[${state.omen.kind}]: "${state.omen.omenName}" (${state.omen.conditionText})`
        : 'NO_OMEN';
      console.log(
        `[HexaV2] [Run ${runNumber} | Turn ${state.turn}] HP=${state.bossHpPct.toFixed(1)}% | FC=${state.fatalChainPct}% | MinAllyHP=${(state.minHpRatio * 100).toFixed(0)}% | ${omenTag}`
      );

      const castSkill = async (character: number, skill: number): Promise<boolean> => {
        if (!state.readySkills[`${character}-${skill}`]) return false;
        const ok = await combatExecution.handleSkill({
          code: 'skill',
          name: `Hexa C${character}S${skill}`,
          character,
          skill,
          optional: true,
          waitForNetwork: 'ability_result.json'
        });
        state.readySkills[`${character}-${skill}`] = false;
        return ok;
      };

      const castSummon = async (slot: number): Promise<boolean> => {
        if (summonUsedThisTurn || !state.summonEnabled || !state.readySummons[slot]) return false;
        const ok = await combatExecution.handleSummon({
          code: 'summon',
          name: `Hexa Summon Slot ${slot}`,
          slot,
          optional: true,
          waitForNetwork: 'summon_result.json'
        });
        if (ok) {
          summonUsedThisTurn = true;
          state.summonEnabled = false;
          state.readySummons[slot] = false;
        }
        return ok;
      };

      const refreshSkillsWithQilin = async (): Promise<boolean> => {
        const called = await castSummon(4);
        if (called) {
          state = await this.readLiveV2State(page);
        }
        return called;
      };

      // Sustain check: Blue Potion (< 50% ally HP) & Friend Lucifer (< 75% avg HP)
      if (state.minHpRatio < 0.5) {
        await combatExecution.handleHeal({
          code: 'heal',
          name: 'Hexa Emergency Blue Potion',
          potionType: 'blue',
          optional: true
        });
      }
      if (state.avgHpRatio < 0.75) {
        await castSummon(6);
      }

      // Omen-aware tactical triage
      switch (state.omen.kind) {
        case 'iridis_40': {
          await castSkill(2, 1); // Charlotta S1 Unchallenged
          await this.toggleGuardAll(page, true);
          break;
        }

        case 'fatal_chain': {
          if (state.fatalChainReady) {
            await this.activateFatalChain(page, combatResolution);
          } else {
            const canceled = (await castSkill(4, 4)) || (await castSummon(2));
            if (!canceled) await this.toggleGuardAll(page, true);
          }
          break;
        }

        case 'triple_attack': {
          await this.setChargeAttackToggle(page, false);
          preserveCaState = true;
          await castSkill(1, 3); // No More Doubt (TA)
          await castSkill(1, 4); // Pandemonium (TA + charge gain)
          await castSkill(3, 3); // Catura GTA
          await castSkill(3, 1); // Catura Double Strike
          break;
        }

        case 'two_mil_hits': {
          await this.setChargeAttackToggle(page, true);
          const need = state.omen.requiredCount ?? 12;
          const readyBurstCount = [
            '1-1', '1-3', '1-4', '3-1', '3-2', '2-2', '2-3', '4-1', '4-2', '4-3'
          ].filter(k => state.readySkills[k]).length;

          if (need >= 12 && readyBurstCount < 4) {
            const universalDone = (await castSkill(4, 4)) || (await castSummon(2));
            if (!universalDone) {
              await refreshSkillsWithQilin();
            }
          }
          await castSummon(3); // Beelzebub (3x 2M+ hits + Bore)
          await castSummon(5); // Bahamut Lv250 (if Bubs unavailable)
          for (const [c, s] of [
            [1, 1], [1, 3], [1, 4], [3, 1], [3, 2], [2, 2], [2, 3], [4, 1], [4, 2], [4, 3]
          ]) {
            await castSkill(c, s);
          }
          break;
        }

        case 'charge_attack': {
          await this.setChargeAttackToggle(page, true);
          await castSummon(5); // Bahamut Lv250 CA DMG/Cap
          for (const [c, s] of [[1, 1], [1, 3], [1, 4], [3, 1], [4, 1], [4, 3]]) {
            await castSkill(c, s);
          }
          break;
        }

        case 'hit_count': {
          if (!state.readySkills['3-2']) {
            await this.setChargeAttackToggle(page, false);
            preserveCaState = true;
          }
          for (const [c, s] of [[3, 2], [2, 2], [2, 3], [4, 2], [3, 1], [1, 3], [3, 3]]) {
            await castSkill(c, s);
          }
          await castSummon(2); // Triple Zero extra hits if needed
          break;
        }

        case 'dispel': {
          const bubsOk = await castSummon(3); // Beelzebub = 3 dispels
          if (!bubsOk) {
            await castSkill(1, 2); // MC Dispel
            await castSkill(2, 2); // Charlotta S2 Dispel
            await castSummon(1);   // Zephyrus Dispel
          }
          break;
        }

        case 'debuff_count': {
          await castSummon(2); // Triple Zero debuffs
          await castSummon(3); // Beelzebub debuffs
          await castSkill(3, 2);
          await castSkill(2, 2);
          await castSkill(4, 2);
          if (!summonUsedThisTurn && !state.readySkills['3-2']) {
            await castSkill(4, 4);
          }
          break;
        }

        case 'skill_count': {
          const nonEmergencySlots: Array<[number, number]> = [
            [1, 1], [1, 3], [1, 4], [2, 2], [2, 3], [3, 1], [3, 2], [3, 3], [3, 4], [4, 1], [4, 2], [4, 3]
          ];
          const need = state.omen.requiredCount ?? 5;
          const initialReady = nonEmergencySlots.filter(([c, s]) => state.readySkills[`${c}-${s}`]).length;
          if (initialReady < need) {
            await refreshSkillsWithQilin();
          }
          let castCount = 0;
          for (const [c, s] of nonEmergencySlots) {
            if (castCount >= need) break;
            if (await castSkill(c, s)) castCount++;
          }
          break;
        }

        case 'skill_damage': {
          await castSummon(3);
          await castSummon(2);
          for (const [c, s] of [[2, 2], [2, 3], [3, 2], [3, 4], [4, 2]]) {
            await castSkill(c, s);
          }
          if (!summonUsedThisTurn && !state.readySkills['3-2']) {
            await castSkill(4, 4);
          }
          break;
        }

        case 'damage_threshold': {
          await this.setChargeAttackToggle(page, true);
          await castSummon(5);
          for (const [c, s] of [
            [1, 1], [1, 3], [1, 4], [3, 1], [3, 2], [2, 2], [2, 3], [4, 1], [4, 2], [4, 3]
          ]) {
            await castSkill(c, s);
          }
          break;
        }

        case 'uncancelable_red': {
          await this.toggleGuardAll(page, true);
          break;
        }

        case 'none':
        default: {
          // Normal turn: Kengo battery loop — hold C2S1, C4S4, C1S2, and Summon 4 (Qilin) for omens
          await this.setChargeAttackToggle(page, true);
          await castSummon(5); // Bahamut Lv250
          for (const [c, s] of [[1, 1], [1, 3], [1, 4], [3, 1], [3, 3], [2, 3], [4, 1], [4, 2]]) {
            await castSkill(c, s);
          }
          break;
        }
      }

      if (await combatResolution.isBattleEnded()) return true;

      const attacked = await combatExecution.handleAttack({
        code: 'attack',
        name: `Hexa Turn ${state.turn} Attack`,
        waitForNetwork: 'normal_attack_result.json'
      });
      if (!attacked && !(await combatResolution.isBattleEnded())) {
        console.warn(`[HexaV2] [Run ${runNumber} | Turn ${state.turn}] Attack dispatch unconfirmed.`);
      }

      if (delayAfterAttack > 0) {
        await new Promise(r => setTimeout(r, delayAfterAttack));
      }

      await combatExecution.handleReload({
        code: 'reload',
        name: `Hexa Turn ${state.turn} Reload`,
        preserveCaState
      });

      if (await combatResolution.tryCheerIfWiped()) {
        ctx.state.currentBattleOutcome = 'WIPED_CHEERED';
        return true;
      }
      await combatResolution.syncCurrentHonors();

      if (await combatResolution.isBattleEnded()) {
        console.log(`[HexaV2] [Run ${runNumber}] Battle concluded after Turn ${state.turn}!`);
        return true;
      }
    }

    return true;
  }
}
