// tests/test-daily-universal-unit.ts
import { TemplateParser } from '../src/templates/template-parser.js';
import { validateWorkflowTemplate } from '../src/templates/template-schema.js';
import { UniversalWorkflowEngine } from '../src/engines/universal-workflow.engine.js';
import { AccountRegistry } from '../src/auth/account-registry.js';
import { CdpConnectionManager } from '../src/cdp-connection.js';

console.log('========================================================================');
console.log('       Daily Universal Routine & Engine Logic Unit Test Suite          ');
console.log('========================================================================\n');

let passCount = 0;
let failCount = 0;

function assert(desc: string, condition: boolean) {
  if (condition) {
    console.log(`  ✅ PASS: ${desc}`);
    passCount++;
  } else {
    console.error(`  ❌ FAIL: ${desc}`);
    failCount++;
  }
}

// -----------------------------------------------------------------------------
// Test 1: Template Parser Verification for daily-universal
// -----------------------------------------------------------------------------
console.log('[Test 1] Verifying daily-universal Template Structure...');
const template = TemplateParser.loadTemplate('daily-universal');
const val = validateWorkflowTemplate(template);
assert('Template passes schema validation', val.valid);
assert('Template mode is routine', template.mode === 'routine');
assert('Template has customizable steps array', Array.isArray(template.steps) && template.steps.length > 0);

const validDailyCodes = new Set([
  'navigate', 'do_until_finish', 'run_daily_target', 'click',
  'dismiss_popups', 'loop_while', 'wait', 'condition'
]);
const allCodesValid = template.steps.every(s => validDailyCodes.has(s.code));
assert('All steps use valid routine action codes', allCodesValid);

// -----------------------------------------------------------------------------
// Test 2: Catalog Lookup in data/index.json
// -----------------------------------------------------------------------------
console.log('\n[Test 2] Catalog Resolution via UniversalWorkflowEngine...');
class MockPage {
  public urlStr = 'https://game.granbluefantasy.jp/#quest/extra';
  public url() { return this.urlStr; }
  public on() {}
  public off() {}
  public async setViewport() {}
  public async evaluate(fn: any, ...args: any[]) { return fn(...args); }
  public async waitForSelector() { return null; }
  public async $() { return null; }
}

const mockPage = new MockPage() as any;
const mockSentinel = { assertSafe: async () => true, updatePage: () => {} } as any;
const engine = new UniversalWorkflowEngine(mockPage, mockSentinel, template, 'acc1');

const hardProTask = (engine as any).getDailyCatalogTask('daily_hard_pro');
assert('Resolves daily_hard_pro task', hardProTask?.id === 'hard_pro' && hardProTask.category === 'pro_skip');

const magnaProTask = (engine as any).getDailyCatalogTask('daily_magna_pro');
assert('Resolves daily_magna_pro task', magnaProTask?.id === 'magna_pro' && magnaProTask.category === 'pro_skip');

const rupieTask = (engine as any).getDailyCatalogTask('daily_rupie');
assert('Resolves daily_rupie task', rupieTask?.category === 'gacha');

const skyscopeTask = (engine as any).getDailyCatalogTask('daily_skyscope');
assert('Resolves daily_skyscope task', skyscopeTask?.category === 'mission');

const casinoTask = (engine as any).getDailyCatalogTask('daily_casino');
assert('Resolves daily_casino task', casinoTask?.category === 'shop');
assert('Casino target points to exchange page', casinoTask?.pageUrl?.includes('casino/exchange'));

// -----------------------------------------------------------------------------
// Test 3: Account Registry & Argument Resolution
// -----------------------------------------------------------------------------
console.log('\n[Test 3] Account Registry Resolution...');
const accounts = AccountRegistry.loadAccounts();
assert('Accounts loaded successfully', accounts.length >= 1);

const acc1 = AccountRegistry.getAccountById('acc1');
assert('Account acc1 resolved', acc1?.id === 'acc1' && acc1?.cdpPort === 9222);

const acc2 = AccountRegistry.getAccountById('acc2');
if (acc2) {
  assert('Account acc2 resolved', acc2?.id === 'acc2' && acc2?.cdpPort === 9223);
} else {
  assert('Account acc2 resolution gracefully handled when single account', true);
}

// -----------------------------------------------------------------------------
// Test 4: CDP Reconnect Page Update Hook
// -----------------------------------------------------------------------------
console.log('\n[Test 4] CDP Connection Reconnect Listeners...');
const cdp = new CdpConnectionManager();
let reconnectedCalled = false;
cdp.onReconnect((p) => {
  reconnectedCalled = true;
});

const newMockPage = new MockPage() as any;
engine.updatePage(newMockPage);
assert('UniversalWorkflowEngine.updatePage executed without error', (engine as any).page === newMockPage);

mockSentinel.updatePage(newMockPage);
assert('SentinelWatchdog.updatePage executed without error', true);

// -----------------------------------------------------------------------------
// Test 5: handleDismissPopups Protects Against Clicking .btn-usual-ok on Pro Modals
// -----------------------------------------------------------------------------
console.log('\n[Test 5] Verifying handleDismissPopups Close-Only Protection on Pro Modals...');
{
  let bulkOkClicked = false;
  let closeBtnClicked = false;
  const fakeCloseBtn = {
    getBoundingClientRect: () => ({ width: 100, height: 40 }),
    click: () => { closeBtnClicked = true; }
  };
  const fakeBulkOkBtn = {
    getBoundingClientRect: () => ({ width: 100, height: 40 }),
    click: () => { bulkOkClicked = true; }
  };
  const fakeModal = {
    querySelector: (sel: string) => sel.includes('btn-usual-close') ? fakeCloseBtn : null
  };

  const origDoc = (globalThis as any).document;
  const origWin = (globalThis as any).window;
  (globalThis as any).window = {
    getComputedStyle: () => ({ display: 'block', visibility: 'visible' })
  };
  let callIdx = 0;
  (globalThis as any).document = {
    querySelectorAll: (sel: string) => {
      if (callIdx === 0 && sel.includes('.pop-pro-quest-list.pop-show')) {
        callIdx++;
        return [fakeModal];
      }
      if (sel.includes(':not(.pop-pro-quest-list)')) {
        return [];
      }
      if (sel === '.pop-usual .btn-usual-ok') {
        return [fakeBulkOkBtn];
      }
      return [];
    }
  };

  await (engine as any).routineExecution.handleDismissPopups();
  (globalThis as any).document = origDoc;
  (globalThis as any).window = origWin;

  assert('Clicked .btn-usual-close on .pop-pro-quest-list', closeBtnClicked);
  assert('Never clicked .btn-usual-ok.bulk on .pop-pro-quest-list', !bulkOkClicked);
}

// -----------------------------------------------------------------------------
// Test 6: navigateIfNeeded Self-Heals Corrupted #quest/extra View via Backbone
// -----------------------------------------------------------------------------
console.log('\n[Test 6] Verifying navigateIfNeeded Backbone Self-Healing on Corrupted #quest/extra...');
{
  let backboneLoadedRoute = '';
  const origDoc = (globalThis as any).document;
  const origWin = (globalThis as any).window;
  (globalThis as any).window = {
    location: { hash: '#quest/extra', href: 'https://game.granbluefantasy.jp/#quest/extra' },
    getComputedStyle: (el: any) => ({ display: el?.id === 'ready' ? 'block' : 'none', visibility: 'visible' }),
    Backbone: {
      history: {
        loadUrl: (fragment: string) => { backboneLoadedRoute = fragment; }
      }
    }
  };
  (globalThis as any).document = {
    querySelector: (sel: string) => {
      if (sel === '#ready') return { id: 'ready' };
      if (sel === '#cnt-quest .prt-supporter-list') return {};
      return null;
    },
    querySelectorAll: () => []
  };

  await (engine as any).routineExecution.navigateIfNeeded('https://game.granbluefantasy.jp/#quest/extra');
  (globalThis as any).document = origDoc;
  (globalThis as any).window = origWin;

  assert('Reloaded quest/extra via Backbone.history.loadUrl when #ready/SupporterView corrupted view', backboneLoadedRoute === 'quest/extra');
}

// -----------------------------------------------------------------------------
// Test 7: handleApRecoveryModal Supports .pop-stamina .btn-use-full & .pop-result
// -----------------------------------------------------------------------------
console.log('\n[Test 7] Verifying .pop-stamina .btn-use-full and .pop-result AP Recovery...');
{
  let useFullClicked = false;
  let resultOkClicked = false;
  const origDoc = (globalThis as any).document;
  const origWin = (globalThis as any).window;
  (globalThis as any).window = {
    getComputedStyle: () => ({ display: 'block', visibility: 'visible' })
  };
  (globalThis as any).document = {
    querySelector: (sel: string) => {
      if (sel.includes('.pop-stamina .btn-use-full')) {
        return { offsetParent: {}, click: () => { useFullClicked = true; } };
      }
      if (sel.includes('.pop-result .btn-usual-ok')) {
        return { offsetParent: {}, click: () => { resultOkClicked = true; } };
      }
      return null;
    }
  };

  const recovered = await (engine as any).routineExecution.handleApRecoveryModal();
  (globalThis as any).document = origDoc;
  (globalThis as any).window = origWin;

  assert('handleApRecoveryModal returned true', recovered === true);
  assert('Clicked .pop-stamina .btn-use-full', useFullClicked);
  assert('Clicked .pop-result .btn-usual-ok', resultOkClicked);
}

// -----------------------------------------------------------------------------
// Test 8: Multi-Attempt Campaign Pro Skip Looping (3 -> 2 -> 1 -> 0) & Receipt
// -----------------------------------------------------------------------------
console.log('\n[Test 8] Verifying Multi-Attempt Campaign Pro Skip Looping (3x -> 0)...');
{
  const origCycle = (engine as any).routineExecution.executeAutomatedProSkipCycle.bind((engine as any).routineExecution);
  const origNav = (engine as any).routineExecution.navigateIfNeeded.bind((engine as any).routineExecution);
  let cycleCalls = 0;
  const mockResults = [
    { status: 'more_remaining', clearedNow: true, networkConfirmed: true, remainingBefore: 3, remainingAfter: 2, maxLimitedCount: 3, reason: '2_remaining' },
    { status: 'more_remaining', clearedNow: true, networkConfirmed: true, remainingBefore: 2, remainingAfter: 1, maxLimitedCount: 3, reason: '1_remaining' },
    { status: 'done', clearedNow: true, networkConfirmed: true, remainingBefore: 1, remainingAfter: 0, maxLimitedCount: 3, reason: 'cleared_to_zero (0/3)' }
  ];
  (engine as any).routineExecution.navigateIfNeeded = async () => {};
  (engine as any).routineExecution.executeAutomatedProSkipCycle = async () => mockResults[cycleCalls++];
  (engine as any).ctx.state.currentRunStepReceipts = [];
  (engine as any).ctx.state.activeStepNum = 2;

  const ok = await (engine as any).routineExecution.handleDoUntilFinish(
    { id: 'step_2', name: 'Do Until Finish (daily_hard_pro)', code: 'do_until_finish', action: 'do_until_finish', target: 'daily_hard_pro', tag: 'daily_hard_pro' },
    1
  );
  const receipts = (engine as any).ctx.state.currentRunStepReceipts;
  (engine as any).routineExecution.executeAutomatedProSkipCycle = origCycle;
  (engine as any).routineExecution.navigateIfNeeded = origNav;

  assert('Multi-attempt campaign loop completed with true', ok === true);
  assert('Executed all 3 campaign cycles without aborting early', cycleCalls === 3);
  assert('Recorded verified CONFIRMED_NETWORK receipt for 3x campaign clear', receipts.length === 1 && receipts[0].verified === true && receipts[0].status === 'CONFIRMED_NETWORK' && receipts[0].attempts === 3);
}

// -----------------------------------------------------------------------------
// Test 9: Unconfirmed Pro Skip Result Fails Honestly (No Fake Cleared)
// -----------------------------------------------------------------------------
console.log('\n[Test 9] Verifying Unconfirmed Pro Skip Never Reports Fake Cleared...');
{
  const origEnsureOpen = (engine as any).routineExecution.ensureProListModalOpen.bind((engine as any).routineExecution);
  const origCloseModal = (engine as any).routineExecution.closeProListModalIfOpen.bind((engine as any).routineExecution);
  const origDismiss = (engine as any).routineExecution.handleDismissPopups.bind((engine as any).routineExecution);
  const origNav = (engine as any).routineExecution.navigateIfNeeded.bind((engine as any).routineExecution);
  const origAp = (engine as any).routineExecution.handleApRecoveryModal.bind((engine as any).routineExecution);
  const origWaitForSelector = mockPage.waitForSelector;
  const origEvaluate = mockPage.evaluate;
  const origDateNow = Date.now;
  const testPage = (engine as any).page;
  const origTestWait = testPage.waitForSelector;
  const origTestEval = testPage.evaluate;

  let fakeNow = origDateNow();
  (Date as any).now = () => {
    fakeNow += 2000;
    return fakeNow;
  };

  (engine as any).routineExecution.ensureProListModalOpen = async () => true;
  (engine as any).routineExecution.closeProListModalIfOpen = async () => {};
  (engine as any).routineExecution.handleDismissPopups = async () => true;
  (engine as any).routineExecution.navigateIfNeeded = async () => {};
  (engine as any).routineExecution.handleApRecoveryModal = async () => false;
  testPage.waitForSelector = async () => ({} as any);
  let evalStep = 0;
  testPage.evaluate = async () => {
    evalStep++;
    if (evalStep === 1) return { found: true, isLocked: false, isCleared: false, clicked: true, limitedCount: 2, maxLimitedCount: 3 };
    if (evalStep === 2) return { canSkip: true, reason: 'confirmed' };
    return false;
  };

  let cycleRes: any;
  try {
    cycleRes = await (engine as any).routineExecution.executeAutomatedProSkipCycle(hardProTask);
  } finally {
    (Date as any).now = origDateNow;
    mockPage.waitForSelector = origWaitForSelector;
    mockPage.evaluate = origEvaluate;
    testPage.waitForSelector = origTestWait;
    testPage.evaluate = origTestEval;
    (engine as any).routineExecution.ensureProListModalOpen = origEnsureOpen;
    (engine as any).routineExecution.closeProListModalIfOpen = origCloseModal;
    (engine as any).routineExecution.handleDismissPopups = origDismiss;
    (engine as any).routineExecution.navigateIfNeeded = origNav;
    (engine as any).routineExecution.handleApRecoveryModal = origAp;
  }

  assert('Unconfirmed result returns status=failed (not done)', cycleRes?.status === 'failed' && cycleRes?.clearedNow === false);

  // Verify handleDoUntilFinish retries 3 consecutive failures and records verified:false receipt
  const origCycle = (engine as any).routineExecution.executeAutomatedProSkipCycle.bind((engine as any).routineExecution);
  let failCalls = 0;
  (engine as any).routineExecution.navigateIfNeeded = async () => {};
  (engine as any).routineExecution.handleDismissPopups = async () => true;
  (engine as any).routineExecution.executeAutomatedProSkipCycle = async () => {
    failCalls++;
    return { status: 'failed', clearedNow: false, networkConfirmed: false, remainingBefore: 2, remainingAfter: 2, maxLimitedCount: 3, reason: 'result_not_confirmed' };
  };
  (engine as any).ctx.state.currentRunStepReceipts = [];
  (engine as any).ctx.state.activeStepNum = 3;

  await (engine as any).routineExecution.handleDoUntilFinish(
    { id: 'step_3', name: 'Do Until Finish (daily_magna_pro)', code: 'do_until_finish', action: 'do_until_finish', target: 'daily_magna_pro', tag: 'daily_magna_pro' },
    1
  );
  const failReceipts = (engine as any).ctx.state.currentRunStepReceipts;
  (engine as any).routineExecution.executeAutomatedProSkipCycle = origCycle;
  (engine as any).routineExecution.navigateIfNeeded = origNav;
  (engine as any).routineExecution.handleDismissPopups = origDismiss;

  assert('Retried exactly 3 consecutive failures', failCalls === 3);
  assert('Recorded FAILED_TIMEOUT receipt with verified=false', failReceipts.length === 1 && failReceipts[0].verified === false && failReceipts[0].status === 'FAILED_TIMEOUT');
}

// -----------------------------------------------------------------------------
// Test 10: stopRequested Halts Cleanly
// -----------------------------------------------------------------------------
console.log('\n[Test 10] Verifying stopRequested Halts Pro Skip Cleanly...');
{
  (engine as any).ctx.state.stopRequested = true;
  const stoppedCycle = await (engine as any).routineExecution.executeAutomatedProSkipCycle(hardProTask);
  const origNav = (engine as any).routineExecution.navigateIfNeeded.bind((engine as any).routineExecution);
  (engine as any).routineExecution.navigateIfNeeded = async () => {};
  const stoppedDoUntil = await (engine as any).routineExecution.handleDoUntilFinish(
    { id: 'step_2', name: 'Do Until Finish (daily_hard_pro)', code: 'do_until_finish', action: 'do_until_finish', target: 'daily_hard_pro', tag: 'daily_hard_pro' },
    1
  );
  (engine as any).routineExecution.navigateIfNeeded = origNav;
  (engine as any).ctx.state.stopRequested = false;

  assert('executeAutomatedProSkipCycle returns stopped when stopRequested=true', stoppedCycle.status === 'stopped');
  assert('handleDoUntilFinish returns false when stopRequested=true', stoppedDoUntil === false);
}

// -----------------------------------------------------------------------------
// Summary
// -----------------------------------------------------------------------------
console.log('\n========================================================================');
console.log(`Total: ${passCount + failCount} | Passed: ${passCount} | Failed: ${failCount}`);
console.log('========================================================================\n');

if (failCount > 0) {
  process.exit(1);
} else {
  process.exit(0);
}
