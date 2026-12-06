import { Page } from 'puppeteer-core';
import { SentinelWatchdog } from '../sentinel-watchdog.js';
import { logNormalDelay, moveMouseSmoothly, sampleTargetCoordinate } from '../human-motor.js';

export const DEFAULT_GW_EVENT_ID = 'teamraid085';

export type UnfGachaProgressStatus =
  | 'DRAWING'
  | 'ANIMATING'
  | 'RESETTING'
  | 'COMPLETED'
  | 'NEEDS_WEAPON_SETTING'
  | 'FAILED';

export interface UnfGachaProgress {
  cycle: number;
  boxNumber: string;
  tokensRemaining: number | null;
  boxesCleared: number;
  cycleDurationMs?: number;
  status: UnfGachaProgressStatus;
  message: string;
}

export type UnfGachaSummaryStatus =
  | 'COMPLETED'
  | 'STOPPED'
  | 'DEPLETED'
  | 'NEEDS_WEAPON_SETTING'
  | 'FAILED';

export interface UnfGachaSummary {
  eventId: string;
  initialTokens: number | null;
  finalTokens: number | null;
  tokensSpent: number;
  boxesCleared: number;
  lastBoxNumber: string;
  totalDurationMs: number;
  avgMsPerBox: number;
  status: UnfGachaSummaryStatus;
}

export interface UnfGachaOptions {
  eventId?: string;
  maxBoxes?: number;
  drainRemaining?: boolean;
  onProgress?: (p: UnfGachaProgress) => void;
}

interface UnfGachaPageState {
  hash: string;
  boxNum: string;
  tokenCount: number | null;
  bulkBoxCount: number;
  consumeTokens: number | null;
  canDrawBulkBox: boolean;
  canDrawBulkPartial: boolean;
  canUseAll: boolean;
  canDrawStandard: boolean;
  canReset: boolean;
  hasResetConfirm: boolean;
  hasResetDone: boolean;
  hasCanvas: boolean;
  isSettingPage: boolean;
}

interface ResetResult {
  resetCompleted: boolean;
  redirectedToSetting: boolean;
}

const RESET_BTN_SELECTOR = '.prt-event-reset .btn-reset:not(.disable), .btn-reset:not(.disable)';
const RESET_CONFIRM_OK_SELECTOR = '.pop-reset-confirm .btn-usual-ok';
const RESET_DONE_OK_SELECTOR = '.pop-reset .btn-usual-ok';
const RESULT_POPUP_OK_SELECTOR = '.pop-episode .btn-usual-ok, .pop-mission-update .btn-usual-ok';

export class UnfGachaEngine {
  private stopRequested = false;

  constructor(
    private page: Page,
    private sentinel: SentinelWatchdog
  ) {}

  public requestStop(): void {
    this.stopRequested = true;
  }

  public updatePage(page: Page): void {
    this.page = page;
  }

  /**
   * Clears Unite & Fight (Guild Wars) token drawboxes in an automated loop:
   * 1. Draw 1 box (.btn-bulk-play-box / .btn-bulk-play)
   * 2. Tap tap the animation (canvas#cjs-gacha -> #gacha/result)
   * 3. Reset (.btn-reset)
   * 4. Confirm reset (.pop-reset-confirm .btn-usual-ok -> .pop-reset)
   * 5. Reload (#event/<id>/gacha/index)
   * 6. Rerun until maxBoxes reached, tokens depleted, or Revenant Weapon selection required.
   */
  public async clearTokens(options?: UnfGachaOptions): Promise<UnfGachaSummary> {
    const eventId = options?.eventId || DEFAULT_GW_EVENT_ID;
    const maxBoxes = options?.maxBoxes ?? 200;
    const drainRemaining = Boolean(options?.drainRemaining);
    const gachaHash = `#event/${eventId}/gacha/index`;
    const gachaUrl = `https://game.granbluefantasy.jp/${gachaHash}`;

    const startTime = Date.now();
    let initialTokens: number | null = null;
    let finalTokens: number | null = null;
    let lastBoxNumber = 'Unknown';
    let boxesCleared = 0;
    let cycle = 0;
    let consecutiveNoProgress = 0;
    let finalStatus: UnfGachaSummaryStatus | null = null;

    console.log(`[UnfGachaEngine] ========================================`);
    console.log(`[UnfGachaEngine] 🏆 Starting UNF Token Drawbox Clearer`);
    console.log(`[UnfGachaEngine] Event: ${eventId} | URL: ${gachaUrl}`);
    console.log(`[UnfGachaEngine] Max Boxes: ${maxBoxes} | Drain Remaining: ${drainRemaining}`);
    console.log(`[UnfGachaEngine] ========================================`);

    const initialUrl = this.page.url() || '';
    const initialHash = await this.page.evaluate(() => window.location.hash || '').catch(() => '');
    if (!initialUrl.includes(`event/${eventId}/gacha/index`) && !initialHash.includes(`event/${eventId}/gacha/index`)) {
      await this.navigateAndReloadGachaIndex(gachaUrl, false);
    } else {
      await this.waitForLoadingClear();
    }

    while (boxesCleared < maxBoxes && !this.stopRequested) {
      await this.sentinel.assertSafe();
      if (this.stopRequested) break;

      cycle++;
      const cycleStart = Date.now();

      let state = await this.readPageState();

      if (state.isSettingPage) {
        this.logWeaponSettingRequired(eventId);
        options?.onProgress?.({
          cycle,
          boxNumber: lastBoxNumber,
          tokensRemaining: finalTokens,
          boxesCleared,
          status: 'NEEDS_WEAPON_SETTING',
          message: `Redirected to #event/${eventId}/gacha/setting — Revenant Weapon selection required.`
        });
        finalStatus = 'NEEDS_WEAPON_SETTING';
        break;
      }

      if (initialTokens === null && state.tokenCount !== null) {
        initialTokens = state.tokenCount;
      }
      if (state.tokenCount !== null) {
        finalTokens = state.tokenCount;
      }
      if (state.boxNum !== 'Unknown') {
        lastBoxNumber = state.boxNum;
      }

      console.log(
        `\n[UnfGachaEngine] [Cycle #${cycle}] Box #${state.boxNum} | Tokens: ${state.tokenCount?.toLocaleString() ?? 'Unknown'} | Hash: ${state.hash || '(none)'}`
      );
      console.log(
        `   Actions -> BulkBox: ${state.canDrawBulkBox} (x${state.bulkBoxCount}) | Partial: ${state.canDrawBulkPartial} | Reset: ${state.canReset}`
      );

      // Case A: Box is already ready to reset (target item pulled or box emptied)
      if (state.canReset || state.hasResetConfirm || state.hasResetDone) {
        console.log('[UnfGachaEngine] ✨ Box ready to reset. Executing reset -> confirm -> reload...');
        options?.onProgress?.({
          cycle,
          boxNumber: state.boxNum,
          tokensRemaining: finalTokens,
          boxesCleared,
          status: 'RESETTING',
          message: `Resetting Box #${state.boxNum}`
        });

        const resetRes = await this.executeResetAndReload(gachaUrl);
        if (resetRes.redirectedToSetting) {
          this.logWeaponSettingRequired(eventId);
          options?.onProgress?.({
            cycle,
            boxNumber: state.boxNum,
            tokensRemaining: finalTokens,
            boxesCleared,
            status: 'NEEDS_WEAPON_SETTING',
            message: `Redirected to #event/${eventId}/gacha/setting after reset.`
          });
          finalStatus = 'NEEDS_WEAPON_SETTING';
          break;
        }

        if (resetRes.resetCompleted) {
          boxesCleared++;
          consecutiveNoProgress = 0;
          const postState = await this.readPageState();
          if (postState.tokenCount !== null) finalTokens = postState.tokenCount;
          const cycleDurationMs = Date.now() - cycleStart;

          console.log(
            `[UnfGachaEngine] ✅ Box #${state.boxNum} reset & reloaded in ${(cycleDurationMs / 1000).toFixed(2)}s (Total cleared: ${boxesCleared})`
          );
          options?.onProgress?.({
            cycle,
            boxNumber: state.boxNum,
            tokensRemaining: finalTokens,
            boxesCleared,
            cycleDurationMs,
            status: 'COMPLETED',
            message: `Reset Box #${state.boxNum} successfully`
          });
          continue;
        }
      }

      // Case B: Draw button available
      let drawSelector: string | null = null;
      let boxesThisDraw = 0;

      if (state.canDrawBulkBox) {
        drawSelector = '.prt-event-gacha .btn-bulk-play-box:not(.disable)';
        boxesThisDraw = state.bulkBoxCount;
      } else if (state.canDrawBulkPartial) {
        drawSelector = '.prt-event-gacha .btn-bulk-play:not(.disable)';
        boxesThisDraw = 1;
      } else if (drainRemaining && state.canUseAll) {
        drawSelector = '.prt-event-gacha .btn-use-all:not(.disable)';
        boxesThisDraw = 0;
      } else if (drainRemaining && state.canDrawStandard) {
        drawSelector = '.prt-event-gacha .btn-gacha:not([disable="true"]):not(.disable)';
        boxesThisDraw = 0;
      }

      if (drawSelector) {
        consecutiveNoProgress = 0;
        console.log(`[UnfGachaEngine] 🎁 Step 1/5: Drawing (${drawSelector})...`);
        options?.onProgress?.({
          cycle,
          boxNumber: state.boxNum,
          tokensRemaining: finalTokens,
          boxesCleared,
          status: 'DRAWING',
          message: `Drawing Box #${state.boxNum}`
        });

        const tappedDraw = await this.tapSelectorSingle(drawSelector);
        if (!tappedDraw) {
          console.log('[UnfGachaEngine] ⚠️ Draw button disappeared before tap. Reloading index...');
          await this.navigateAndReloadGachaIndex(gachaUrl, true);
          continue;
        }

        // Wait up to 8s for transition to gacha/action, gacha/result, or gacha/setting
        const transitionHash = await this.waitForDrawTransition(8000);
        if (transitionHash.includes('gacha/setting')) {
          this.logWeaponSettingRequired(eventId);
          options?.onProgress?.({
            cycle,
            boxNumber: state.boxNum,
            tokensRemaining: finalTokens,
            boxesCleared,
            status: 'NEEDS_WEAPON_SETTING',
            message: `Redirected to #event/${eventId}/gacha/setting.`
          });
          finalStatus = 'NEEDS_WEAPON_SETTING';
          break;
        }

        // Step 2: Tap tap the animation if on gacha/action
        if (transitionHash.includes('gacha/action') || (await this.isOnActionScreen())) {
          console.log('[UnfGachaEngine] ✨ Step 2/5: Tapping through draw animation...');
          options?.onProgress?.({
            cycle,
            boxNumber: state.boxNum,
            tokensRemaining: finalTokens,
            boxesCleared,
            status: 'ANIMATING',
            message: `Skipping animation for Box #${state.boxNum}`
          });
          await this.tapThroughAnimation(gachaUrl);
        }

        // Step 3-5: Reset -> Confirm Reset -> Reload
        console.log('[UnfGachaEngine] 🔄 Step 3-5/5: Resetting box -> confirming -> reloading...');
        options?.onProgress?.({
          cycle,
          boxNumber: state.boxNum,
          tokensRemaining: finalTokens,
          boxesCleared,
          status: 'RESETTING',
          message: `Resetting Box #${state.boxNum}`
        });

        const resetRes = await this.executeResetAndReload(gachaUrl);
        if (resetRes.redirectedToSetting) {
          if (resetRes.resetCompleted) {
            boxesCleared += boxesThisDraw > 0 ? boxesThisDraw : 1;
          }
          this.logWeaponSettingRequired(eventId);
          options?.onProgress?.({
            cycle,
            boxNumber: state.boxNum,
            tokensRemaining: finalTokens,
            boxesCleared,
            status: 'NEEDS_WEAPON_SETTING',
            message: `Redirected to #event/${eventId}/gacha/setting (Box #61+ weapon required).`
          });
          finalStatus = 'NEEDS_WEAPON_SETTING';
          break;
        }

        if (resetRes.resetCompleted) {
          boxesCleared += boxesThisDraw > 0 ? boxesThisDraw : 1;
          const postState = await this.readPageState();
          if (postState.tokenCount !== null) finalTokens = postState.tokenCount;
          if (postState.boxNum !== 'Unknown') lastBoxNumber = postState.boxNum;

          const cycleDurationMs = Date.now() - cycleStart;
          console.log(
            `[UnfGachaEngine] ✅ Box #${state.boxNum} cleared, reset & reloaded in ${(cycleDurationMs / 1000).toFixed(2)}s (Total cleared: ${boxesCleared})`
          );
          options?.onProgress?.({
            cycle,
            boxNumber: state.boxNum,
            tokensRemaining: finalTokens,
            boxesCleared,
            cycleDurationMs,
            status: 'COMPLETED',
            message: `Cleared, reset, and reloaded Box #${state.boxNum}`
          });
        } else {
          // Draw finished without making box resettable (e.g., partial drain); reload index so next cycle reads fresh state
          await this.navigateAndReloadGachaIndex(gachaUrl, true);
          const postState = await this.readPageState();
          if (postState.tokenCount !== null) finalTokens = postState.tokenCount;
        }

        if (boxesCleared < maxBoxes && !this.stopRequested) {
          await logNormalDelay(300, 0.25);
        }
        continue;
      }

      // Case C: Neither draw nor reset available
      const insufficientForBox =
        state.tokenCount !== null &&
        (state.tokenCount < 2 || (!drainRemaining && state.consumeTokens !== null && state.tokenCount < state.consumeTokens));

      if (insufficientForBox) {
        console.log(
          `[UnfGachaEngine] 🏁 Tokens insufficient for another drawbox (Remaining: ${state.tokenCount}). Stopping.`
        );
        finalStatus = 'DEPLETED';
        break;
      }

      consecutiveNoProgress++;
      if (consecutiveNoProgress >= 3) {
        console.error(
          `[UnfGachaEngine] ❌ No draw or reset actions available after ${consecutiveNoProgress} attempts (Hash: ${state.hash}). Stopping.`
        );
        options?.onProgress?.({
          cycle,
          boxNumber: state.boxNum,
          tokensRemaining: finalTokens,
          boxesCleared,
          status: 'FAILED',
          message: `Stuck with no draw/reset buttons at hash ${state.hash}`
        });
        finalStatus = 'FAILED';
        break;
      }

      console.log(
        `[UnfGachaEngine] ⚠️ No draw/reset button found (attempt ${consecutiveNoProgress}/3). Reloading ${gachaHash}...`
      );
      await this.navigateAndReloadGachaIndex(gachaUrl, true);
    }

    const totalDurationMs = Date.now() - startTime;
    const tokensSpent =
      initialTokens !== null && finalTokens !== null ? Math.max(0, initialTokens - finalTokens) : 0;
    const avgMsPerBox = boxesCleared > 0 ? Math.round(totalDurationMs / boxesCleared) : 0;

    if (!finalStatus) {
      if (this.stopRequested) {
        finalStatus = 'STOPPED';
      } else if (finalTokens !== null && finalTokens < 2) {
        finalStatus = 'DEPLETED';
      } else {
        finalStatus = 'COMPLETED';
      }
    }

    console.log(`\n[UnfGachaEngine] ========================================`);
    console.log(`[UnfGachaEngine] 🎉 UNF Token Drawbox Clearing Finished!`);
    console.log(`[UnfGachaEngine] Status:        ${finalStatus}`);
    console.log(`[UnfGachaEngine] Boxes Cleared: ${boxesCleared} (Last Box: #${lastBoxNumber})`);
    console.log(
      `[UnfGachaEngine] Tokens Spent:  ${tokensSpent.toLocaleString()} (Remaining: ${finalTokens?.toLocaleString() ?? 'Unknown'})`
    );
    console.log(
      `[UnfGachaEngine] Duration:      ${(totalDurationMs / 1000).toFixed(1)}s${avgMsPerBox > 0 ? ` (${(avgMsPerBox / 1000).toFixed(2)}s/box)` : ''}`
    );
    console.log(`[UnfGachaEngine] ========================================`);

    return {
      eventId,
      initialTokens,
      finalTokens,
      tokensSpent,
      boxesCleared,
      lastBoxNumber,
      totalDurationMs,
      avgMsPerBox,
      status: finalStatus
    };
  }

  private logWeaponSettingRequired(eventId: string): void {
    console.warn(
      `\n⚠️ [UnfGachaEngine] Reached #event/${eventId}/gacha/setting — Please select a Revenant Weapon reset target in-game (required for Drawbox #61+), then rerun.`
    );
  }

  private async sleep(ms: number): Promise<void> {
    await new Promise(resolve => setTimeout(resolve, ms));
  }

  private async waitForLoadingClear(timeoutMs = 6000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline && !this.stopRequested) {
      const loading = await this.page
        .evaluate(() => {
          const shownMask = document.querySelector('#loading.show, .mask.show');
          if (shownMask) return true;
          const loadingEl = document.querySelector('#loading') as HTMLElement | null;
          if (!loadingEl) return false;
          const style = window.getComputedStyle ? window.getComputedStyle(loadingEl) : null;
          return style ? style.display !== 'none' && style.visibility !== 'hidden' : false;
        })
        .catch(() => false);
      if (!loading) return;
      await this.sleep(100);
    }
  }

  private async navigateAndReloadGachaIndex(gachaUrl: string, forceReload = true): Promise<void> {
    const hashIdx = gachaUrl.indexOf('#');
    const targetHash = hashIdx !== -1 ? gachaUrl.substring(hashIdx) : '#event/teamraid085/gacha/index';
    const currentUrl = this.page.url() || '';

    if (!currentUrl.includes('game.granbluefantasy.jp')) {
      await this.page.goto(gachaUrl, { waitUntil: 'domcontentloaded', timeout: 15000 }).catch(() => null);
    } else {
      await this.page
        .evaluate((hash: string) => {
          if (window.location.hash !== hash) {
            window.location.hash = hash;
          }
        }, targetHash)
        .catch(() => null);

      if (forceReload) {
        await this.page.reload({ waitUntil: 'domcontentloaded', timeout: 15000 }).catch(() => null);
      }
    }

    await this.waitForLoadingClear(6000);

    // Wait for gacha DOM or setting redirect to mount
    const deadline = Date.now() + 6000;
    while (Date.now() < deadline && !this.stopRequested) {
      const ready = await this.page
        .evaluate(() => {
          if (window.location.hash.includes('gacha/setting')) return true;
          return !!document.querySelector(
            '.prt-gacha-infomation, .prt-event-gacha .btn-bulk-play-box, .prt-event-gacha .btn-bulk-play, .prt-event-reset .btn-reset, .btn-reset'
          );
        })
        .catch(() => false);
      if (ready) break;
      await this.sleep(100);
    }
  }

  private async readPageState(): Promise<UnfGachaPageState> {
    return this.page
      .evaluate(() => {
        const isVisible = (el: HTMLElement | null): boolean => {
          if (!el) return false;
          if (el.classList.contains('disable')) return false;
          if (el.getAttribute('disable') === 'true') return false;
          if (el.offsetParent === null) {
            const style = window.getComputedStyle ? window.getComputedStyle(el) : null;
            if (!style || style.position !== 'fixed' || style.display === 'none') return false;
          }
          const r = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
          return !r || (r.width > 0 && r.height > 0);
        };

        const bodyText = (document.body?.innerText || '').replace(/\s+/g, ' ');
        const infoEl = document.querySelector('.prt-gacha-infomation');
        const attrBox = infoEl?.getAttribute('data-box-num') || '';
        const boxMatch = attrBox.match(/(\d+)/) || bodyText.match(/Drawbox\s*#(\d+)/i);
        const boxNum = boxMatch ? boxMatch[1] : 'Unknown';

        const tokenEl = document.querySelector(
          '.txt-medal-possessed .txt-current-point, .txt-current-point, .txt-gacha-point'
        );
        let tokenCount: number | null = null;
        if (tokenEl) {
          const cleaned = (tokenEl.textContent || '').replace(/,/g, '').trim();
          if (/^\d+$/.test(cleaned)) {
            tokenCount = parseInt(cleaned, 10);
          }
        }
        if (tokenCount === null) {
          const tm =
            bodyText.match(/(\d[\d,]*)\s+Use\s+\d+\s+tokens/i) ||
            bodyText.match(/Token Draw\s+(\d[\d,]*)/i) ||
            bodyText.match(/(\d[\d,]*)\s+tokens/i);
          if (tm) {
            tokenCount = parseInt(tm[1].replace(/,/g, ''), 10);
          }
        }

        const playAllEl = document.querySelector('#js-btn-gacha-play-all');
        const bulkBoxCount = Number(playAllEl?.getAttribute('data-box-count') || '1') || 1;
        const consumeAttr = Number(playAllEl?.getAttribute('data-consume') || '0');
        const consumeTokens = consumeAttr > 0 ? consumeAttr : null;

        const bulkBoxBtn = document.querySelector('.prt-event-gacha .btn-bulk-play-box, .btn-bulk-play-box') as HTMLElement | null;
        const bulkPartialBtn = document.querySelector('.prt-event-gacha .btn-bulk-play, .btn-bulk-play') as HTMLElement | null;
        const useAllBtn = document.querySelector('.prt-event-gacha .btn-use-all, .btn-use-all') as HTMLElement | null;
        const standardBtn = document.querySelector('.prt-event-gacha .btn-gacha:not([disable="true"])') as HTMLElement | null;
        const resetBtn = document.querySelector('.prt-event-reset .btn-reset, .btn-reset') as HTMLElement | null;
        const resetConfirmOk = document.querySelector('.pop-reset-confirm .btn-usual-ok') as HTMLElement | null;
        const resetDoneOk = document.querySelector('.pop-reset .btn-usual-ok') as HTMLElement | null;
        const canvasEl = document.querySelector('canvas#cjs-gacha') as HTMLElement | null;

        const hash = window.location.hash || '';

        return {
          hash,
          boxNum,
          tokenCount,
          bulkBoxCount,
          consumeTokens,
          canDrawBulkBox: isVisible(bulkBoxBtn),
          canDrawBulkPartial: isVisible(bulkPartialBtn),
          canUseAll: isVisible(useAllBtn),
          canDrawStandard: isVisible(standardBtn),
          canReset: isVisible(resetBtn),
          hasResetConfirm: isVisible(resetConfirmOk),
          hasResetDone: isVisible(resetDoneOk),
          hasCanvas: !!canvasEl,
          isSettingPage: hash.includes('gacha/setting')
        };
      })
      .catch(() => ({
        hash: '',
        boxNum: 'Unknown',
        tokenCount: null,
        bulkBoxCount: 1,
        consumeTokens: null,
        canDrawBulkBox: false,
        canDrawBulkPartial: false,
        canUseAll: false,
        canDrawStandard: false,
        canReset: false,
        hasResetConfirm: false,
        hasResetDone: false,
        hasCanvas: false,
        isSettingPage: false
      }));
  }

  /**
   * Scrolls element into view, performs humanized cursor move if available,
   * and triggers EXACTLY ONE Zepto `tap` (falling back to `.click()` only if Zepto/jQuery is absent)
   * to prevent double-submitting Backbone REST requests.
   */
  private async tapSelectorSingle(selector: string): Promise<boolean> {
    const box = await this.page
      .evaluate((sel: string) => {
        const el = document.querySelector(sel) as HTMLElement | null;
        if (!el || el.classList.contains('disable')) return null;
        if (typeof el.scrollIntoView === 'function') {
          el.scrollIntoView({ behavior: 'instant' as ScrollBehavior, block: 'center' });
        }
        const r = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
        return r && r.width > 0 && r.height > 0
          ? { x: r.x, y: r.y, width: r.width, height: r.height }
          : { x: 180, y: 320, width: 120, height: 40 };
      }, selector)
      .catch(() => null);

    if (!box) return false;

    const pt = sampleTargetCoordinate(box);
    await moveMouseSmoothly(this.page, pt).catch(() => null);
    await logNormalDelay(45, 0.2);

    return this.page
      .evaluate((sel: string) => {
        const el = document.querySelector(sel) as HTMLElement | null;
        if (!el || el.classList.contains('disable')) return false;
        const z = (window as any).$ || (window as any).Zepto;
        if (z) {
          z(el).trigger('tap');
        } else if (typeof el.click === 'function') {
          el.click();
        }
        return true;
      }, selector)
      .catch(() => false);
  }

  private async isOnActionScreen(): Promise<boolean> {
    return this.page
      .evaluate(() => {
        const h = window.location.hash || '';
        return h.includes('gacha/action') || !!document.querySelector('canvas#cjs-gacha');
      })
      .catch(() => false);
  }

  private async waitForDrawTransition(timeoutMs = 8000): Promise<string> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline && !this.stopRequested) {
      const outcome = await this.page
        .evaluate(() => {
          const hash = window.location.hash || '';
          // Dismiss unexpected non-error info popups if any appeared before action
          const ok = document.querySelector(
            '.pop-usual:not(.pop-error):not(.pop-reset-confirm):not(.pop-reset) .btn-usual-ok'
          ) as HTMLElement | null;
          if (ok && ok.offsetParent !== null) {
            const z = (window as any).$ || (window as any).Zepto;
            if (z) z(ok).trigger('tap');
            else ok.click();
          }
          const hasCanvas = !!document.querySelector('canvas#cjs-gacha');
          const hasReset = !!document.querySelector('.prt-event-reset .btn-reset, .btn-reset');
          return { hash, hasCanvas, hasReset };
        })
        .catch(() => ({ hash: '', hasCanvas: false, hasReset: false }));

      if (
        outcome.hash.includes('gacha/action') ||
        outcome.hash.includes('gacha/result') ||
        outcome.hash.includes('gacha/setting') ||
        outcome.hasCanvas
      ) {
        return outcome.hash || (outcome.hasCanvas ? '#gacha/action' : '');
      }
      await this.sleep(80);
    }
    return this.page.evaluate(() => window.location.hash || '').catch(() => '');
  }

  /**
   * Handles the "tap tap the animation" phase on `#event/<id>/gacha/action/<gachaId>`:
   * waits for CreateJS canvas `#cjs-gacha`, taps the canvas repeatedly until GBF navigates
   * to `gacha/result`, then clears any character episode or beginner mission popups.
   */
  private async tapThroughAnimation(gachaUrl: string): Promise<void> {
    // Wait up to 4s for loading mask to clear and canvas#cjs-gacha (or auto-skipped result)
    const mountDeadline = Date.now() + 4000;
    while (Date.now() < mountDeadline && !this.stopRequested) {
      const info = await this.page
        .evaluate(() => {
          const hash = window.location.hash || '';
          const hasCanvas = !!document.querySelector('canvas#cjs-gacha');
          const hasLoading = !!document.querySelector('#loading.show, .mask.show');
          return { hash, hasCanvas, hasLoading };
        })
        .catch(() => ({ hash: '', hasCanvas: false, hasLoading: false }));

      if (info.hash.includes('gacha/result') || info.hash.includes('gacha/index')) {
        await this.dismissResultPopups();
        return;
      }
      if (info.hasCanvas && !info.hasLoading) break;
      await this.sleep(100);
    }

    await logNormalDelay(500, 0.2);

    const animDeadline = Date.now() + 14000;
    for (let tapCount = 0; tapCount < 20 && Date.now() < animDeadline && !this.stopRequested; tapCount++) {
      const status = await this.page
        .evaluate(() => {
          const hash = window.location.hash || '';
          const canvas = document.querySelector('canvas#cjs-gacha') as HTMLElement | null;
          const r = canvas && canvas.getBoundingClientRect ? canvas.getBoundingClientRect() : null;
          const rect =
            r && r.width > 0 && r.height > 0
              ? { x: r.x, y: r.y, width: r.width, height: r.height }
              : { x: 60, y: 180, width: 320, height: 420 };
          return {
            stillAnimating: hash.includes('gacha/action') || !!canvas,
            rect
          };
        })
        .catch(() => ({ stillAnimating: false, rect: { x: 60, y: 180, width: 320, height: 420 } }));

      if (!status.stillAnimating) break;

      const rx = 0.42 + Math.random() * 0.16;
      const ry = 0.42 + Math.random() * 0.16;
      const pt = {
        x: Math.round(status.rect.x + status.rect.width * rx),
        y: Math.round(status.rect.y + status.rect.height * ry)
      };

      if (typeof this.page.mouse?.click === 'function') {
        await this.page.mouse.click(pt.x, pt.y).catch(() => null);
      }
      if (typeof this.page.touchscreen?.tap === 'function') {
        await this.sleep(40);
        await this.page.touchscreen.tap(pt.x, pt.y).catch(() => null);
      }

      await logNormalDelay(450, 0.2);

      const postHash = await this.page.evaluate(() => window.location.hash || '').catch(() => '');
      if (!postHash.includes('gacha/action')) break;
    }

    await this.waitForLoadingClear(4000);
    await this.dismissResultPopups();

    // If still stuck on action screen after 20 taps, recover cleanly to gachaUrl
    const finalHash = await this.page.evaluate(() => window.location.hash || '').catch(() => '');
    if (finalHash.includes('gacha/action')) {
      console.log('[UnfGachaEngine] Animation still mounted after max taps; reloading gacha index...');
      await this.navigateAndReloadGachaIndex(gachaUrl, true);
    }
  }

  private async dismissResultPopups(): Promise<void> {
    for (let i = 0; i < 4 && !this.stopRequested; i++) {
      const dismissed = await this.tapSelectorSingle(RESULT_POPUP_OK_SELECTOR);
      if (!dismissed) break;
      await this.sleep(200);
    }
  }

  /**
   * Executes: Reset (.btn-reset) -> Confirm Reset (.pop-reset-confirm .btn-usual-ok) -> Reload (#gacha/index).
   */
  private async executeResetAndReload(gachaUrl: string): Promise<ResetResult> {
    await this.dismissResultPopups();

    // Wait briefly for reset button or modal on result/index view
    let pre = await this.readPageState();
    if (pre.isSettingPage) {
      return { resetCompleted: false, redirectedToSetting: true };
    }

    if (!pre.canReset && !pre.hasResetConfirm && !pre.hasResetDone) {
      const waitDeadline = Date.now() + 2000;
      while (Date.now() < waitDeadline && !this.stopRequested) {
        await this.sleep(100);
        pre = await this.readPageState();
        if (pre.canReset || pre.hasResetConfirm || pre.hasResetDone || pre.isSettingPage) break;
      }
    }

    if (pre.isSettingPage) {
      return { resetCompleted: false, redirectedToSetting: true };
    }

    // If on gacha/result without reset button visible, reload gacha/index once and re-check
    if (!pre.canReset && !pre.hasResetConfirm && !pre.hasResetDone && pre.hash.includes('gacha/result')) {
      await this.navigateAndReloadGachaIndex(gachaUrl, true);
      pre = await this.readPageState();
      if (pre.isSettingPage) {
        return { resetCompleted: false, redirectedToSetting: true };
      }
    }

    if (!pre.canReset && !pre.hasResetConfirm && !pre.hasResetDone) {
      return { resetCompleted: false, redirectedToSetting: false };
    }

    // Step 3: Tap Reset Drawbox button unless modal is already open
    if (!pre.hasResetConfirm && !pre.hasResetDone) {
      console.log('[UnfGachaEngine] 🔁 Step 3/5: Tapping "Reset Drawbox" (.btn-reset)...');
      await this.tapSelectorSingle(RESET_BTN_SELECTOR);

      const confirmDeadline = Date.now() + 5000;
      let retriedResetTap = false;
      let confirmVisible = false;

      while (Date.now() < confirmDeadline && !this.stopRequested) {
        const s = await this.readPageState();
        if (s.hasResetConfirm || s.hasResetDone) {
          confirmVisible = s.hasResetConfirm;
          pre = s;
          break;
        }
        if (s.isSettingPage) {
          return { resetCompleted: false, redirectedToSetting: true };
        }
        if (!retriedResetTap && confirmDeadline - Date.now() <= 2500) {
          retriedResetTap = true;
          await this.tapSelectorSingle(RESET_BTN_SELECTOR);
        }
        await this.sleep(120);
      }

      if (!confirmVisible && !pre.hasResetDone) {
        console.warn('[UnfGachaEngine] ⚠️ Reset confirmation modal did not open.');
        return { resetCompleted: false, redirectedToSetting: false };
      }
    }

    // Step 4: Confirm Reset modal (.pop-reset-confirm .btn-usual-ok) and wait for server .pop-reset
    if (!pre.hasResetDone) {
      console.log('[UnfGachaEngine] ✔️ Step 4/5: Confirming Reset Drawbox modal...');
      await this.tapSelectorSingle(RESET_CONFIRM_OK_SELECTOR);

      const doneDeadline = Date.now() + 6000;
      let resetDone = false;

      while (Date.now() < doneDeadline && !this.stopRequested) {
        const s = await this.readPageState();
        if (s.isSettingPage) {
          return { resetCompleted: true, redirectedToSetting: true };
        }
        if (s.hasResetDone) {
          resetDone = true;
          break;
        }
        await this.sleep(120);
      }

      // Retry confirm once if confirm modal is still open
      if (!resetDone) {
        const retryState = await this.readPageState();
        if (retryState.hasResetConfirm) {
          console.log('[UnfGachaEngine] Retrying Reset Drawbox confirmation tap...');
          await this.tapSelectorSingle(RESET_CONFIRM_OK_SELECTOR);
          const retryDeadline = Date.now() + 3000;
          while (Date.now() < retryDeadline && !this.stopRequested) {
            const s = await this.readPageState();
            if (s.isSettingPage) {
              return { resetCompleted: true, redirectedToSetting: true };
            }
            if (s.hasResetDone) {
              resetDone = true;
              break;
            }
            await this.sleep(120);
          }
        }
      }
    }

    // Step 5: Reload directly to #event/<id>/gacha/index to mount fresh next drawbox
    console.log('[UnfGachaEngine] 🔄 Step 5/5: Reloading to mount next drawbox...');
    await this.navigateAndReloadGachaIndex(gachaUrl, true);
    const postReload = await this.readPageState();

    return {
      resetCompleted: true,
      redirectedToSetting: postReload.isSettingPage
    };
  }
}
