// tests/test-finder-slot-configurator.ts
import assert from 'assert';
import fs from 'fs';
import {
  SEARCH_RAID_CATALOG,
  resolveSearchRaid,
  buildRaidCardFilterSpec,
  matchesRaidCardFilter
} from '../src/domain/assist/search-raid.catalog.js';
import { WorkflowTemplateSchema } from '../src/templates/template-schema.js';
import { parseShorthandDsl } from '../src/templates/dsl-compiler.js';
import { serializeToDsl } from '../src/templates/dsl-serializer.js';
import { FinderSlotConfiguratorService } from '../src/services/navigation/finder-slot-configurator.service.js';
import { classifyHexaOmen, extractV2OmenFromIndicate } from '../src/services/combat/hexa-v2-combat.service.js';
import {
  extractPersonalHonorsFromState,
  parseResultOutcomeAndLoot
} from '../src/engines/universal/combat-resolution.service.js';
import {
  parseSupporterPriority,
  chooseBestSupporter,
  extractSupporterLevel,
  decodeDeckPriority,
  verifyActiveDeckSlide
} from '../src/engines/universal/quest-navigation.service.js';
import {
  RaidEvaluator,
  RaidDisqualificationReason,
  isHostAbandonedJobIcon,
  parseRemainingTimeSec
} from '../src/engines/raid-evaluator.js';

console.log('========================================================================');
console.log('     Finder Slot Configurator & Auto Set Raid Test Suite               ');
console.log('========================================================================\n');

// ---------------------------------------------------------------------------
// 1. Search Raid Catalog Integrity Tests
// ---------------------------------------------------------------------------
console.log('--- 1. Testing Search Raid Catalog Integrity ---');
assert(Array.isArray(SEARCH_RAID_CATALOG), 'SEARCH_RAID_CATALOG must be an array');
assert(SEARCH_RAID_CATALOG.length >= 20, `Catalog must contain all major HL raids (found: ${SEARCH_RAID_CATALOG.length})`);

for (const raid of SEARCH_RAID_CATALOG) {
  assert(typeof raid.questId === 'string' && /^\d+$/.test(raid.questId), `Raid ${raid.name} must have numeric questId string`);
  assert(typeof raid.stageId === 'string' && /^\d+$/.test(raid.stageId), `Raid ${raid.name} must have numeric stageId string`);
  assert(typeof raid.stageType === 'string' && ['1', '2', '4'].includes(raid.stageType), `Raid ${raid.name} stageType must be 1, 2, or 4`);
  assert(typeof raid.name === 'string' && raid.name.length > 0, `Raid must have non-empty name`);
  assert(Array.isArray(raid.aliases) && raid.aliases.length > 0, `Raid ${raid.name} must have aliases`);
}

const bubz = SEARCH_RAID_CATALOG.find(r => r.questId === '305181');
assert(!!bubz, 'Long Live the King / Beelzebub must exist in catalog');
assert(bubz?.stageId === '12071', 'Beelzebub stageId must be 12071');
assert(bubz?.stageType === '2', 'Beelzebub stageType must be 2 (HL)');
assert(bubz?.name === 'Long Live the King', 'Beelzebub raid name must be Long Live the King');

const leviathan = SEARCH_RAID_CATALOG.find(r => r.questId === '305631');
assert(!!leviathan, 'Leviathan Mare must exist in catalog');
assert(leviathan?.stageId === '12042', 'Leviathan Mare stageId must be 12042 (Magna 3)');
assert(leviathan?.stageType === '2', 'Leviathan Mare stageType must be 2 (HL)');

const pbhl = SEARCH_RAID_CATALOG.find(r => r.questId === '301061');
assert(!!pbhl, 'PBHL must exist in catalog');
assert(pbhl?.stageId === '12061', 'PBHL stageId must be 12061');

const akasha = SEARCH_RAID_CATALOG.find(r => r.questId === '303251');
assert(!!akasha, 'Akasha must exist in catalog');
assert(akasha?.stageId === '12061', 'Akasha stageId must be 12061');

const subhl = SEARCH_RAID_CATALOG.find(r => r.questId === '305311');
assert(!!subhl, 'Rage of Super Ultimate Bahamut must exist with questId 305311');
assert(subhl?.stageId === '12081', 'SUBHL stageId must be 12081');

const hexa = SEARCH_RAID_CATALOG.find(r => r.questId === '305491');
assert(!!hexa, 'Hexachromatic Hierarch must exist with questId 305491');
assert(hexa?.stageId === '12091', 'Hexachromatic Hierarch stageId must be 12091');
assert(hexa?.name === 'Hexachromatic Hierarch', 'Hexa name must match live GBF Finder DOM');

const faa0 = SEARCH_RAID_CATALOG.find(r => r.questId === '305581');
assert(!!faa0, 'Dark Rapture Zero must exist with questId 305581');
assert(faa0?.stageId === '12091', 'Dark Rapture Zero stageId must be 12091');

console.log('  ✅ [PASS] Catalog integrity verified: all entries conform to SearchRaidDefinition schema.');

// ---------------------------------------------------------------------------
// 2. Query Resolver Tests
// ---------------------------------------------------------------------------
console.log('\n--- 2. Testing resolveSearchRaid Resolver Logic ---');

// 2a. Direct questId resolution
const byQuestId = resolveSearchRaid({ questId: '305181' });
assert.strictEqual(byQuestId?.name, 'Long Live the King', 'Resolves by exact questId 305181');

// 2b. Name resolution
const byName = resolveSearchRaid({ name: 'Raid - Long Live the King' });
assert.strictEqual(byName?.questId, '305181', 'Resolves by template name containing "Long Live the King"');

// 2c. TargetEnemy resolution
const byEnemy = resolveSearchRaid({ targetEnemy: 'Long Live the King' });
assert.strictEqual(byEnemy?.questId, '305181', 'Resolves by targetEnemy "Long Live the King"');

// 2d. Common alias resolution (bubz, beelzebub)
const byBubz = resolveSearchRaid({ targetEnemy: 'bubz' });
assert.strictEqual(byBubz?.questId, '305181', 'Resolves by alias "bubz"');

const byBeelzebub = resolveSearchRaid({ targetEnemy: 'Beelzebub' });
assert.strictEqual(byBeelzebub?.questId, '305181', 'Resolves by alias "Beelzebub"');

// 2e. Leviathan Mare resolution
const byLeviathan = resolveSearchRaid({ targetEnemy: 'Leviathan Mare' });
assert.strictEqual(byLeviathan?.questId, '305631', 'Resolves Leviathan Mare to questId 305631');
assert.strictEqual(byLeviathan?.stageId, '12042', 'Resolves Leviathan Mare stageId 12042');

// 2f. Description fallback resolution
const byDesc = resolveSearchRaid({ description: 'Fast burst farmer for Beelzebub HL' });
assert.strictEqual(byDesc?.questId, '305181', 'Resolves via description matching "Beelzebub"');

// 2g. Unresolved query returns null
const notFound = resolveSearchRaid({ targetEnemy: 'non_existent_fake_enemy_xyz' });
assert.strictEqual(notFound, null, 'Returns null for unknown raid queries');

// 2h. String argument resolution
const stringQuery = resolveSearchRaid('belial');
assert.strictEqual(stringQuery?.questId, '305281', 'Resolves plain string query "belial"');

const byHexa = resolveSearchRaid('hexa');
assert.strictEqual(byHexa?.questId, '305491', 'Resolves plain string query "hexa" to 305491');
assert.strictEqual(byHexa?.stageId, '12091', 'Resolves "hexa" stageId to 12091');

const byTengen = resolveSearchRaid('tengen');
assert.strictEqual(byTengen?.questId, '305491', 'Resolves plain string query "tengen" to 305491');

// 2i. Verify all Tab 1 assist templates have autoSetRaid: true and resolve correctly
const tab1AssistTemplates = [
  'farm-celeste-ater.json',
  'farm-colossus-ira.json',
  'farm-leviathan-mare.json',
  'farm-luminiera-credo.json',
  'farm-tiamat-aura.json',
  'farm-yggdrasil-arbos.json',
  'leech-celeste-ater.json',
  'leech-colossus-ira.json',
  'leech-leviathan-mare.json',
  'leech-luminiera-credo.json',
  'leech-tiamat-aura.json',
  'leech-yggdrasil-arbos.json',
  'raid-dark-rapture-hard.json',
  'raid-empyreal-ascension.json',
  'raid-fediel.json',
  'raid-hexachromatic-hierarch.json',
  'raid-long-live-the-king.json',
  'raid-seofon.json',
  'raid-agastia.json',
  'raid-the-fallen-angel-of-cunning.json',
  'raid-the-world.json',
  'raid-wilnas.json'
];

for (const tmplFile of tab1AssistTemplates) {
  const content = JSON.parse(await import('fs').then(m => m.readFileSync(`templates/${tmplFile}`, 'utf8')));
  assert.strictEqual(content.raidSlot, 1, `${tmplFile} must have raidSlot: 1`);
  assert.strictEqual(content.autoSetRaid, true, `${tmplFile} must have autoSetRaid: true`);
  const resolved = resolveSearchRaid({
    questId: content.targetRaidQuestId || content.questId,
    targetEnemy: content.targetEnemy,
    name: content.name,
    description: content.description
  });
  assert(resolved !== null, `${tmplFile} must resolve to a valid catalog raid`);
  assert(typeof resolved?.questId === 'string', `${tmplFile} must have a valid resolved questId`);
}

console.log('  ✅ [PASS] resolveSearchRaid verified: questId, name, targetEnemy, aliases, string queries, and all 19 Tab 1 templates.');

// ---------------------------------------------------------------------------
// 3. Workflow Template Schema Validation with autoSetRaid
// ---------------------------------------------------------------------------
console.log('\n--- 3. Testing Template Schema Validation for autoSetRaid ---');

const validTemplateData = {
  name: 'Raid - Long Live the King',
  questUrl: 'https://game.granbluefantasy.jp/#quest/assist',
  mode: 'assist',
  targetEnemy: 'Long Live the King',
  raidSlot: 1,
  autoSetRaid: true,
  autoSetRaidSlot: 1,
  targetRaidQuestId: '305181',
  steps: [{ code: 'attack' }]
};

const parsed = WorkflowTemplateSchema.parse(validTemplateData);
assert.strictEqual(parsed.autoSetRaid, true, 'autoSetRaid parsed as boolean true');
assert.strictEqual(parsed.autoSetRaidSlot, 1, 'autoSetRaidSlot parsed as 1');
assert.strictEqual(parsed.targetRaidQuestId, '305181', 'targetRaidQuestId parsed as string');

// Reject invalid slot
let invalidSlotRejected = false;
try {
  WorkflowTemplateSchema.parse({
    ...validTemplateData,
    autoSetRaidSlot: 5
  });
} catch {
  invalidSlotRejected = true;
}
assert(invalidSlotRejected, 'Schema must reject autoSetRaidSlot > 4');

// Reject non-boolean autoSetRaid
let invalidBoolRejected = false;
try {
  WorkflowTemplateSchema.parse({
    ...validTemplateData,
    autoSetRaid: 'yes' as any
  });
} catch {
  invalidBoolRejected = true;
}
assert(invalidBoolRejected, 'Schema must reject non-boolean autoSetRaid');

console.log('  ✅ [PASS] Schema validation passed: autoSetRaid, autoSetRaidSlot, and targetRaidQuestId validated cleanly.');

// ---------------------------------------------------------------------------
// 4. DSL Round-Trip Compilation & Serialization
// ---------------------------------------------------------------------------
console.log('\n--- 4. Testing DSL Round-Trip Compilation & Serialization ---');

const dslText = `
Name: Raid - Long Live the King
Quest: https://game.granbluefantasy.jp/#quest/assist
Mode: assist
Slot: 1
Auto Set Raid: true
Auto Set Raid Slot: 1
Target Raid Quest ID: 305181
Target Enemy: Long Live the King
---
attack
`;

const compiled = parseShorthandDsl(dslText, 'Raid - Long Live the King');
assert.strictEqual(compiled.autoSetRaid, true, 'DSL compiler parsed Auto Set Raid: true');
assert.strictEqual(compiled.autoSetRaidSlot, 1, 'DSL compiler parsed Auto Set Raid Slot: 1');
assert.strictEqual(compiled.targetRaidQuestId, '305181', 'DSL compiler parsed Target Raid Quest ID: 305181');

const serialized = serializeToDsl(compiled);
assert(serialized.includes('Auto Set Raid: true'), 'DSL serializer output contains Auto Set Raid: true');
assert(serialized.includes('Auto Set Raid Slot: 1'), 'DSL serializer output contains Auto Set Raid Slot: 1');
assert(serialized.includes('Target Raid Quest ID: 305181'), 'DSL serializer output contains Target Raid Quest ID: 305181');

console.log('  ✅ [PASS] DSL round-trip verified: compilation and serialization retain autoSetRaid parameters.');

// ---------------------------------------------------------------------------
// 5. FinderSlotConfiguratorService Logic & Cache Tests
// ---------------------------------------------------------------------------
console.log('\n--- 5. Testing FinderSlotConfiguratorService Cache & Pre-Check ---');

const configurator = new FinderSlotConfiguratorService();
assert(typeof configurator.ensureSlotConfigured === 'function', 'ensureSlotConfigured must be a function');
assert(typeof configurator.getSlotConfiguredQuestId === 'function', 'getSlotConfiguredQuestId must be a function');
assert(typeof configurator.resetVerificationCache === 'function', 'resetVerificationCache must be a function');

// Mock page object with pre-configured slot thumbnail
let evalCalls = 0;
const mockPageMatch: any = {
  evaluate: async (fn: any, ...args: any[]) => {
    evalCalls++;
    if (typeof fn === 'function') {
      const fnStr = fn.toString();
      if (fnStr.includes('window.location.hash')) return '#quest/assist';
      if (fnStr.includes('classList.contains')) return true;
      if (fnStr.includes('prt-search-switch-display')) {
        // Return matching Bubz thumbnail
        return '305181';
      }
    }
    return null;
  },
  waitForSelector: async () => ({}),
  waitForFunction: async () => ({})
};

(async () => {
  const isMatch = await configurator.ensureSlotConfigured(mockPageMatch, {
    slot: 1,
    targetRaid: bubz!
  });
  assert(isMatch, 'Pre-check must succeed when thumbnail already matches');

  // Second call must hit memory cache without querying DOM
  const evalCallsBefore = evalCalls;
  const isCached = await configurator.ensureSlotConfigured(mockPageMatch, {
    slot: 1,
    targetRaid: bubz!
  });
  assert(isCached, 'Must succeed from cache');
  assert.strictEqual(evalCalls, evalCallsBefore, 'Zero DOM evaluations when hitting verification cache');

  console.log('  ✅ [PASS] FinderSlotConfiguratorService: Already target raid -> verified without changing.');

  const createMockElement = () => ({
    evaluate: async (fn: any) => {},
    click: async () => {},
    boundingBox: async () => ({ x: 10, y: 10, width: 20, height: 20 })
  });

  // Test Case B: Slot is null (unconfigured) -> Must change it
  let openedModalForNull = false;
  let clickedTargetQuestForNull = false;
  let currentSlotRaid: string | null = null; // Currently null

  const mockPageNull: any = {
    evaluate: async (fn: any, ...args: any[]) => {
      if (typeof fn === 'function') {
        const fnStr = fn.toString();
        if (fnStr.includes('window.location.hash')) return '#quest/assist';
        if (fnStr.includes('classList.contains')) return true;
        if (fnStr.includes('extractQuestId')) {
          return currentSlotRaid;
        }
        if (fnStr.includes('btn-select-quest')) {
          clickedTargetQuestForNull = true;
          currentSlotRaid = args[0]; // Set to target quest ID
          return true;
        }
        if (fnStr.includes('btn-usual-ok') || fnStr.includes('btn-search-stage') || fnStr.includes('btn-select-search-slot') || fnStr.includes('btn-search-switch')) {
          return true;
        }
      }
      return null;
    },
    waitForSelector: async (selector: string) => {
      if (selector.includes('btn-search-setting')) {
        openedModalForNull = true;
      }
      return createMockElement();
    },
    waitForFunction: async () => ({})
  };

  configurator.resetVerificationCache();
  const nullConfigured = await configurator.ensureSlotConfigured(mockPageNull, {
    slot: 1,
    targetRaid: bubz!
  });
  assert(nullConfigured, 'Must succeed in configuring slot when initially null');
  assert(openedModalForNull, 'Must open Set Filters modal when slot is null');
  assert(clickedTargetQuestForNull, 'Must select target raid quest when slot is null');
  assert.strictEqual(currentSlotRaid, '305181', 'Slot raid must be updated to target questId');
  console.log('  ✅ [PASS] FinderSlotConfiguratorService: Slot is null -> changed to target raid.');

  // Test Case C: Slot is NOT the target raid (mismatched) -> Must change it
  let openedModalForMismatch = false;
  let clickedTargetQuestForMismatch = false;
  let mismatchedSlotRaid: string | null = '305631'; // Leviathan Mare, but target is Bubz (305181)

  const mockPageMismatch: any = {
    evaluate: async (fn: any, ...args: any[]) => {
      if (typeof fn === 'function') {
        const fnStr = fn.toString();
        if (fnStr.includes('window.location.hash')) return '#quest/assist';
        if (fnStr.includes('classList.contains')) return true;
        if (fnStr.includes('extractQuestId')) {
          return mismatchedSlotRaid;
        }
        if (fnStr.includes('btn-select-quest')) {
          clickedTargetQuestForMismatch = true;
          mismatchedSlotRaid = args[0]; // Set to target quest ID
          return true;
        }
        if (fnStr.includes('btn-usual-ok') || fnStr.includes('btn-search-stage') || fnStr.includes('btn-select-search-slot') || fnStr.includes('btn-search-switch')) {
          return true;
        }
      }
      return null;
    },
    waitForSelector: async (selector: string) => {
      if (selector.includes('btn-search-setting')) {
        openedModalForMismatch = true;
      }
      return createMockElement();
    },
    waitForFunction: async () => ({})
  };

  configurator.resetVerificationCache();
  const mismatchConfigured = await configurator.ensureSlotConfigured(mockPageMismatch, {
    slot: 1,
    targetRaid: bubz!
  });
  assert(mismatchConfigured, 'Must succeed in configuring slot when mismatched');
  assert(openedModalForMismatch, 'Must open Set Filters modal when slot is mismatched');
  assert(clickedTargetQuestForMismatch, 'Must select target raid quest when slot is mismatched');
  assert.strictEqual(mismatchedSlotRaid, '305181', 'Slot raid must be reconfigured from 305631 to 305181');
  console.log('  ✅ [PASS] FinderSlotConfiguratorService: Slot is not target raid -> changed to target raid.');


  // ---------------------------------------------------------------------------
  // 6. Universal Cross-Slot Contamination Filter Tests (buildRaidCardFilterSpec)
  // ---------------------------------------------------------------------------
  console.log('\n--- 6. Testing Universal Cross-Slot Contamination Filter ---');

  const leviSpec = buildRaidCardFilterSpec('Leviathan Mare');
  assert.strictEqual(leviSpec.targetQuestId, '305631', 'Leviathan Mare filterSpec must resolve questId 305631');
  assert(matchesRaidCardFilter('Leviathan Mare Omega (Impossible)', 'https://game.granbluefantasy.jp/assets/305631.png', leviSpec), 'Must accept matching Leviathan Mare card');
  assert(!matchesRaidCardFilter('The World (Impossible)', 'https://game.granbluefantasy.jp/assets/305571.png', leviSpec), 'Must reject stale The World card by questId & title');
  assert(!matchesRaidCardFilter('Leviathan Malice (Impossible)', '', leviSpec), 'Must reject Leviathan Malice title when targeting Leviathan Mare');
  assert(matchesRaidCardFilter('', '', leviSpec), 'Must accept minimal mock DOM card with empty title/img');

  const pbhlSpec = buildRaidCardFilterSpec('pbhl');
  assert.strictEqual(pbhlSpec.targetQuestId, '301061', 'PBHL filterSpec must resolve questId 301061');
  assert(matchesRaidCardFilter('Wings of Terror (Impossible)', '', pbhlSpec), 'Must accept PBHL title');
  assert(!matchesRaidCardFilter('Super Ultimate Bahamut', '', pbhlSpec), 'Must reject Super Ultimate Bahamut when targeting PBHL');
  assert(!matchesRaidCardFilter('Omen of the Broken Skies', '', pbhlSpec), 'Must reject Akasha when targeting PBHL');

  const faaHardSpec = buildRaidCardFilterSpec('Dark Rapture (Hard)');
  assert(matchesRaidCardFilter('Dark Rapture (Hard)', '', faaHardSpec), 'Must accept Dark Rapture (Hard)');
  assert(!matchesRaidCardFilter('Dark Rapture (Zero)', '', faaHardSpec), 'Must reject Dark Rapture (Zero) when targeting Hard');

  const agastiaSpec = buildRaidCardFilterSpec('Agastia');
  assert.strictEqual(agastiaSpec.targetQuestId, '305431', 'Agastia filterSpec must resolve questId 305431');
  assert(matchesRaidCardFilter('Agastia (Impossible)', 'https://game.granbluefantasy.jp/assets/305431.png', agastiaSpec), 'Must accept matching Agastia (305431) card');
  assert(!matchesRaidCardFilter('Seofon (Impossible)', 'https://game.granbluefantasy.jp/assets/305411.png', agastiaSpec), 'Must reject Seofon (305411) card when targeting Agastia');

  const hexaSpec = buildRaidCardFilterSpec('Hexachromatic Hierarch');
  assert.strictEqual(hexaSpec.targetQuestId, '305491', 'Hexa filterSpec must resolve questId 305491');
  assert(matchesRaidCardFilter('Hexachromatic Hierarch', 'https://prd-game-a-granbluefantasy.akamaized.net/assets_en/img_low/sp/quest/assets/lobby/305491.png', hexaSpec), 'Must accept matching Hexa (305491) card');
  assert(!matchesRaidCardFilter('Dark Rapture Zero', 'https://prd-game-a-granbluefantasy.akamaized.net/assets_en/img_low/sp/quest/assets/lobby/305581.png', hexaSpec), 'Must reject Faa0 (305581) card when targeting Hexa');
  assert(!matchesRaidCardFilter('Rage of Super Ultimate Bahamut', 'https://prd-game-a-granbluefantasy.akamaized.net/assets_en/img_low/sp/quest/assets/lobby/305311.png', hexaSpec), 'Must reject SUBHL (305311) card when targeting Hexa');

  console.log('  ✅ [PASS] Universal cross-slot contamination filter verified across all catalog raids.');

  // ---------------------------------------------------------------------------
  // 7. Hexachromatic Hierarch V2 Omen Classifier Tests
  // ---------------------------------------------------------------------------
  console.log('\n--- 7. Testing Hexa V2 Omen Classifier ---');

  assert.strictEqual(classifyHexaOmen('Iridis Liberatio', 'Uncancelable', 40, true).kind, 'iridis_40');
  assert.strictEqual(classifyHexaOmen('Vermillion Pearl', 'Activate Fatal Chain', 35, false).kind, 'fatal_chain');

  const twoMil = classifyHexaOmen('Crucible', 'Deal 2,000,000 or more DMG 15 times', 50, false);
  assert.strictEqual(twoMil.kind, 'two_mil_hits');
  assert.strictEqual(twoMil.requiredCount, 15);
  assert.strictEqual(twoMil.requiredDamage, 2_000_000);

  const taOmen = classifyHexaOmen('Gale Crucible', 'Perform 4 Triple Attacks', 82, false);
  assert.strictEqual(taOmen.kind, 'triple_attack');
  assert.strictEqual(taOmen.requiredCount, 4);

  const caOmen = classifyHexaOmen('Exhaustive Collapse', 'Perform 5 Charge Attacks', 75, false);
  assert.strictEqual(caOmen.kind, 'charge_attack');
  assert.strictEqual(caOmen.requiredCount, 5);

  const hitsOmen = classifyHexaOmen('Vivid Fire', 'Deal 36 hits', 78, false);
  assert.strictEqual(hitsOmen.kind, 'hit_count');
  assert.strictEqual(hitsOmen.requiredCount, 36);

  const dispelOmen = classifyHexaOmen('Dispel Trial', 'Remove 3 buffs (Dispel)', 30, false);
  assert.strictEqual(dispelOmen.kind, 'dispel');
  assert.strictEqual(dispelOmen.requiredCount, 3);

  const debuffOmen = classifyHexaOmen('Abyssal Trial', 'Inflict 10 debuffs', 64, false);
  assert.strictEqual(debuffOmen.kind, 'debuff_count');
  assert.strictEqual(debuffOmen.requiredCount, 10);

  const skillCountOmen = classifyHexaOmen('Skill Trial', 'Use 5 skills', 68, false);
  assert.strictEqual(skillCountOmen.kind, 'skill_count');
  assert.strictEqual(skillCountOmen.requiredCount, 5);

  const skillDmgOmen = classifyHexaOmen('Skill Burst', 'Deal 20,000,000 Skill DMG', 70, false);
  assert.strictEqual(skillDmgOmen.kind, 'skill_damage');
  assert.strictEqual(skillDmgOmen.requiredDamage, 20_000_000);

  console.log('  ✅ [PASS] Hexa V2 Omen Classifier passed all 10 omen scenarios.');

  // ---------------------------------------------------------------------------
  // 8. Hexa Supporter Summon Priority & Strict Mode Tests
  // ---------------------------------------------------------------------------
  console.log('\n--- 8. Testing Hexa Supporter Priority & Strict Selection ---');

  const hexaTmplRaw = JSON.parse(fs.readFileSync('templates/raid-hexachromatic-hierarch.json', 'utf8'));
  const hexaTmplVal = WorkflowTemplateSchema.safeParse(hexaTmplRaw);
  assert(hexaTmplVal.success, 'raid-hexachromatic-hierarch.json must pass strict schema validation');
  assert.strictEqual(hexaTmplRaw.strictSupporter, true, 'Hexa template must enforce strictSupporter: true');
  assert.strictEqual(hexaTmplRaw.supporterPriority[0], 'Lucifer 250', 'Hexa first supporter priority must be Lucifer 250');
  assert(hexaTmplRaw.supporterPriority.includes('Zephyrus 250'), 'Hexa supporter priority must include Zephyrus 250');
  assert(
    !hexaTmplRaw.supporterPriority.some((s: string) => /kaguya|tiamat/i.test(s)),
    'Hexa supporterPriority must exclude Kaguya and Tiamat'
  );

  const parsedLuci = parseSupporterPriority('Lucifer 250', '4');
  assert.strictEqual(parsedLuci.nameKey, 'lucifer');
  assert.strictEqual(parsedLuci.minLevel, 250);
  assert.strictEqual(parsedLuci.attr, '5');

  assert.strictEqual(
    extractSupporterLevel('SKYジャラン Rank 250+99Lvl 220 Lucifer150% boost to all elemental ATK'),
    220,
    'extractSupporterLevel must read summon Lvl 220 instead of Rank 250'
  );
  assert.strictEqual(
    extractSupporterLevel('Player Rank 250 +99 Zephyrus'),
    0,
    'extractSupporterLevel must ignore Rank 250 when summon level is absent'
  );

  const pickBestLuci = chooseBestSupporter(
    hexaTmplRaw.supporterPriority,
    {
      '5': [
        { index: 0, text: 'PlayerA Rank 250+99Lvl 220 Lucifer130% boost', level: 220 },
        { index: 1, text: 'PlayerB Rank 379+99Lvl 250 Lucifer150% boost', level: 250 }
      ],
      '4': [
        { index: 0, text: 'PlayerC Rank 410+99Lvl 250 Zephyrus170% boost', level: 250 }
      ]
    },
    { defaultAttr: '4', strictSupporter: true }
  );
  assert(pickBestLuci !== null && pickBestLuci.attr === '5' && pickBestLuci.index === 1 && pickBestLuci.level === 250);

  const pickZephFallback = chooseBestSupporter(
    hexaTmplRaw.supporterPriority,
    {
      '5': [
        { index: 0, text: 'PlayerA Rank 200Lvl 150 Lucifer130% boost', level: 150 }
      ],
      '4': [
        { index: 0, text: 'PlayerB Rank 410Lvl 250 Tiamat Omega170% boost', level: 250 },
        { index: 1, text: 'PlayerC Rank 410+99Lvl 250 Zephyrus170% boost', level: 250 }
      ]
    },
    { defaultAttr: '4', strictSupporter: true }
  );
  assert(
    pickZephFallback !== null &&
      pickZephFallback.attr === '4' &&
      pickZephFallback.index === 1 &&
      pickZephFallback.level === 250 &&
      pickZephFallback.matchedPriority === 'Zephyrus 250',
    'Must fall through to Zephyrus 250 when Lucifer is below Lv230'
  );

  const strictRefuse = chooseBestSupporter(
    hexaTmplRaw.supporterPriority,
    {
      '0': [{ index: 0, text: 'PlayerK Rank 425Lvl 150 KaguyaAutorevive', level: 150 }],
      '4': [
        { index: 0, text: 'PlayerT Rank 379Lvl 250 Tiamat Omega170% boost', level: 250 },
        { index: 1, text: 'PlayerR Rank 379Lvl 150 Rose Queen110% boost', level: 150 }
      ]
    },
    { defaultAttr: '4', strictSupporter: true }
  );
  assert.strictEqual(strictRefuse, null, 'strictSupporter must refuse Kaguya, Tiamat Omega, and Rose Queen');

  const nonStrictExcludeKaguya = chooseBestSupporter(
    ['Zephyrus'],
    {
      '4': [
        { index: 0, text: 'PlayerK Rank 425Lvl 150 KaguyaAutorevive', level: 150 },
        { index: 1, text: 'PlayerT Rank 379Lvl 240 Tiamat Omega160% boost', level: 240 }
      ]
    },
    { defaultAttr: '4', strictSupporter: false }
  );
  assert(
    nonStrictExcludeKaguya !== null &&
      nonStrictExcludeKaguya.isFallback === true &&
      nonStrictExcludeKaguya.index === 1 &&
      nonStrictExcludeKaguya.level === 240,
    'Non-strict fallback must exclude Kaguya when another card is available'
  );

  console.log('  ✅ [PASS] Hexa supporter priority, level parsing, strict mode, and Kaguya exclusion verified.');

  // ---------------------------------------------------------------------------
  // 9. Host-Abandoned Raid Detection & Remaining Timer Tests
  // ---------------------------------------------------------------------------
  console.log('\n--- 9. Testing Host-Abandoned Raid Detection & Remaining Timer Guard ---');

  assert.strictEqual(
    isHostAbandonedJobIcon('0', 'https://prd-game-a-granbluefantasy.akamaized.net/assets_en/img_low/sp/ui/icon/job/0.png'),
    true
  );
  assert.strictEqual(
    isHostAbandonedJobIcon('', 'https://prd-game-a-granbluefantasy.akamaized.net/assets_en/img_low/sp/ui/icon/job/0.png?v=1'),
    true
  );
  assert.strictEqual(isHostAbandonedJobIcon('0', ''), true);
  assert.strictEqual(
    isHostAbandonedJobIcon('100501', 'https://prd-game-a-granbluefantasy.akamaized.net/assets_en/img_low/sp/ui/icon/job/100501.png'),
    false
  );
  assert.strictEqual(
    isHostAbandonedJobIcon('100500', 'https://prd-game-a-granbluefantasy.akamaized.net/assets_en/img_low/sp/ui/icon/job/100500.png'),
    false
  );
  assert.strictEqual(isHostAbandonedJobIcon(null, null), false);

  assert.strictEqual(parseRemainingTimeSec('00:00:35'), 35);
  assert.strictEqual(parseRemainingTimeSec('01:29:23'), 5363);
  assert.strictEqual(parseRemainingTimeSec('05:10'), 310);
  assert.strictEqual(parseRemainingTimeSec(''), undefined);

  const strategies: Array<'honor' | 'leech' | 'otk_burst' | 'farm'> = ['honor', 'leech', 'otk_burst', 'farm'];
  for (const strategy of strategies) {
    const syncRes = RaidEvaluator.selectBestCandidate(
      [{ index: 0, raidId: `abandoned_${strategy}`, hpPct: 50, players: 3, maxPlayers: 6, hostAbandoned: true }],
      { strategy, minHpPct: 1, maxHpPct: 95, minPlayers: 1, maxPlayers: 6, minScore: 0, adaptive: true }
    );
    assert.strictEqual(syncRes.best, null, `Sync ${strategy} (adaptive) must reject hostAbandoned raid`);
    assert.strictEqual(
      syncRes.nonViableCandidates[0]?.evaluation?.details?.flags,
      RaidDisqualificationReason.HOST_ABANDONED,
      `Sync ${strategy} must set HOST_ABANDONED flag`
    );

    const parallelRes = await RaidEvaluator.selectBestCandidateParallel(
      [{ index: 0, raidId: `abandoned_p_${strategy}`, hpPct: 50, players: 3, maxPlayers: 6, hostAbandoned: true }],
      { strategy, minHpPct: 1, maxHpPct: 95, minPlayers: 1, maxPlayers: 6, minScore: 0, adaptive: true }
    );
    assert.strictEqual(parallelRes.best, null, `Parallel ${strategy} (adaptive) must reject hostAbandoned raid`);
    assert.strictEqual(
      parallelRes.nonViableCandidates[0]?.evaluation?.details?.flags,
      RaidDisqualificationReason.HOST_ABANDONED,
      `Parallel ${strategy} must set HOST_ABANDONED flag`
    );
  }

  const mixedPick = RaidEvaluator.selectBestCandidate(
    [
      { index: 0, raidId: 'abandoned_ideal', hpPct: 92, players: 1, maxPlayers: 6, hostAbandoned: true },
      { index: 1, raidId: 'active_ok', hpPct: 60, players: 3, maxPlayers: 6, hostAbandoned: false }
    ],
    { strategy: 'leech', minHpPct: 2, maxHpPct: 95, minPlayers: 1, maxPlayers: 5, minScore: 20 }
  );
  assert(mixedPick.best?.raidId === 'active_ok', 'Must pick active raid over abandoned raid even if abandoned HP/players look better');

  const optOutPick = RaidEvaluator.selectBestCandidate(
    [{ index: 0, raidId: 'abandoned_allowed', hpPct: 55, players: 3, maxPlayers: 6, hostAbandoned: true }],
    { strategy: 'leech', minHpPct: 2, maxHpPct: 95, minPlayers: 1, maxPlayers: 5, minScore: 20, skipHostAbandoned: false }
  );
  assert(optOutPick.best?.raidId === 'abandoned_allowed', 'Must allow hostAbandoned raid when skipHostAbandoned: false');

  const timerCheck = RaidEvaluator.selectBestCandidate(
    [
      { index: 0, raidId: 'expiring_35s', hpPct: 53, players: 4, maxPlayers: 6, remainingTimeSec: 35, hostAbandoned: false },
      { index: 1, raidId: 'fresh_900s', hpPct: 68, players: 3, maxPlayers: 6, remainingTimeSec: 900, hostAbandoned: false }
    ],
    { strategy: 'leech', minHpPct: 2, maxHpPct: 95, minPlayers: 2, maxPlayers: 5, minScore: 20, minRemainingSec: 180, adaptive: true }
  );
  assert(timerCheck.best?.raidId === 'fresh_900s', 'Must pick raid with >= 180s remaining');
  assert.strictEqual(
    timerCheck.nonViableCandidates[0]?.evaluation?.details?.flags,
    RaidDisqualificationReason.TIME_EXPIRED,
    'Expired candidate must record TIME_EXPIRED flag'
  );

  const expiredOnly = RaidEvaluator.selectBestCandidate(
    [{ index: 0, raidId: 'only_35s', hpPct: 53, players: 4, maxPlayers: 6, remainingTimeSec: 35, hostAbandoned: false }],
    { strategy: 'leech', minHpPct: 2, maxHpPct: 95, minPlayers: 2, maxPlayers: 5, minScore: 20, minRemainingSec: 180, adaptive: true }
  );
  assert.strictEqual(expiredOnly.best, null, 'Adaptive mode must NOT override TIME_EXPIRED');

  assert.strictEqual(hexaTmplRaw.skipHostAbandoned, true, 'Hexa template must enable skipHostAbandoned: true');
  assert.strictEqual(hexaTmplRaw.minRemainingSec, 180, 'Hexa template must set minRemainingSec: 180');

  console.log('  ✅ [PASS] Host-abandoned raid detection (owner_job_id=0) & remaining timer guard verified.');

  // ---------------------------------------------------------------------------
  // 10. Deck Priority Decoding & Pre-Start Party Verification Tests
  // ---------------------------------------------------------------------------
  console.log('\n--- 10. Testing Deck Priority Decoding & Pre-Start Party Verification ---');

  assert.deepStrictEqual(decodeDeckPriority(251), {
    priority: 251,
    dataSet: 'extraB',
    groupPriority: 25,
    slotNumber: 1,
    slideIndex: 0
  });
  assert.deepStrictEqual(decodeDeckPriority(153), {
    priority: 153,
    dataSet: 'extraA',
    groupPriority: 15,
    slotNumber: 3,
    slideIndex: 2
  });
  assert.deepStrictEqual(decodeDeckPriority(42), {
    priority: 42,
    dataSet: 'setA',
    groupPriority: 4,
    slotNumber: 2,
    slideIndex: 1
  });
  assert.deepStrictEqual(decodeDeckPriority(133), {
    priority: 133,
    dataSet: 'setB',
    groupPriority: 13,
    slotNumber: 3,
    slideIndex: 2
  });
  assert.strictEqual(decodeDeckPriority(0), null);
  assert.strictEqual(decodeDeckPriority(257), null);
  assert.strictEqual(decodeDeckPriority(999), null);

  const validWind251 = verifyActiveDeckSlide(
    {
      setSel: 'extraB',
      grpSel: '25',
      deckId: '251',
      index: 0,
      deckName: 'Party 1',
      leaderAttribute: '4',
      leaderAlt: '220301_kt_1_01',
      summonAlt: '2040098000_02',
      weaponAlt: '1040909600',
      npcs: ['3040438000_02', '3040313000_03_1', '3040036000_04', '3040166000_01', '3040452000_01']
    },
    { expectedDeckPriority: 251, expectedElement: 'Wind', requireNonEmpty: true }
  );
  assert.strictEqual(validWind251.ok, true, `Deck 251 Wind must verify OK, got: ${validWind251.mismatches.join('; ')}`);

  const wrongFire153 = verifyActiveDeckSlide(
    {
      setSel: 'extraA',
      grpSel: '15',
      deckId: '153',
      index: 2,
      deckName: 'Party 3',
      leaderAttribute: '1',
      leaderAlt: '370601_me_1_01',
      summonAlt: '2040097000',
      weaponAlt: '1040915000',
      npcs: ['3040425000_01', '3040499000_01', '3040331000_01', '3040440000_01', '3040167000_01']
    },
    { expectedDeckPriority: 251, expectedElement: 'Wind', requireNonEmpty: true }
  );
  assert.strictEqual(wrongFire153.ok, false, 'Deck 153 Fire must be rejected when expecting Deck 251 Wind');
  assert(
    wrongFire153.mismatches.some(m => m.includes('Deck ID mismatch')) &&
      wrongFire153.mismatches.some(m => m.includes('Element mismatch')),
    'Must report both Deck ID and Element mismatches for Deck 153 Fire vs 251 Wind'
  );

  const wrongWind181 = verifyActiveDeckSlide(
    {
      setSel: 'extraA',
      grpSel: '18',
      deckId: '181',
      index: 0,
      deckName: 'Party 1',
      leaderAttribute: '4',
      leaderAlt: '220301_kt_1_01',
      summonAlt: '2040098000_02',
      weaponAlt: '1040909600',
      npcs: ['3040478000_02', '3040036000_04', '3040438000_02', '3040163000_02', '3040166000_01']
    },
    { expectedDeckPriority: 251, expectedElement: 'Wind', requireNonEmpty: true }
  );
  assert.strictEqual(wrongWind181.ok, false, 'Deck 181 Wind must be rejected when expecting Deck 251 Wind');

  const emptyDeck252 = verifyActiveDeckSlide(
    {
      setSel: 'extraB',
      grpSel: '25',
      deckId: '252',
      index: 1,
      deckName: 'Party 2',
      leaderAttribute: '1',
      leaderAlt: '370601_me_1_01',
      summonAlt: '2040408000',
      weaponAlt: 'base_empty_weapon_sub',
      npcs: ['3999999999', '3999999999', '3999999999', '3999999999', '3999999999']
    },
    { expectedDeckPriority: 252, requireNonEmpty: true }
  );
  assert.strictEqual(emptyDeck252.ok, false, 'Empty Deck 252 must be rejected when requireNonEmpty is true');

  const nullSlideCheck = verifyActiveDeckSlide(null, { expectedDeckPriority: 251, expectedElement: 'Wind' });
  assert.strictEqual(nullSlideCheck.ok, false, 'Null active slide must fail verification');

  const sieteTmplRaw = JSON.parse(fs.readFileSync('templates/raid-seofon.json', 'utf8'));
  assert.strictEqual(hexaTmplRaw.deckPriority, 251, 'Hexa template must specify deckPriority: 251');
  assert.strictEqual(hexaTmplRaw.element, 'Wind', 'Hexa template must specify element: Wind');
  assert.strictEqual(hexaTmplRaw.strictDeck, true, 'Hexa template must enforce strictDeck: true');
  assert.strictEqual(sieteTmplRaw.deckPriority, 153, 'Seofon template must specify deckPriority: 153');
  assert.strictEqual(sieteTmplRaw.element, 'Fire', 'Seofon template must specify element: Fire');
  assert.strictEqual(sieteTmplRaw.strictDeck, true, 'Seofon template must enforce strictDeck: true');

  console.log('  ✅ [PASS] Deck priority decoding, Fire/wrong-deck rejection, empty deck guard, and Extra template strictDeck verified.');

  // ---------------------------------------------------------------------------
  // 11. V2 Omen Indicate Extraction, Personal Honors Isolation & Result Autopsy
  // ---------------------------------------------------------------------------
  console.log('\n--- 11. Testing V2 Omen Indicate, Personal Honors Isolation & Result Loot Parser ---');

  const iridisInd = extractV2OmenFromIndicate(
    [{ pos: 0, special_skill_name: 'Iridis Liberatio', interrupt_display_text: [], special_skill_type: 2 }],
    40
  );
  assert.strictEqual(iridisInd.kind, 'iridis_40', 'Empty interrupt_display_text on Iridis Liberatio at 40% must be iridis_40');
  assert.strictEqual(iridisInd.isRedUncancelable, true, 'Iridis Liberatio must be marked red uncancelable');

  const pearlInd = extractV2OmenFromIndicate(
    [{ pos: 0, special_skill_name: "Sky Dragons' Trial", interrupt_display_text: ['Perform 18 Triple Attacks or 18 Charge Attacks'] }],
    40
  );
  assert.strictEqual(pearlInd.kind, 'charge_attack', '18 TA or 18 CA Pearl Trial must select Charge Attack path for Wind Kengo');
  assert.strictEqual(pearlInd.requiredCount, 18, 'Pearl Trial requiredCount must be 18');

  const twoMilInd = extractV2OmenFromIndicate(
    [{ pos: 0, special_skill_name: 'Gale Crucible', interrupt_display_text: ['Deal 2,000,000 or more DMG 12 times'] }],
    70
  );
  assert.strictEqual(twoMilInd.kind, 'two_mil_hits');
  assert.strictEqual(twoMilInd.requiredCount, 12);

  const fcInd = extractV2OmenFromIndicate(
    [{ pos: 0, special_skill_name: 'Vermillion Pearl', interrupt_display_text: ['Activate Fatal Chain'] }],
    35
  );
  assert.strictEqual(fcInd.kind, 'fatal_chain');

  const emptyInd = extractV2OmenFromIndicate([], 95);
  assert.strictEqual(emptyInd.kind, 'none');
  assert.strictEqual(emptyInd.active, false);

  const zeroMemberHonors = extractPersonalHonorsFromState(
    {
      user_id: '14022326',
      multi_raid_member_info: [
        { user_id: '32714323', nickname: 'GiGi', point: '63246007', is_host: true },
        { user_id: '14022326', nickname: 'acc1', point: '0', is_host: false }
      ]
    },
    { player: { point: 0 } },
    '14022326',
    'acc1'
  );
  assert.strictEqual(zeroMemberHonors.found, true, 'Must find personal member entry cleanly');
  assert.strictEqual(zeroMemberHonors.score, 0, 'Must return personal 0 honors and never leak MVP 63,246,007');

  const zeroUserPoint = extractPersonalHonorsFromState({ user_id: '14022326', user_point: 0 }, undefined, '14022326');
  assert.strictEqual(zeroUserPoint.found, true);
  assert.strictEqual(zeroUserPoint.score, 0);

  const defeatedParsed = parseResultOutcomeAndLoot(
    '<div class="cnt-result"><div class="prt-result-image"><img class="img-result" src="https://prd-game-a-granbluefantasy.akamaized.net/assets_en/img_low/sp/result/detail/deco_deffated.jpg" /></div><div class="prt-defeat-info"><div class="prt-reward-item"><div class="txt-empty">You didn\'t pick up any loot.</div></div></div></div>'
  );
  assert.strictEqual(defeatedParsed.outcome, 'LOSE');
  assert.strictEqual(defeatedParsed.provenanceCrystals, 0);

  const victoryParsed = parseResultOutcomeAndLoot(
    '<div class="cnt-result"><div class="prt-result-image"><img class="img-result" src="https://prd-game-a-granbluefantasy.akamaized.net/assets_en/img_low/sp/result/detail/deco_victory.jpg" /></div><div class="prt-reward-item"><div class="prt-item-list"><div class="lis-treasure" data-item-id="592" data-key="10_592"><img src="https://prd-game-a-granbluefantasy.akamaized.net/assets_en/img_low/sp/assets/item/article/m/592.jpg" />x2</div><div class="lis-treasure" data-item-id="2001" data-key="10_2001"><img src="https://prd-game-a-granbluefantasy.akamaized.net/assets_en/img_low/sp/assets/item/article/m/2001.jpg" /></div></div></div></div>'
  );
  assert.strictEqual(victoryParsed.outcome, 'WIN');
  assert.strictEqual(victoryParsed.provenanceCrystals, 2);
  assert.strictEqual(victoryParsed.lootItemCount, 2);

  const hexaLeechRaw = JSON.parse(fs.readFileSync('templates/raid-hexachromatic-hierarch-leech.json', 'utf8'));
  const hexaLeechVal = WorkflowTemplateSchema.safeParse(hexaLeechRaw);
  assert(hexaLeechVal.success, 'raid-hexachromatic-hierarch-leech.json must pass strict schema validation');
  assert.strictEqual(hexaTmplRaw.minHpPct, 80, 'Fresh pub Hexa template must enforce minHpPct: 80');
  assert.strictEqual(hexaTmplRaw.maxHpPct, 100, 'Fresh pub Hexa template must enforce maxHpPct: 100');
  assert.strictEqual(hexaLeechRaw.minHpPct, 1, 'Leech Hexa template must enforce minHpPct: 1');
  assert.strictEqual(hexaLeechRaw.maxHpPct, 38, 'Leech Hexa template must enforce maxHpPct: 38');

  console.log('  ✅ [PASS] V2 indicate extractor, personal 0-honor isolation, result loot parser, and dual Hexa templates verified.');

  console.log('\n========================================================================');
  console.log('  🎉 ALL FINDER SLOT CONFIGURATOR TESTS PASSED WITH 100% SUCCESS        ');
  console.log('========================================================================\n');
})().catch(err => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
