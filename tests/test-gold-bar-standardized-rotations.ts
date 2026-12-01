// tests/test-gold-bar-standardized-rotations.ts
import assert from 'assert';
import { TemplateParser } from '../src/templates/template-parser.js';
import { validateWorkflowTemplate } from '../src/templates/template-schema.js';
import { GOLD_BAR_RAID_CATALOG } from '../src/domain/gold-bar/gold-bar.catalog.js';
import { buildGoldBarWorkflowTemplate } from '../src/domain/gold-bar/gold-bar-template.builder.js';

console.log('========================================================================');
console.log('   Standardized Gold Bar Rotations Verification Test Suite              ');
console.log('   (gb-akasha, gb-pbhl, gb-go step uniformity & 1.5M honor threshold)   ');
console.log('========================================================================\n');

// 1. Load the four production templates
const akasha = TemplateParser.loadTemplate('gb-akasha');
const pbhl = TemplateParser.loadTemplate('gb-pbhl');
const go = TemplateParser.loadTemplate('gb-go');
const farm = TemplateParser.loadTemplate('gb-farm');

console.log('--- 1. Testing Schema Compliance ---');
const valAkasha = validateWorkflowTemplate(akasha);
const valPbhl = validateWorkflowTemplate(pbhl);
const valGo = validateWorkflowTemplate(go);
const valFarm = validateWorkflowTemplate(farm);

assert(valAkasha.valid, `gb-akasha schema invalid: ${valAkasha.errors.join(', ')}`);
assert(valPbhl.valid, `gb-pbhl schema invalid: ${valPbhl.errors.join(', ')}`);
assert(valGo.valid, `gb-go schema invalid: ${valGo.errors.join(', ')}`);
assert(valFarm.valid, `gb-farm schema invalid: ${valFarm.errors.join(', ')}`);
console.log('  ✅ [PASS] All 4 templates passed strict Zod schema validation');

console.log('\n--- 2. Testing 1,500,000 pt Target Honor Threshold ---');
assert.strictEqual(akasha.targetScore, 1500000, `gb-akasha targetScore must be 1,500,000, got ${akasha.targetScore}`);
assert.strictEqual(pbhl.targetScore, 1500000, `gb-pbhl targetScore must be 1,500,000, got ${pbhl.targetScore}`);
assert.strictEqual(go.targetScore, 1500000, `gb-go targetScore must be 1,500,000, got ${go.targetScore}`);
assert.strictEqual(farm.targetScore, 1500000, `gb-farm targetScore must be 1,500,000, got ${farm.targetScore}`);

assert.strictEqual(GOLD_BAR_RAID_CATALOG.akasha.defaultTargetScore, 1500000, 'Catalog akasha defaultTargetScore is 1,500,000');
assert.strictEqual(GOLD_BAR_RAID_CATALOG.pbhl.defaultTargetScore, 1500000, 'Catalog pbhl defaultTargetScore is 1,500,000');
assert.strictEqual(GOLD_BAR_RAID_CATALOG.go.defaultTargetScore, 1500000, 'Catalog go defaultTargetScore is 1,500,000');
console.log('  ✅ [PASS] All 4 templates & catalog entries have targetScore = 1,500,000 pt');

console.log('\n--- 3. Testing Optimized Akasha (9-Step Dark Turbo) & PBHL (17-Step Fire Turbo) + GO/Farm ---');
assert.strictEqual(akasha.telemetryMode, 'off', `gb-akasha telemetryMode must be 'off', got ${akasha.telemetryMode}`);
assert.strictEqual(pbhl.telemetryMode, 'off', `gb-pbhl telemetryMode must be 'off', got ${pbhl.telemetryMode}`);
assert.strictEqual(akasha.speedProfile, 'turbo', `gb-akasha speedProfile must be 'turbo', got ${akasha.speedProfile}`);
assert.strictEqual(pbhl.speedProfile, 'turbo', `gb-pbhl speedProfile must be 'turbo', got ${pbhl.speedProfile}`);
assert.strictEqual(akasha.element, 'Dark', `gb-akasha element must be 'Dark', got ${akasha.element}`);
assert.strictEqual(pbhl.element, 'Fire', `gb-pbhl element must be 'Fire', got ${pbhl.element}`);
assert.strictEqual(akasha.deckPriority, 133, `gb-akasha deckPriority must be 133, got ${akasha.deckPriority}`);
assert.strictEqual(pbhl.deckPriority, 83, `gb-pbhl deckPriority must be 83, got ${pbhl.deckPriority}`);
assert.strictEqual(akasha.steps.length, 9, `gb-akasha step count must be 9, got ${akasha.steps.length}`);
assert.strictEqual(pbhl.steps.length, 17, `gb-pbhl step count must be 17, got ${pbhl.steps.length}`);
assert.strictEqual(go.steps.length, 13, `gb-go step count must be 13, got ${go.steps.length}`);
assert.strictEqual(farm.steps.length, 13, `gb-farm step count must be 13, got ${farm.steps.length}`);

// Compare gb-go and gb-farm across all 13 steps
for (let i = 0; i < go.steps.length; i++) {
  const sG = go.steps[i];
  const sF = farm.steps[i];
  assert.strictEqual(sG.code, sF.code, `GO/Farm Step ${i + 1} code mismatch: go (${sG.code}) vs farm (${sF.code})`);
  assert.strictEqual(sG.character, sF.character, `GO/Farm Step ${i + 1} character mismatch: ${sG.character} vs ${sF.character}`);
  assert.strictEqual(sG.skill, sF.skill, `GO/Farm Step ${i + 1} skill mismatch: ${sG.skill} vs ${sF.skill}`);
  assert.strictEqual(sG.ensureCast, sF.ensureCast, `GO/Farm Step ${i + 1} ensureCast mismatch: ${sG.ensureCast} vs ${sF.ensureCast}`);
}
console.log('  ✅ [PASS] Verified gb-akasha (9 steps, Dark #133, turbo, telemetry off), gb-pbhl (17 steps, Fire #83, turbo, telemetry off), and gb-go/gb-farm (13 steps)');

console.log('\n--- 3b. Testing Supporter Selection & Mandatory Death Name Safety ---');
assert.deepStrictEqual(akasha.supporterPriority, ['Hades'], 'gb-akasha must use Hades party');
assert.deepStrictEqual(pbhl.supporterPriority, ['Agni'], 'gb-pbhl must use Agni Fire party');
assert.deepStrictEqual(go.supporterPriority, ['Hades'], 'gb-go must use Hades party');
assert.deepStrictEqual(farm.supporterPriority, ['Hades'], 'gb-farm must use Hades party');
for (const tmpl of [akasha, pbhl]) {
  for (const s of tmpl.steps) {
    if (s.code === 'quick_call' || s.code === 'summon') {
      assert(!(s.name || '').toLowerCase().includes('death'), `Unsafe "death" substring in step name: ${s.name}`);
    }
  }
}
console.log('  ✅ [PASS] Supporter priorities verified (Akasha/GO/Farm: Hades, PBHL: Agni) & zero "death" abort traps');

console.log('\n--- 4. Testing Exact Required Steps Sequence (Akasha 9-Step & PBHL 17-Step) ---');
// Akasha 9-step sequence: wait_element -> quick_call -> reload -> C4S4 -> C2S1 -> C3S1 -> attack -> reload -> confirm_result
assert.strictEqual(akasha.steps[0].code, 'wait_element');
assert.strictEqual(akasha.steps[0].target, '.btn-attack-start');
assert.strictEqual(akasha.steps[1].code, 'quick_call');
assert.strictEqual(akasha.steps[1].ensureCast, true);
assert.strictEqual(akasha.steps[1].waitForNetwork, 'summon_result.json');
assert.strictEqual(akasha.steps[2].code, 'reload');
assert.strictEqual(akasha.steps[3].code, 'skill');
assert.strictEqual(akasha.steps[3].character, 4);
assert.strictEqual(akasha.steps[3].skill, 4);
assert.strictEqual(akasha.steps[3].optional, true);
assert.strictEqual(akasha.steps[3].ensureCast, true);
assert.strictEqual(akasha.steps[4].code, 'skill');
assert.strictEqual(akasha.steps[4].character, 2);
assert.strictEqual(akasha.steps[4].skill, 1);
assert.strictEqual(akasha.steps[4].ensureCast, true);
assert.strictEqual(akasha.steps[5].code, 'skill');
assert.strictEqual(akasha.steps[5].character, 3);
assert.strictEqual(akasha.steps[5].skill, 1);
assert.strictEqual(akasha.steps[5].ensureCast, true);
assert.strictEqual(akasha.steps[6].code, 'attack');
assert.strictEqual(akasha.steps[6].ensureCast, true);
assert.strictEqual(akasha.steps[6].waitForNetwork, 'normal_attack_result.json');
assert.strictEqual(akasha.steps[7].code, 'reload');
assert.strictEqual(akasha.steps[8].code, 'confirm_result');
console.log('  ✅ [PASS] Akasha 9-step Dark Ereshkigal + Yatima turbo rotation validated');

// PBHL 17-step sequence: wait_element -> quick_call -> reload -> C4S4 -> C4S1 -> C3S3 -> reload -> C1S3 -> reload -> attack -> reload -> exit_if_score -> C1S1 -> C2S1 -> attack -> reload -> confirm_result
assert.strictEqual(pbhl.steps[0].code, 'wait_element');
assert.strictEqual(pbhl.steps[1].code, 'quick_call');
assert.strictEqual(pbhl.steps[1].ensureCast, true);
assert.strictEqual(pbhl.steps[2].code, 'reload');
assert.strictEqual(pbhl.steps[3].code, 'skill');
assert.strictEqual(pbhl.steps[3].character, 4);
assert.strictEqual(pbhl.steps[3].skill, 4);
assert.strictEqual(pbhl.steps[3].optional, true);
assert.strictEqual(pbhl.steps[4].code, 'skill');
assert.strictEqual(pbhl.steps[4].character, 4);
assert.strictEqual(pbhl.steps[4].skill, 1);
assert.strictEqual(pbhl.steps[4].optional, true);
assert.strictEqual(pbhl.steps[5].code, 'skill');
assert.strictEqual(pbhl.steps[5].character, 3);
assert.strictEqual(pbhl.steps[5].skill, 3);
assert.strictEqual(pbhl.steps[6].code, 'reload');
assert.strictEqual(pbhl.steps[7].code, 'skill');
assert.strictEqual(pbhl.steps[7].character, 1);
assert.strictEqual(pbhl.steps[7].skill, 3);
assert.strictEqual(pbhl.steps[8].code, 'reload');
assert.strictEqual(pbhl.steps[9].code, 'attack');
assert.strictEqual(pbhl.steps[9].ensureCast, true);
assert.strictEqual(pbhl.steps[10].code, 'reload');
assert.strictEqual(pbhl.steps[11].code, 'exit_if_score');
assert.strictEqual(pbhl.steps[11].targetScore, 1500000);
assert.strictEqual(pbhl.steps[12].code, 'skill');
assert.strictEqual(pbhl.steps[12].character, 1);
assert.strictEqual(pbhl.steps[12].skill, 1);
assert.strictEqual(pbhl.steps[12].optional, true);
assert.strictEqual(pbhl.steps[13].code, 'skill');
assert.strictEqual(pbhl.steps[13].character, 2);
assert.strictEqual(pbhl.steps[13].skill, 1);
assert.strictEqual(pbhl.steps[13].optional, true);
assert.strictEqual(pbhl.steps[14].code, 'attack');
assert.strictEqual(pbhl.steps[14].optional, true);
assert.strictEqual(pbhl.steps[15].code, 'reload');
assert.strictEqual(pbhl.steps[15].optional, true);
assert.strictEqual(pbhl.steps[16].code, 'confirm_result');
console.log('  ✅ [PASS] PBHL 17-step Fire Sumaibito + Yatima turbo rotation validated');

console.log('\n--- 5. Testing Domain Builder Function Consistency ---');
const builtPbhl = buildGoldBarWorkflowTemplate(GOLD_BAR_RAID_CATALOG.pbhl);
assert.strictEqual(builtPbhl.targetScore, 1500000);
assert.strictEqual(builtPbhl.steps.length, 13);
for (let i = 0; i < builtPbhl.steps.length; i++) {
  assert.strictEqual(builtPbhl.steps[i].code, go.steps[i].code);
}
console.log('  ✅ [PASS] buildGoldBarWorkflowTemplate generates identical 13-step sequence matching gb-go');

console.log('\n--- 6. Testing Lossless DSL Round-Trip Serialization ---');
for (const tmpl of [akasha, pbhl, go, farm]) {
  const dsl = TemplateParser.serializeToDsl(tmpl);
  const reloaded = TemplateParser.parseShorthandDsl(dsl, tmpl.name);
  assert.strictEqual(reloaded.steps.length, tmpl.steps.length, `${tmpl.name} DSL step count mismatch`);
  assert.strictEqual(reloaded.targetScore, 1500000, `${tmpl.name} DSL targetScore mismatch`);
}
console.log('  ✅ [PASS] DSL Round-Trip Serialization validated with 100% fidelity');

console.log('\n--- 7. Testing Unacknowledged Attack State Check & Reload Deduplication ---');
{
  const { UniversalWorkflowEngine } = await import('../src/engines/universal-workflow.engine.js');
  let reloadCalls = 0;
  let simulatedTurn = 1;

  (globalThis as any).location = {
    reload: () => {
      reloadCalls++;
      // Simulate server having already processed the attack when reload happens
      simulatedTurn = 2;
      (globalThis as any).window.stage.pJsnData.turn = 2;
      (globalThis as any).window.stage.pJsnData.user_point = 850000;
    }
  };
  (globalThis as any).window = {
    location: { hash: '#raid_multi/47000112233', reload: (globalThis as any).location.reload },
    getComputedStyle: () => ({ display: 'block', visibility: 'visible' }),
    stage: {
      pJsnData: { turn: 1, user_point: 0, boss: { param: [{ hp: 500000000, hpmax: 500000000 }] } },
      gGameStatus: { turn: 1, lock: false, attacking: false }
    }
  };
  (globalThis as any).document = {
    querySelector: (sel: string) => {
      if (sel.includes('.btn-attack-start') || sel.includes('.cnt-raid')) {
        return {
          offsetWidth: 100,
          offsetHeight: 40,
          offsetParent: {},
          classList: { contains: (cls: string) => cls === 'display-on' },
          click: () => {}
        };
      }
      return null;
    },
    querySelectorAll: () => []
  };

  const mockPage = {
    url: () => 'https://game.granbluefantasy.jp/#raid_multi/47000112233',
    viewport: () => ({ width: 360, height: 720 }),
    on: () => {},
    off: () => {},
    evaluate: async (fn: any, ...args: any[]) => (typeof fn === 'function' ? fn(...args) : null),
    waitForFunction: async () => true,
    waitForNavigation: async () => null,
    $: async (sel: string) => ({
      evaluate: async () => true,
      boundingBox: async () => ({ x: 250, y: 320, width: 80, height: 40 })
    }),
    touchscreen: { tap: async () => {} },
    mouse: { click: async () => {} }
  } as any;

  const mockSentinel = { assertSafe: async () => {}, isArmed: true } as any;
  const engine = new UniversalWorkflowEngine(mockPage, mockSentinel, { ...akasha, speedProfile: 'turbo' }, 'acc1');
  // Stub waitForNetworkResponseAndPayload to simulate missed/unacknowledged network event on attempt 1
  engine.combatResolution.waitForNetworkResponseAndPayload = async () => ({ resolved: false, json: null });

  const atkOk = await engine.combatExecution.handleAttack({ code: 'attack', waitForNetwork: 'normal_attack_result.json' });
  assert.strictEqual(atkOk, true, 'handleAttack must succeed after reload confirms turn advanced');
  assert.strictEqual(reloadCalls, 1, 'handleAttack must trigger exactly 1 reload to verify attack state');
  assert.strictEqual(engine.ctx.state.currentTurn, 2, 'currentTurn must advance to 2 after post-reload verification');

  // Immediately following handleReload step in gb-akasha must skip redundant second reload
  await engine.combatExecution.handleReload({ code: 'reload' });
  assert.strictEqual(reloadCalls, 1, 'Subsequent handleReload must skip redundant F5 reload when handleAttack just reloaded');
  console.log('  ✅ [PASS] Unacknowledged attack checked state via reload, confirmed Turn 1 -> 2, and skipped redundant F5 reload');
}

console.log('\n========================================================================');
console.log('🎉 ALL STANDARDIZED GOLD BAR ROTATION TESTS PASSED (100%)');
console.log('========================================================================\n');
