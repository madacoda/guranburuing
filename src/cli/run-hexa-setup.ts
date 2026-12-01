#!/usr/bin/env bun
// src/cli/run-hexa-setup.ts
import { AccountRegistry } from '../auth/account-registry.js';
import { CdpConnectionManager } from '../cdp-connection.js';
import { HexaAutoSetupService } from '../services/combat/hexa-auto-setup.service.js';

function getFlagValue(args: string[], flag: string): string | undefined {
  const prefix = `${flag}=`;
  const eqArg = args.find(a => a.startsWith(prefix));
  if (eqArg) return eqArg.slice(prefix.length);
  const idx = args.indexOf(flag);
  if (idx !== -1 && idx + 1 < args.length && !args[idx + 1].startsWith('--')) {
    return args[idx + 1];
  }
  return undefined;
}

async function main() {
  const args = process.argv.slice(2);
  const isApply = args.includes('--apply');
  const isDryRun = args.includes('--dry-run') || args.includes('--audit') || !isApply;
  const isJson = args.includes('--json');
  const isWindowed = args.includes('--windowed') || args.includes('-w');
  const activateDeck = args.includes('--activate');
  const force = args.includes('--force');

  const deckFlag = getFlagValue(args, '--deck') || getFlagValue(args, '--party');
  const accountFlag = getFlagValue(args, '--account');

  const positionalArgs = args.filter(
    (a, idx) =>
      !a.startsWith('-') &&
      (idx === 0 || (args[idx - 1] !== '--deck' && args[idx - 1] !== '--party' && args[idx - 1] !== '--account'))
  );

  let accountId = accountFlag || 'acc1';
  if (!accountFlag && positionalArgs.length >= 1) {
    const first = positionalArgs[0];
    if (AccountRegistry.getAccount(first) || /^acc\d+$/i.test(first)) {
      accountId = first;
    }
  }

  const account = AccountRegistry.getAccount(accountId);
  if (!account) {
    console.error(`[HexaSetup] Account "${accountId}" not found in AccountRegistry.`);
    process.exit(1);
  }

  const cdp = new CdpConnectionManager();
  let exitCode = 1;

  try {
    const { page } = await cdp.connectWithRetry(3, 1500, !isWindowed, {
      cdpPort: account.cdpPort,
      profileDir: account.profileDir
    });

    const service = new HexaAutoSetupService();
    const result = await service.executeAutoSetup(page, {
      accountId: account.id,
      deckTarget: deckFlag,
      dryRun: isDryRun && !isApply,
      activateDeck,
      force
    });

    const reportPath = HexaAutoSetupService.saveReport(result);

    if (isJson) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      console.log(service.formatConsoleSummary(result));
      console.log(`[HexaSetup] Saved report to ${reportPath}`);
    }

    if (result.blockedByActiveWorkflow) {
      exitCode = 2;
    } else {
      exitCode = result.allMutationsSucceeded ? 0 : 1;
    }
  } catch (err: any) {
    console.error(`[HexaSetup] Fatal error: ${err?.message || err}`);
    exitCode = 1;
  } finally {
    await cdp.disconnect().catch(() => {});
  }

  process.exit(exitCode);
}

main().catch(err => {
  console.error('[HexaSetup] Unhandled error:', err);
  process.exit(1);
});
