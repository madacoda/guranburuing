// tests/test-unf-gacha-unit.ts
import { UnfGachaEngine, DEFAULT_GW_EVENT_ID } from '../src/engines/unf-gacha.engine.js';
import { SentinelWatchdog } from '../src/sentinel-watchdog.js';
import { setSpeedProfile } from '../src/human-motor.js';

setSpeedProfile('turbo');

console.log('========================================================================');
console.log('         UNF (GW) Token Drawbox Engine Unit Test Suite                  ');
console.log('========================================================================');

let passed = 0;
let failed = 0;

function assert(description: string, condition: boolean, detail?: string) {
  if (condition) {
    console.log(`  ✅ PASS: ${description}`);
    passed++;
  } else {
    console.error(`  ❌ FAIL: ${description}${detail ? ` (${detail})` : ''}`);
    failed++;
  }
}

type Phase = 'index' | 'action' | 'result' | 'setting';

interface MockDomConfig {
  eventId?: string;
  boxNumber: number;
  tokens: number;
  boxCost?: number;
  partialBox?: boolean;
  readyToResetOnStart?: boolean;
  redirectToSettingOnBox?: number;
  tapsToFinishAnimation?: number;
  hasEpisodePopupOnResult?: boolean;
  startAtHash?: string;
}

class MockUnfPage {
  public eventId: string;
  public boxNumber: number;
  public tokens: number;
  public boxCost: number;
  public partialBox: boolean;
  public canReset: boolean;
  public resetConfirmOpen = false;
  public resetDoneOpen = false;
  public episodePopupOpen = false;
  public phase: Phase = 'index';
  public hash: string;
  public animTapCount = 0;
  public tapsToFinishAnimation: number;
  public redirectToSettingOnBox: number | null;
  public hasEpisodePopupOnResult: boolean;
  public actionLog: string[] = [];
  public cursorMoves = 0;

  public mouse = {
    move: async (_x: number, _y: number) => {
      this.cursorMoves++;
    },
    click: async (x: number, y: number) => {
      this.handleCanvasTap(`mouse.click(${x},${y})`);
    }
  };

  public touchscreen = {
    tap: async (x: number, y: number) => {
      this.handleCanvasTap(`touchscreen.tap(${x},${y})`);
    }
  };

  constructor(cfg: MockDomConfig) {
    this.eventId = cfg.eventId || DEFAULT_GW_EVENT_ID;
    this.boxNumber = cfg.boxNumber;
    this.tokens = cfg.tokens;
    this.boxCost = cfg.boxCost ?? 2000;
    this.partialBox = Boolean(cfg.partialBox);
    this.canReset = Boolean(cfg.readyToResetOnStart);
    this.tapsToFinishAnimation = cfg.tapsToFinishAnimation ?? 2;
    this.redirectToSettingOnBox = cfg.redirectToSettingOnBox ?? null;
    this.hasEpisodePopupOnResult = Boolean(cfg.hasEpisodePopupOnResult);
    this.hash = cfg.startAtHash ?? `#event/${this.eventId}/gacha/index`;
    if (this.hash.includes('gacha/setting')) this.phase = 'setting';
  }

  private handleCanvasTap(source: string) {
    if (this.phase === 'action') {
      this.animTapCount++;
      this.actionLog.push(`anim:${source}`);
      if (this.animTapCount >= this.tapsToFinishAnimation) {
        this.phase = 'result';
        this.hash = `#event/${this.eventId}/gacha/result/80045`;
        this.episodePopupOpen = this.hasEpisodePopupOnResult;
      }
    }
  }

  public url(): string {
    return `https://game.granbluefantasy.jp/${this.hash}`;
  }

  public async goto(targetUrl: string): Promise<void> {
    const idx = targetUrl.indexOf('#');
    this.setHash(idx !== -1 ? targetUrl.substring(idx) : `#event/${this.eventId}/gacha/index`);
    this.actionLog.push(`goto:${this.hash}`);
  }

  public async reload(): Promise<void> {
    this.actionLog.push(`reload:${this.hash}`);
    this.resetConfirmOpen = false;
    this.resetDoneOpen = false;
    this.episodePopupOpen = false;

    if (this.redirectToSettingOnBox !== null && this.boxNumber >= this.redirectToSettingOnBox) {
      this.phase = 'setting';
      this.hash = `#event/${this.eventId}/gacha/setting`;
      return;
    }

    if (this.hash.includes('gacha/index')) {
      this.phase = 'index';
    } else if (this.hash.includes('gacha/setting')) {
      this.phase = 'setting';
    }
  }

  private setHash(newHash: string) {
    this.hash = newHash;
    if (newHash.includes('gacha/setting')) this.phase = 'setting';
    else if (newHash.includes('gacha/action')) this.phase = 'action';
    else if (newHash.includes('gacha/result')) this.phase = 'result';
    else if (newHash.includes('gacha/index')) this.phase = 'index';
  }

  private buildFakeElement(
    kind: string,
    opts: {
      classes?: string[];
      attrs?: Record<string, string>;
      text?: string;
      rect?: { x: number; y: number; width: number; height: number };
      onTap?: () => void;
    }
  ) {
    const classes = opts.classes || [];
    const attrs = opts.attrs || {};
    return {
      _kind: kind,
      _onTap: opts.onTap || (() => {}),
      textContent: opts.text ?? '',
      offsetParent: {},
      classList: {
        contains: (c: string) => classes.includes(c)
      },
      getAttribute: (name: string) => (name in attrs ? attrs[name] : null),
      getBoundingClientRect: () => opts.rect || { x: 100, y: 200, width: 140, height: 44 },
      scrollIntoView: () => {},
      click: () => {
        if (opts.onTap) opts.onTap();
      }
    };
  }

  private querySingle(part: string): any {
    const p = part.trim();
    if (!p) return null;

    if (p === '#loading.show' || p === '.mask.show' || p === '#loading') {
      return null;
    }

    if (this.phase === 'setting') {
      return null;
    }

    if (p === '.prt-gacha-infomation') {
      return this.buildFakeElement('info', {
        attrs: { 'data-box-num': `Drawbox #${this.boxNumber}` }
      });
    }

    if (
      p === '.txt-medal-possessed .txt-current-point' ||
      p === '.txt-current-point' ||
      p === '.txt-gacha-point'
    ) {
      return this.buildFakeElement('tokens', { text: String(this.tokens) });
    }

    if (p === '#js-btn-gacha-play-all') {
      return this.buildFakeElement('play-all-meta', {
        attrs: {
          'data-box-count': '1',
          'data-consume': String(this.boxCost)
        }
      });
    }

    if (p.includes('canvas#cjs-gacha')) {
      if (this.phase !== 'action') return null;
      return this.buildFakeElement('canvas', {
        rect: { x: 20, y: 100, width: 320, height: 460 }
      });
    }

    if (p.includes('.pop-episode') || p.includes('.pop-mission-update')) {
      if (!this.episodePopupOpen) return null;
      return this.buildFakeElement('episode-ok', {
        onTap: () => {
          this.actionLog.push('tap:episode-ok');
          this.episodePopupOpen = false;
        }
      });
    }

    if (p.includes('.pop-reset-confirm')) {
      if (!this.resetConfirmOpen) return null;
      return this.buildFakeElement('reset-confirm-ok', {
        onTap: () => {
          this.actionLog.push('tap:reset-confirm-ok');
          this.resetConfirmOpen = false;
          this.resetDoneOpen = true;
          this.canReset = false;
          this.partialBox = false;
          this.boxNumber += 1;
        }
      });
    }

    if (p.includes('.pop-reset') && !p.includes('not(.pop-reset)')) {
      if (!this.resetDoneOpen) return null;
      return this.buildFakeElement('reset-done-ok', {
        onTap: () => {
          this.actionLog.push('tap:reset-done-ok');
          this.resetDoneOpen = false;
        }
      });
    }

    if (p.includes('.btn-reset')) {
      if (!this.canReset || (this.phase !== 'index' && this.phase !== 'result')) return null;
      return this.buildFakeElement('btn-reset', {
        onTap: () => {
          this.actionLog.push('tap:btn-reset');
          this.resetConfirmOpen = true;
        }
      });
    }

    if (p.includes('.btn-bulk-play-box')) {
      if (this.phase !== 'index' || this.canReset || this.partialBox || this.tokens < this.boxCost) return null;
      return this.buildFakeElement('btn-bulk-play-box', {
        onTap: () => {
          this.actionLog.push('tap:btn-bulk-play-box');
          this.tokens -= this.boxCost;
          this.canReset = true;
          this.animTapCount = 0;
          this.setHash(`#event/${this.eventId}/gacha/action/80045`);
        }
      });
    }

    if (p.includes('.btn-bulk-play') && !p.includes('btn-bulk-play-box')) {
      if (this.phase !== 'index' || this.canReset || !this.partialBox || this.tokens < 2) return null;
      return this.buildFakeElement('btn-bulk-play', {
        onTap: () => {
          this.actionLog.push('tap:btn-bulk-play');
          const spent = Math.min(this.tokens, 400);
          this.tokens -= spent;
          this.partialBox = false;
          this.canReset = true;
          this.animTapCount = 0;
          this.setHash(`#event/${this.eventId}/gacha/action/80045`);
        }
      });
    }

    if (p.includes('.btn-use-all')) {
      if (this.phase !== 'index' || this.canReset || this.tokens < 202 || this.tokens >= this.boxCost) return null;
      return this.buildFakeElement('btn-use-all', {
        onTap: () => {
          this.actionLog.push('tap:btn-use-all');
          this.tokens = 0;
          this.setHash(`#event/${this.eventId}/gacha/result/80045`);
        }
      });
    }

    if (p.includes('.btn-gacha')) {
      if (this.phase !== 'index' || this.canReset || this.tokens < 2) return null;
      return this.buildFakeElement('btn-gacha', {
        onTap: () => {
          this.actionLog.push('tap:btn-gacha');
          this.tokens -= 2;
          this.setHash(`#event/${this.eventId}/gacha/result/80045`);
        }
      });
    }

    return null;
  }

  public async evaluate<T>(fn: (...a: any[]) => T, ...args: any[]): Promise<T> {
    const prevWin = (globalThis as any).window;
    const prevDoc = (globalThis as any).document;
    const pageRef = this;

    const fakeWin: any = {
      location: {
        get hash() {
          return pageRef.hash;
        },
        set hash(val: string) {
          pageRef.setHash(val);
        }
      },
      getComputedStyle: () => ({
        display: 'block',
        visibility: 'visible',
        position: 'static'
      }),
      $: (el: any) => ({
        trigger: (evt: string) => {
          if (evt === 'tap' && el && typeof el._onTap === 'function') {
            el._onTap();
          }
        }
      })
    };

    const fakeDoc: any = {
      body: {
        get innerText() {
          return `Drawbox #${pageRef.boxNumber} ${pageRef.tokens} tokens`;
        }
      },
      querySelector: (selector: string) => {
        const parts = selector.split(',');
        for (const part of parts) {
          const hit = pageRef.querySingle(part);
          if (hit) return hit;
        }
        return null;
      }
    };

    (globalThis as any).window = fakeWin;
    (globalThis as any).document = fakeDoc;
    try {
      return await fn(...args);
    } finally {
      if (prevWin === undefined) delete (globalThis as any).window;
      else (globalThis as any).window = prevWin;
      if (prevDoc === undefined) delete (globalThis as any).document;
      else (globalThis as any).document = prevDoc;
    }
  }
}

class MockSentinel {
  public checks = 0;
  public async assertSafe(): Promise<void> {
    this.checks++;
  }
  public updatePage(): void {}
}

async function runTests() {
  // Scenario 1: Full 2-box loop (draw 1 box -> tap tap animation -> reset -> confirm reset -> reload -> rerun)
  {
    console.log('\n[Scenario 1] Full 2-box loop (draw -> tap animation -> reset -> confirm -> reload -> rerun)');
    const page = new MockUnfPage({
      boxNumber: 43,
      tokens: 10000,
      boxCost: 2000,
      tapsToFinishAnimation: 2,
      hasEpisodePopupOnResult: true
    });
    const sentinel = new MockSentinel() as unknown as SentinelWatchdog;
    const engine = new UnfGachaEngine(page as any, sentinel);

    const summary = await engine.clearTokens({ eventId: 'teamraid085', maxBoxes: 2 });

    assert('Status is COMPLETED after 2 boxes', summary.status === 'COMPLETED', summary.status);
    assert('Boxes cleared === 2', summary.boxesCleared === 2, String(summary.boxesCleared));
    assert('Initial tokens === 10000', summary.initialTokens === 10000);
    assert('Final tokens === 6000', summary.finalTokens === 6000, String(summary.finalTokens));
    assert('Tokens spent === 4000', summary.tokensSpent === 4000, String(summary.tokensSpent));
    assert('Current box advanced to #45', page.boxNumber === 45, String(page.boxNumber));

    const drawCount = page.actionLog.filter(a => a === 'tap:btn-bulk-play-box').length;
    const resetCount = page.actionLog.filter(a => a === 'tap:btn-reset').length;
    const confirmCount = page.actionLog.filter(a => a === 'tap:reset-confirm-ok').length;
    const reloadCount = page.actionLog.filter(a => a === 'reload:#event/teamraid085/gacha/index').length;
    const episodeCount = page.actionLog.filter(a => a === 'tap:episode-ok').length;
    const animClicks = page.actionLog.filter(a => a.startsWith('anim:')).length;

    assert('Tapped Draw 1 Box exactly twice (no double submit)', drawCount === 2, `drawCount=${drawCount}`);
    assert('Tapped canvas animation >= 4 times across 2 boxes', animClicks >= 4, `animClicks=${animClicks}`);
    assert('Dismissed episode popup on result screen', episodeCount === 2, `episodeCount=${episodeCount}`);
    assert('Tapped Reset exactly twice', resetCount === 2, `resetCount=${resetCount}`);
    assert('Confirmed Reset modal exactly twice', confirmCount === 2, `confirmCount=${confirmCount}`);
    assert('Reloaded #event/teamraid085/gacha/index after each reset', reloadCount === 2, `reloadCount=${reloadCount}`);

    // Verify exact order of first cycle
    const firstDrawIdx = page.actionLog.indexOf('tap:btn-bulk-play-box');
    const firstAnimIdx = page.actionLog.findIndex(a => a.startsWith('anim:'));
    const firstResetIdx = page.actionLog.indexOf('tap:btn-reset');
    const firstConfirmIdx = page.actionLog.indexOf('tap:reset-confirm-ok');
    const firstReloadIdx = page.actionLog.indexOf('reload:#event/teamraid085/gacha/index');
    assert(
      'Exact order: draw -> anim -> reset -> confirm -> reload',
      firstDrawIdx >= 0 &&
        firstDrawIdx < firstAnimIdx &&
        firstAnimIdx < firstResetIdx &&
        firstResetIdx < firstConfirmIdx &&
        firstConfirmIdx < firstReloadIdx
    );
  }

  // Scenario 2: Already-resettable box recovery + partial box finish
  {
    console.log('\n[Scenario 2] Already-resettable box recovery + partial box finish (.btn-bulk-play)');
    const page = new MockUnfPage({
      boxNumber: 46,
      tokens: 2500,
      readyToResetOnStart: true
    });
    const sentinel = new MockSentinel() as unknown as SentinelWatchdog;
    const engine = new UnfGachaEngine(page as any, sentinel);

    const summary = await engine.clearTokens({ maxBoxes: 1 });
    assert('Resets already-ready box #46 cleanly', summary.boxesCleared === 1 && page.boxNumber === 47);

    const pagePartial = new MockUnfPage({
      boxNumber: 47,
      tokens: 1200,
      partialBox: true
    });
    const enginePartial = new UnfGachaEngine(pagePartial as any, sentinel);
    const partialSummary = await enginePartial.clearTokens({ maxBoxes: 1 });
    assert(
      'Finishes partially drawn box via .btn-bulk-play and resets',
      partialSummary.boxesCleared === 1 &&
        pagePartial.actionLog.includes('tap:btn-bulk-play') &&
        pagePartial.actionLog.includes('tap:reset-confirm-ok')
    );
  }

  // Scenario 3: Box #60 -> #61 gacha/setting redirect detection
  {
    console.log('\n[Scenario 3] Box #60 -> #61 Revenant Weapon setting redirect');
    const page = new MockUnfPage({
      boxNumber: 60,
      tokens: 8000,
      redirectToSettingOnBox: 61
    });
    const sentinel = new MockSentinel() as unknown as SentinelWatchdog;
    const engine = new UnfGachaEngine(page as any, sentinel);

    const summary = await engine.clearTokens({ maxBoxes: 5 });
    assert('Returns NEEDS_WEAPON_SETTING cleanly on Box #61 redirect', summary.status === 'NEEDS_WEAPON_SETTING', summary.status);
    assert('Credits Box #60 before stopping for weapon selection', summary.boxesCleared === 1, String(summary.boxesCleared));
  }

  // Scenario 4: Token depletion stop
  {
    console.log('\n[Scenario 4] Token depletion stop');
    const page = new MockUnfPage({
      boxNumber: 48,
      tokens: 1500,
      boxCost: 2000
    });
    const sentinel = new MockSentinel() as unknown as SentinelWatchdog;
    const engine = new UnfGachaEngine(page as any, sentinel);

    const summary = await engine.clearTokens({ maxBoxes: 10 });
    assert('Stops cleanly with DEPLETED when tokens < boxCost', summary.status === 'DEPLETED', summary.status);
    assert('0 boxes cleared when insufficient for 1 box', summary.boxesCleared === 0);
  }

  // Scenario 5: Graceful requestStop() interruption
  {
    console.log('\n[Scenario 5] Graceful requestStop() interruption');
    const page = new MockUnfPage({
      boxNumber: 49,
      tokens: 20000
    });
    const sentinel = new MockSentinel() as unknown as SentinelWatchdog;
    const engine = new UnfGachaEngine(page as any, sentinel);

    const summary = await engine.clearTokens({
      maxBoxes: 10,
      onProgress: (p) => {
        if (p.boxesCleared >= 1) {
          engine.requestStop();
        }
      }
    });
    assert('Returns STOPPED after requestStop()', summary.status === 'STOPPED', summary.status);
    assert('Stops promptly after 1 box', summary.boxesCleared === 1, String(summary.boxesCleared));
  }

  console.log('\n========================================================================');
  console.log(`UNF Gacha Unit Tests: ${passed} passed, ${failed} failed`);
  console.log('========================================================================\n');
  if (failed > 0) process.exit(1);
}

runTests().catch(err => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
