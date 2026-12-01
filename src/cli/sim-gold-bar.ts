// src/cli/sim-gold-bar.ts
import type { SimAggregateStats, SimPartyArchetype, SimRaidType } from '../domain/simulation/index.js';
import { goldBarSimulator } from '../services/simulation/index.js';

interface ParsedCliArgs {
  raid: SimRaidType | 'all';
  strategy?: SimPartyArchetype;
  runs: number;
  seed: number;
  blindspots: boolean;
  compare: boolean;
  useRealEngine: boolean;
  json: boolean;
}

function parseCliArgs(argv: string[]): ParsedCliArgs {
  const out: ParsedCliArgs = {
    raid: 'all',
    runs: 50,
    seed: 2026,
    blindspots: false,
    compare: false,
    useRealEngine: false,
    json: false
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--blindspots') out.blindspots = true;
    else if (arg === '--compare') out.compare = true;
    else if (arg === '--engine') out.useRealEngine = true;
    else if (arg === '--json') out.json = true;
    else if (arg === '--raid' && argv[i + 1]) {
      const val = argv[++i].toLowerCase();
      if (val === 'akasha' || val === 'pbhl' || val === 'all') out.raid = val;
    } else if (arg === '--strategy' && argv[i + 1]) {
      out.strategy = argv[++i] as SimPartyArchetype;
    } else if (arg === '--runs' && argv[i + 1]) {
      const n = parseInt(argv[++i], 10);
      if (Number.isFinite(n) && n > 0) out.runs = n;
    } else if (arg === '--seed' && argv[i + 1]) {
      const s = parseInt(argv[++i], 10);
      if (Number.isFinite(s)) out.seed = s;
    }
  }

  return out;
}

function formatScorecard(title: string, stats: SimAggregateStats): string {
  const lines = [
    `\n--- ${title} [${stats.partyArchetype}] ---`,
    `Runs:                ${stats.completedRuns}/${stats.runs} completed`,
    `Avg Cycle Time:      ${stats.avgDurationSec.toFixed(2)}s (p50=${stats.p50DurationSec.toFixed(2)}s, p95=${stats.p95DurationSec.toFixed(2)}s)`,
    `Runs / Hour:         ${stats.runsPerHour.toFixed(1)} runs/hr`,
    `Avg Honors:          ${stats.avgHonors.toLocaleString()} pt (p10=${stats.p10Honors.toLocaleString()} pt)`,
    `>= 1.5M Target Rate: ${stats.blueChestTargetMetRatePct.toFixed(1)}% (Turn 2 Fallback: ${stats.turn2FallbackRatePct.toFixed(1)}%)`,
    `Blue Chests:         ${stats.blueChestCount}/${stats.runs} (${stats.blueChestRatePct.toFixed(1)}%)`,
    `Sampled Gold Bars:   ${stats.goldBarCount}/${stats.runs} (${stats.goldBarRatePct.toFixed(1)}%)`,
    `Expected GB / Hour:  ${stats.expectedGoldBarsPerHour.toFixed(3)} GB/hr | Honors/hr: ${stats.honorsPerHour.toLocaleString()}`
  ];
  return lines.join('\n');
}

async function main(): Promise<void> {
  const args = parseCliArgs(process.argv.slice(2));

  if (args.blindspots) {
    const results = await goldBarSimulator.runBlindspotAuditSuite();
    const passed = results.filter(r => r.passed).length;

    if (args.json) {
      console.log(JSON.stringify({ passed, total: results.length, results }, null, 2));
    } else {
      console.log('========================================================================');
      console.log('          Gold Bar Farm Blindspot Audit Suite (BS-01 .. BS-15)          ');
      console.log('========================================================================');
      for (const r of results) {
        const icon = r.passed ? 'PASS' : 'FAIL';
        console.log(`[${icon}] ${r.id} (${r.durationMs}ms) - ${r.title}`);
        console.log(`       ${r.details}`);
      }
      console.log(`\nSummary: ${passed}/${results.length} blindspot checks passed.`);
    }

    if (passed !== results.length) {
      process.exit(1);
    }
    return;
  }

  if (args.compare || (!args.strategy && args.raid === 'all')) {
    const report = await goldBarSimulator.runComparisonSuite({
      runs: args.runs,
      seed: args.seed,
      useRealEngine: args.useRealEngine
    });

    if (args.json) {
      console.log(JSON.stringify(report, null, 2));
      return;
    }

    console.log('========================================================================');
    console.log(`   Gold Bar Simulator Comparison Report (${report.runsPerStrategy} runs/strategy, seed=${report.seed})`);
    console.log('========================================================================');
    console.log(formatScorecard('Akasha BEFORE (10-Step Fast)', report.akashaBefore));
    console.log(formatScorecard('Akasha AFTER  (9-Step Ereshkigal + Parazonium Turbo)', report.akashaAfter));
    const akSpeedup = (((report.akashaBefore.avgDurationSec - report.akashaAfter.avgDurationSec) / report.akashaBefore.avgDurationSec) * 100).toFixed(1);
    const akGbGain = (((report.akashaAfter.expectedGoldBarsPerHour - report.akashaBefore.expectedGoldBarsPerHour) / Math.max(0.0001, report.akashaBefore.expectedGoldBarsPerHour)) * 100).toFixed(1);
    console.log(`\n=> Akasha Delta: ${akSpeedup}% faster cycle, +${akGbGain}% expected GB/hr`);

    console.log(formatScorecard('PBHL BEFORE (Old Dark 12-Step Fast)', report.pbhlBefore));
    console.log(formatScorecard('PBHL AFTER  (15-Step Fire Sumaibito Deck 83 Turbo)', report.pbhlAfter));
    const pbSpeedup = (((report.pbhlBefore.avgDurationSec - report.pbhlAfter.avgDurationSec) / report.pbhlBefore.avgDurationSec) * 100).toFixed(1);
    const pbGbGain = (((report.pbhlAfter.expectedGoldBarsPerHour - report.pbhlBefore.expectedGoldBarsPerHour) / Math.max(0.0001, report.pbhlBefore.expectedGoldBarsPerHour)) * 100).toFixed(1);
    console.log(`\n=> PBHL Delta:   ${pbSpeedup}% faster cycle, +${pbGbGain}% expected GB/hr`);
    return;
  }

  const targetRaid: SimRaidType = args.raid === 'pbhl' ? 'pbhl' : 'akasha';
  const targetStrategy: SimPartyArchetype =
    args.strategy || (targetRaid === 'akasha' ? 'akasha_eresh_opt_9step' : 'pbhl_fire_opt_15step');

  const stats = await goldBarSimulator.runMonteCarlo({
    raidType: targetRaid,
    partyArchetype: targetStrategy,
    runs: args.runs,
    seed: args.seed,
    useRealEngine: args.useRealEngine
  });

  if (args.json) {
    console.log(JSON.stringify(stats, null, 2));
  } else {
    console.log('========================================================================');
    console.log(`   Gold Bar Simulator Single Run (${stats.raidType.toUpperCase()}, N=${stats.runs}, seed=${args.seed})`);
    console.log('========================================================================');
    console.log(formatScorecard(`${stats.raidType.toUpperCase()} Optimized Simulation`, stats));
  }
}

main().catch(err => {
  console.error('[sim-gold-bar] Fatal error:', err);
  process.exit(1);
});
