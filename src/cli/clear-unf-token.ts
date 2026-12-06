// src/cli/clear-unf-token.ts
import { CdpConnectionManager } from '../cdp-connection.js';
import { SentinelWatchdog } from '../sentinel-watchdog.js';
import { DEFAULT_GW_EVENT_ID, UnfGachaEngine } from '../engines/unf-gacha.engine.js';
import { AccountRegistry } from '../auth/account-registry.js';
import { AccountConfig } from '../types/account.types.js';

console.log('========================================================================');
console.log('       Granblue Fantasy - Unite & Fight Token Drawbox Clearer           ');
console.log('========================================================================');

const args = process.argv.slice(2);

// Default to headless unless explicitly requested windowed (matches repo CLI convention & origin/main)
const isExplicitHeadless = args.includes('--headless') || args.includes('-h');
const isWindowed = (args.includes('--windowed') || args.includes('--headful') || args.includes('-w')) && !isExplicitHeadless;
const forceHeadless = !isWindowed;
const drainRemaining = args.includes('--drain');

// Extract max-boxes flag (--max-boxes 10, -m 10, --boxes 10, --max-boxes=10, or standalone positive integer)
let maxBoxes = 200;
const maxBoxesEq = args.find(a => a.startsWith('--max-boxes=') || a.startsWith('--boxes='));
const maxBoxesIdx = args.findIndex(a => a === '--max-boxes' || a === '-m' || a === '--boxes');
if (maxBoxesEq) {
  const parsed = parseInt(maxBoxesEq.split('=')[1], 10);
  if (parsed > 0) maxBoxes = parsed;
} else if (maxBoxesIdx !== -1 && args[maxBoxesIdx + 1]) {
  const parsed = parseInt(args[maxBoxesIdx + 1], 10);
  if (parsed > 0) maxBoxes = parsed;
} else {
  const positionalNum = args.find(a => !a.startsWith('-') && /^\d+$/.test(a));
  if (positionalNum) {
    const parsed = parseInt(positionalNum, 10);
    if (parsed > 0) maxBoxes = parsed;
  }
}

// Extract event-id flag (--event teamraid085, -e teamraid085, --event=teamraid085)
let eventId = DEFAULT_GW_EVENT_ID;
const eventEq = args.find(a => a.startsWith('--event='));
const eventIdx = args.findIndex(a => a === '--event' || a === '-e');
if (eventEq) {
  eventId = eventEq.split('=')[1] || DEFAULT_GW_EVENT_ID;
} else if (eventIdx !== -1 && args[eventIdx + 1]) {
  eventId = args[eventIdx + 1];
}

// Account selection (--account acc1, -a acc1, --account=acc1, or positional acc1)
let targetAccountId = 'acc1';
const accEq = args.find(a => a.startsWith('--account='));
const accFlagIdx = args.findIndex(a => a === '--account' || a === '-a');
if (accEq) {
  targetAccountId = accEq.split('=')[1] || 'acc1';
} else if (accFlagIdx !== -1 && args[accFlagIdx + 1]) {
  targetAccountId = args[accFlagIdx + 1];
} else {
  const positionalAcc = args.find((a, idx) => {
    if (a.startsWith('-') || /^\d+$/.test(a)) return false;
    const prev = idx > 0 ? args[idx - 1] : '';
    if (prev === '--event' || prev === '-e' || prev === '--max-boxes' || prev === '-m' || prev === '--boxes') {
      return false;
    }
    return true;
  });
  if (positionalAcc) targetAccountId = positionalAcc;
}

const account: AccountConfig | undefined =
  AccountRegistry.getAccountById(targetAccountId) || AccountRegistry.loadAccounts()[0];

console.log(`Account:           ${account?.name || 'default'} (${account?.id || 'acc1'})`);
console.log(`Event ID:          ${eventId}`);
console.log(`Max Boxes:         ${maxBoxes}`);
console.log(`Drain Remaining:   ${drainRemaining ? 'YES' : 'NO'}`);
console.log(`Window Mode:       ${isWindowed ? 'HEADFUL (Windowed)' : 'HEADLESS'}`);
console.log('========================================================================\n');

const cdp = new CdpConnectionManager();
let sentinel: SentinelWatchdog | null = null;
let engine: UnfGachaEngine | null = null;

const cleanExit = async () => {
  console.log('\n[UNF CLI] Gracefully shutting down token clearing...');
  if (engine) engine.requestStop();
  try { await cdp.disconnect(); } catch {}
  process.exit(0);
};

process.on('SIGINT', cleanExit);
process.on('SIGTERM', cleanExit);

try {
  console.log(`Connecting to browser for account [${account?.id || 'acc1'}]...`);
  const conn = await cdp.connectWithRetry(4, 2000, forceHeadless, {
    cdpPort: account?.cdpPort || 9222,
    profileDir: account?.profileDir,
    proxy: account?.proxy
  });

  sentinel = new SentinelWatchdog(conn.page);
  await sentinel.assertSafe();

  engine = new UnfGachaEngine(conn.page, sentinel);
  cdp.onReconnect((newPage) => {
    sentinel?.updatePage(newPage);
    engine?.updatePage(newPage);
  });

  const result = await engine.clearTokens({
    eventId,
    maxBoxes,
    drainRemaining,
    onProgress: (p) => {
      const dur = p.cycleDurationMs ? ` | ${(p.cycleDurationMs / 1000).toFixed(2)}s` : '';
      console.log(
        `[UNF Progress] [${p.status}] Box #${p.boxNumber} | Cleared: ${p.boxesCleared} | Tokens: ${p.tokensRemaining?.toLocaleString() ?? 'Unknown'}${dur}`
      );
    }
  });

  const statusIcon =
    result.status === 'COMPLETED' || result.status === 'DEPLETED'
      ? `✅ ${result.status}`
      : result.status === 'NEEDS_WEAPON_SETTING'
      ? `⚠️ ${result.status}`
      : `🛑 ${result.status}`;

  console.log('\n========================================================================');
  console.log('                         UNF GACHA SCORECARD                            ');
  console.log('========================================================================');
  console.log(`Status:            ${statusIcon}`);
  console.log(`Event ID:          ${result.eventId}`);
  console.log(`Boxes Cleared:     ${result.boxesCleared}`);
  console.log(`Last Box #:        #${result.lastBoxNumber}`);
  console.log(`Initial Tokens:    ${result.initialTokens?.toLocaleString() ?? 'Unknown'}`);
  console.log(`Final Tokens:      ${result.finalTokens?.toLocaleString() ?? 'Unknown'}`);
  console.log(`Tokens Spent:      ${result.tokensSpent.toLocaleString()}`);
  console.log(`Duration:          ${(result.totalDurationMs / 1000).toFixed(1)}s`);
  if (result.avgMsPerBox > 0) {
    console.log(`Avg Speed:         ${(result.avgMsPerBox / 1000).toFixed(2)}s / box`);
  }
  console.log('========================================================================\n');

  if (result.status === 'NEEDS_WEAPON_SETTING') {
    console.log(
      `👉 Action Required: Open https://game.granbluefantasy.jp/#event/${result.eventId}/gacha/setting, pick a Revenant Weapon reset target, and rerun.`
    );
  }

  if (result.status === 'FAILED') {
    process.exitCode = 1;
  }
} catch (err: any) {
  console.error(`\n🚨 [UNF CLI] Execution Failed: ${err?.message || err}`);
  process.exit(1);
} finally {
  try { await cdp.disconnect(); } catch {}
}
