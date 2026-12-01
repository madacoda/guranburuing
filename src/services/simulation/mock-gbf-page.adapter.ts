// src/services/simulation/mock-gbf-page.adapter.ts
import type { HTTPResponse, Page } from 'puppeteer-core';
import { decodeDeckPriority } from '../../engines/universal/quest-navigation.service.js';
import type { GoldBarRaidWorld } from './gold-bar-raid-world.service.js';

interface BoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

class MockClassList {
  constructor(private readonly el: MockElement) {}

  private tokens(): string[] {
    return (this.el.className || '')
      .split(/\s+/)
      .map(s => s.trim())
      .filter(Boolean);
  }

  public contains(cls: string): boolean {
    return this.tokens().includes(cls);
  }

  public add(...classes: string[]): void {
    const set = new Set(this.tokens());
    for (const c of classes) {
      if (c) set.add(c);
    }
    this.el.className = Array.from(set).join(' ');
  }

  public remove(...classes: string[]): void {
    const removeSet = new Set(classes);
    this.el.className = this.tokens()
      .filter(c => !removeSet.has(c))
      .join(' ');
  }

  public toggle(cls: string, force?: boolean): boolean {
    const has = this.contains(cls);
    const shouldAdd = force === undefined ? !has : force;
    if (shouldAdd) {
      this.add(cls);
      return true;
    }
    this.remove(cls);
    return false;
  }
}

export class MockElement {
  public readonly tagName: string;
  public id = '';
  public className = '';
  public attributes: Record<string, string> = {};
  public style: Record<string, string> = {};
  public children: MockElement[] = [];
  public parentElement: MockElement | null = null;
  public visible = true;
  public innerText = '';
  public classList: MockClassList;
  public box: BoundingBox = { x: 0, y: 0, width: 80, height: 32 };
  public onClick?: () => void;
  private _tappedInFrame = false;

  constructor(tagName = 'DIV') {
    this.tagName = tagName.toUpperCase();
    this.classList = new MockClassList(this);
  }

  public get offsetParent(): any {
    if (!this.visible) return null;
    if (this.style.display === 'none' || this.style.visibility === 'hidden') return null;
    return this.parentElement ? this.parentElement.offsetParent : {};
  }

  public get offsetWidth(): number {
    return this.offsetParent !== null ? this.box.width : 0;
  }

  public get offsetHeight(): number {
    return this.offsetParent !== null ? this.box.height : 0;
  }

  public get textContent(): string {
    const parts: string[] = [];
    if (this.innerText) parts.push(this.innerText);
    for (const child of this.children) {
      const childText = child.textContent;
      if (childText) parts.push(childText);
    }
    return parts.join(' ').replace(/\s+/g, ' ').trim();
  }

  public set textContent(val: string) {
    this.innerText = val;
  }

  public appendChild(child: MockElement): MockElement {
    child.parentElement = this;
    this.children.push(child);
    return child;
  }

  public getAttribute(name: string): string | null {
    if (name === 'id') return this.id || null;
    if (name === 'class') return this.className || null;
    if (name === 'style') {
      const entries = Object.entries(this.style);
      if (entries.length === 0) return this.attributes.style ?? null;
      return entries.map(([k, v]) => `${k}: ${v}`).join('; ');
    }
    return this.attributes[name] ?? null;
  }

  public setAttribute(name: string, value: string): void {
    if (name === 'id') this.id = value;
    else if (name === 'class') this.className = value;
    else this.attributes[name] = String(value);
  }

  public getBoundingClientRect() {
    if (this.offsetParent === null) {
      return { left: 0, top: 0, right: 0, bottom: 0, x: 0, y: 0, width: 0, height: 0 };
    }
    const { x, y, width, height } = this.box;
    return { left: x, top: y, right: x + width, bottom: y + height, x, y, width, height };
  }

  public click(): void {
    if (this._tappedInFrame) {
      this._tappedInFrame = false;
      return;
    }
    this.onClick?.();
  }

  public triggerTapFromZepto(): void {
    this._tappedInFrame = true;
    Promise.resolve().then(() => {
      this._tappedInFrame = false;
    });
    this.onClick?.();
  }

  public closest(selector: string): MockElement | null {
    let cur: MockElement | null = this;
    while (cur) {
      if (matchesSelector(cur, selector)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }

  public querySelector(selector: string): MockElement | null {
    return querySelectorAllInTree(this, selector)[0] ?? null;
  }

  public querySelectorAll(selector: string): MockElement[] {
    return querySelectorAllInTree(this, selector);
  }
}

function splitTopLevelSelectors(selector: string): string[] {
  const results: string[] = [];
  let cur = '';
  let parenDepth = 0;
  let inQuotes = false;
  let quoteChar = '';
  for (let i = 0; i < selector.length; i++) {
    const ch = selector[i];
    if (inQuotes) {
      cur += ch;
      if (ch === quoteChar) inQuotes = false;
      continue;
    }
    if (ch === '"' || ch === "'") {
      inQuotes = true;
      quoteChar = ch;
      cur += ch;
      continue;
    }
    if (ch === '(') parenDepth++;
    if (ch === ')' && parenDepth > 0) parenDepth--;
    if (ch === ',' && parenDepth === 0) {
      if (cur.trim()) results.push(cur.trim());
      cur = '';
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) results.push(cur.trim());
  return results;
}

function matchesCompoundToken(el: MockElement, compound: string): boolean {
  let rest = compound.trim();
  if (!rest || rest === '*') return true;

  // Handle :not(...) clauses iteratively
  const notRegex = /:not\(([^)]+)\)/g;
  const negations: string[] = [];
  rest = rest.replace(notRegex, (_m, inner) => {
    negations.push(inner.trim());
    return '';
  });

  for (const neg of negations) {
    if (matchesCompoundToken(el, neg)) return false;
  }

  // Handle attribute selectors
  const attrRegex = /\[([^\]=*~^$|]+)(?:([*^$|]?=)(?:"([^"]*)"|'([^']*)'|([^\]]*)))?\]/g;
  let attrMatch: RegExpExecArray | null;
  while ((attrMatch = attrRegex.exec(rest)) !== null) {
    const attrName = attrMatch[1].trim();
    const op = attrMatch[2];
    const expected = attrMatch[3] ?? attrMatch[4] ?? attrMatch[5] ?? '';
    const actual = el.getAttribute(attrName);
    if (actual === null) return false;
    if (op === '=' && actual !== expected) return false;
    if (op === '*=' && !actual.includes(expected)) return false;
    if (op === '^=' && !actual.startsWith(expected)) return false;
    if (op === '$=' && !actual.endsWith(expected)) return false;
  }
  rest = rest.replace(attrRegex, '');

  // Strip unsupported pseudo-classes safely (e.g. :visible)
  rest = rest.replace(/:[a-zA-Z0-9_-]+(?:\([^)]*\))?/g, '');

  // Tag name prefix if present
  const tagMatch = rest.match(/^[a-zA-Z][a-zA-Z0-9_-]*/);
  if (tagMatch) {
    if (el.tagName !== tagMatch[0].toUpperCase()) return false;
    rest = rest.slice(tagMatch[0].length);
  }

  const idMatches = rest.match(/#[a-zA-Z0-9_-]+/g) || [];
  for (const idTok of idMatches) {
    if (el.id !== idTok.slice(1)) return false;
  }

  const clsMatches = rest.match(/\.[a-zA-Z0-9_-]+/g) || [];
  for (const clsTok of clsMatches) {
    if (!el.classList.contains(clsTok.slice(1))) return false;
  }

  return true;
}

function tokenizeComplexSelector(selector: string): Array<{ comb: ' ' | '>'; part: string }> {
  const normalized = selector
    .trim()
    .replace(/\s*>\s*/g, ' > ')
    .replace(/\s+/g, ' ');
  const rawTokens: string[] = [];
  let cur = '';
  let bracketDepth = 0;
  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i];
    if (ch === '[') bracketDepth++;
    if (ch === ']' && bracketDepth > 0) bracketDepth--;
    if (ch === ' ' && bracketDepth === 0) {
      if (cur) rawTokens.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  if (cur) rawTokens.push(cur);

  const steps: Array<{ comb: ' ' | '>'; part: string }> = [];
  let pendingComb: ' ' | '>' = ' ';
  for (const tok of rawTokens) {
    if (tok === '>') {
      pendingComb = '>';
      continue;
    }
    steps.push({ comb: pendingComb, part: tok });
    pendingComb = ' ';
  }
  return steps;
}

function matchesSingleComplexSelector(el: MockElement, selector: string, boundary: MockElement | null = null): boolean {
  const steps = tokenizeComplexSelector(selector);
  if (steps.length === 0) return false;
  const last = steps[steps.length - 1];
  if (!matchesCompoundToken(el, last.part)) return false;

  let curEl: MockElement | null = el;
  for (let i = steps.length - 2; i >= 0; i--) {
    const comb = steps[i + 1].comb;
    const part = steps[i].part;
    if (comb === '>') {
      const p: MockElement | null = curEl.parentElement;
      if (!p || p === boundary || !matchesCompoundToken(p, part)) return false;
      curEl = p;
    } else {
      let anc: MockElement | null = curEl.parentElement;
      let matchedAnc: MockElement | null = null;
      while (anc && anc !== boundary) {
        if (matchesCompoundToken(anc, part)) {
          matchedAnc = anc;
          break;
        }
        anc = anc.parentElement;
      }
      if (!matchedAnc) return false;
      curEl = matchedAnc;
    }
  }
  return true;
}

function matchesSelector(el: MockElement, selector: string): boolean {
  const branches = splitTopLevelSelectors(selector);
  return branches.some(b => matchesSingleComplexSelector(el, b, null));
}

function collectDescendants(root: MockElement, out: MockElement[] = []): MockElement[] {
  for (const child of root.children) {
    out.push(child);
    collectDescendants(child, out);
  }
  return out;
}

function querySelectorAllInTree(root: MockElement, selector: string): MockElement[] {
  const branches = splitTopLevelSelectors(selector);
  const descendants = collectDescendants(root);
  const matched: MockElement[] = [];
  const seen = new Set<MockElement>();

  for (const el of descendants) {
    if (seen.has(el)) continue;
    for (const branch of branches) {
      if (matchesSingleComplexSelector(el, branch, root)) {
        seen.add(el);
        matched.push(el);
        break;
      }
    }
  }
  return matched;
}

interface AdapterUiState {
  activeAssistTab: 'search' | 'multi' | 'unclaimed';
  activeFinderSlot: number;
  finderDisableUntilMs: number;
  selectedSupporterAttr: string;
  supporterConfirmed: boolean;
  selectedDeckSet: 'setA' | 'setB' | 'setExtra';
  selectedDeckGroup: number;
  selectedDeckIndex: number;
  berryConfirmStep: 0 | 1 | 2;
  openDrawerChar: number | null;
  targetingSkill: { character: number; skill: number } | null;
  lockoutPopupMessage: string | null;
  confirmingPendingRaidId: string | null;
}

/**
 * Puppeteer-compatible Page adapter wired to a live GoldBarRaidWorld instance.
 */
export class MockGbfPageAdapter {
  public readonly world: GoldBarRaidWorld;
  public readonly page: Page;

  private listeners = new Map<string, Set<(...args: any[]) => void>>();
  private clickableElements: MockElement[] = [];
  private uiState: AdapterUiState;
  private viewportState = { width: 360, height: 720, isMobile: true, hasTouch: true, deviceScaleFactor: 1 };
  private savedGlobals: { window?: any; document?: any; location?: any; existed: boolean } | null = null;
  private nextBoxY = 40;

  constructor(world: GoldBarRaidWorld) {
    this.world = world;
    const decoded = decodeDeckPriority(world.currentDeckPriority);
    const disableMs = world.config.faults?.finderSlotDisableCooldownMs ?? 0;
    const defaultSlot = world.raidSpec.raidType === 'akasha' ? 3 : 4;
    const startSlot = disableMs > 0 && world.raidSpec.raidType === 'pbhl' ? 3 : defaultSlot;
    this.uiState = {
      activeAssistTab: 'search',
      activeFinderSlot: startSlot,
      finderDisableUntilMs: disableMs > 0 ? Date.now() + disableMs : 0,
      selectedSupporterAttr: world.archetype.element === 'Fire' ? '1' : '6',
      supporterConfirmed: false,
      selectedDeckSet: (decoded?.dataSet as 'setA' | 'setB' | 'setExtra') || 'setB',
      selectedDeckGroup: decoded?.groupPriority || 13,
      selectedDeckIndex: decoded?.slideIndex ?? 2,
      berryConfirmStep: 0,
      openDrawerChar: null,
      targetingSkill: null,
      lockoutPopupMessage: null,
      confirmingPendingRaidId: null
    };

    this.page = this.createPageProxy();
  }

  public syncUiFromWorld(): void {
    const decoded = decodeDeckPriority(this.world.currentDeckPriority);
    if (decoded) {
      this.uiState.selectedDeckSet = decoded.dataSet as 'setA' | 'setB' | 'setExtra';
      this.uiState.selectedDeckGroup = decoded.groupPriority;
      this.uiState.selectedDeckIndex = decoded.slideIndex;
    }
    const disableMs = this.world.config.faults?.finderSlotDisableCooldownMs ?? 0;
    const defaultSlot = this.world.raidSpec.raidType === 'akasha' ? 3 : 4;
    this.uiState.activeFinderSlot = disableMs > 0 && this.world.raidSpec.raidType === 'pbhl' ? 3 : defaultSlot;
    this.uiState.finderDisableUntilMs = disableMs > 0 ? Date.now() + disableMs : 0;
    this.uiState.supporterConfirmed = false;
    this.uiState.berryConfirmStep = 0;
    this.uiState.openDrawerChar = null;
    this.uiState.targetingSkill = null;
    this.uiState.lockoutPopupMessage = null;
    this.uiState.confirmingPendingRaidId = null;
    this.uiState.activeAssistTab = 'search';
    this.uiState.selectedSupporterAttr = this.world.archetype.element === 'Fire' ? '1' : '6';
  }

  public installGlobals(): void {
    if (!this.savedGlobals) {
      this.savedGlobals = {
        window: (globalThis as any).window,
        document: (globalThis as any).document,
        location: (globalThis as any).location,
        existed: 'window' in globalThis
      };
    }

    const adapter = this;
    const locationProxy = {
      get href(): string {
        return adapter.world.currentHash;
      },
      set href(val: string) {
        adapter.navigateToUrl(val);
      },
      get hash(): string {
        const idx = adapter.world.currentHash.indexOf('#');
        return idx >= 0 ? adapter.world.currentHash.slice(idx) : '';
      },
      set hash(val: string) {
        const normalized = val.startsWith('#') ? val : `#${val}`;
        adapter.navigateToUrl(`https://game.granbluefantasy.jp/${normalized}`);
      },
      reload: () => {
        adapter.handleReload();
      }
    };

    const zeptoFn: any = (el: any) => ({
      trigger: (ev: string) => {
        if (ev === 'tap' && el && typeof el.triggerTapFromZepto === 'function') {
          el.triggerTapFromZepto();
        }
      },
      length: el ? 1 : 0
    });
    zeptoFn.active = 0;

    const documentProxy = {
      get body() {
        const root = adapter.buildTree();
        return {
          get innerText() {
            return root.textContent;
          }
        };
      },
      querySelector(selector: string) {
        return adapter.buildTree().querySelector(selector);
      },
      querySelectorAll(selector: string) {
        return adapter.buildTree().querySelectorAll(selector);
      }
    };

    const windowProxy = {
      innerWidth: this.viewportState.width,
      innerHeight: this.viewportState.height,
      location: locationProxy,
      $: zeptoFn,
      Zepto: zeptoFn,
      getComputedStyle: (el: MockElement) => ({
        display: el && el.offsetParent !== null ? el.style.display || 'block' : 'none',
        visibility: el && el.visible ? 'visible' : 'hidden',
        opacity: '1'
      }),
      createjs: {
        Tween: {
          tick: () => {}
        }
      },
      stage: {
        get pJsnData() {
          const room = adapter.world.activeRoom;
          return {
            turn: room?.myTurn ?? 1,
            user_point: room?.myHonors ?? 0,
            is_clear: Boolean(room?.hasEnded && !room?.partyDead),
            finish: Boolean(room?.hasEnded),
            is_defeat: Boolean(room?.partyDead),
            boss: {
              param: room
                ? [{ hp: String(room.currentHp), hpmax: String(room.maxHp), name: room.bossName }]
                : []
            },
            player: {
              param: [1, 2, 3, 4].map(slot => {
                const c = adapter.world.characters[slot as 1 | 2 | 3 | 4];
                return { name: c.name, hp: String(c.hp), hpmax: String(c.maxHp) };
              })
            }
          };
        },
        get gGameStatus() {
          const room = adapter.world.activeRoom;
          return {
            turn: room?.myTurn ?? 1,
            lock: false,
            btn_lock: false,
            attacking: false,
            ability_turn: false,
            summon_turn: false,
            ability_queue: [],
            summon_enable: room?.summonAvailable ? 1 : 0,
            win: Boolean(room?.hasEnded && !room?.partyDead),
            lose: Boolean(room?.partyDead),
            cheer_compleate: adapter.world.cheeredComplete,
            boss: {
              param: room
                ? [{ hp: String(room.currentHp), hpmax: String(room.maxHp), name: room.bossName }]
                : []
            }
          };
        }
      }
    };

    (globalThis as any).location = locationProxy;
    (globalThis as any).document = documentProxy;
    (globalThis as any).window = windowProxy;
  }

  public uninstallGlobals(): void {
    if (!this.savedGlobals) return;
    if (this.savedGlobals.window === undefined) delete (globalThis as any).window;
    else (globalThis as any).window = this.savedGlobals.window;

    if (this.savedGlobals.document === undefined) delete (globalThis as any).document;
    else (globalThis as any).document = this.savedGlobals.document;

    if (this.savedGlobals.location === undefined) delete (globalThis as any).location;
    else (globalThis as any).location = this.savedGlobals.location;

    this.savedGlobals = null;
  }

  private navigateToUrl(url: string): void {
    const full = url.startsWith('http')
      ? url
      : `https://game.granbluefantasy.jp/${url.startsWith('#') ? url : `#${url}`}`;
    this.world.currentHash = full;
    if (full.includes('quest/assist/unclaimed')) {
      this.uiState.activeAssistTab = 'unclaimed';
      this.uiState.confirmingPendingRaidId = null;
    } else if (full.includes('quest/assist')) {
      this.uiState.activeAssistTab = 'search';
      this.uiState.confirmingPendingRaidId = null;
      const disableMs = this.world.config.faults?.finderSlotDisableCooldownMs ?? 0;
      if (disableMs > 0) {
        this.uiState.finderDisableUntilMs = Date.now() + disableMs;
      }
    }
    this.uiState.openDrawerChar = null;
    this.uiState.targetingSkill = null;
  }

  private handleReload(): void {
    this.world.performReload();
    this.uiState.openDrawerChar = null;
    this.uiState.targetingSkill = null;
    this.uiState.lockoutPopupMessage = null;
    if (this.world.activeRoom?.hasEnded) {
      this.world.currentHash = `https://game.granbluefantasy.jp/#result_multi/${this.world.activeRoom.raidId}`;
    }
  }

  private emitNetworkResponse(endpoint: string, json: Record<string, any>, status = 200): void {
    const handlers = this.listeners.get('response');
    if (!handlers || handlers.size === 0) return;

    const fullUrl = `https://game.granbluefantasy.jp/rest/multiraid/${endpoint}?_=1700000000`;
    const fakeResponse = {
      url: () => fullUrl,
      status: () => status,
      ok: () => status >= 200 && status < 300,
      json: async () => json,
      text: async () => JSON.stringify(json),
      request: () => ({ url: () => fullUrl, method: () => 'POST' })
    } as unknown as HTTPResponse;

    for (const fn of Array.from(handlers)) {
      try {
        fn(fakeResponse);
      } catch {
        // Listener errors stay isolated
      }
    }
  }

  private regClickable(el: MockElement, onClick: () => void): MockElement {
    el.onClick = onClick;
    el.box = { x: 40, y: this.nextBoxY, width: 160, height: 32 };
    this.nextBoxY += 44;
    this.clickableElements.push(el);
    return el;
  }

  private makeEl(tag: string, className = '', attrs: Record<string, string> = {}, innerText = ''): MockElement {
    const el = new MockElement(tag);
    el.className = className;
    el.innerText = innerText;
    for (const [k, v] of Object.entries(attrs)) {
      el.setAttribute(k, v);
    }
    return el;
  }

  private buildTree(): MockElement {
    this.clickableElements = [];
    this.nextBoxY = 40;

    const root = this.makeEl('DIV', 'mock-root');
    const url = this.world.currentHash;

    // 1. Active modal overlays (blocking limits, full/ended, EP confirm, skill target, lockout)
    if (this.uiState.lockoutPopupMessage) {
      const pop = this.makeEl('DIV', 'pop-usual pop-show', {}, this.uiState.lockoutPopupMessage);
      const okBtn = this.makeEl('DIV', 'btn-usual-ok', {}, 'OK');
      this.regClickable(okBtn, () => {
        this.uiState.lockoutPopupMessage = null;
      });
      pop.appendChild(okBtn);
      root.appendChild(pop);
    } else if (this.world.activeModal) {
      const pop = this.makeEl('DIV', 'pop-usual pop-show', {}, this.world.activeModal.text);
      const okBtn = this.makeEl('DIV', 'btn-usual-ok', {}, 'OK');
      this.regClickable(okBtn, () => {
        if (this.world.activeModal?.kind === 'EP_DEPLETED') {
          this.world.useSoulBerry();
        }
        this.world.activeModal = null;
      });
      pop.appendChild(okBtn);
      root.appendChild(pop);
    }

    if (this.uiState.berryConfirmStep === 2) {
      const pop = this.makeEl('DIV', 'pop-usual pop-show', {}, 'Use 1 Soul Berry to restore 5 EP?');
      const okBtn = this.makeEl('DIV', 'btn-usual-ok', {}, 'OK');
      this.regClickable(okBtn, () => {
        this.world.useSoulBerry();
        this.uiState.berryConfirmStep = 0;
      });
      pop.appendChild(okBtn);
      root.appendChild(pop);
    }

    // 2. Result Screen (#result_multi/...)
    if (url.includes('result_multi') || url.includes('result/')) {
      this.appendResultDom(root);
      return root;
    }

    // 3. Unclaimed Pending Screen (#quest/assist/unclaimed)
    if (url.includes('quest/assist/unclaimed')) {
      this.appendUnclaimedDom(root);
      return root;
    }

    // 4. Supporter & Deck Confirmation Screen (#quest/supporter_raid/...)
    if (url.includes('supporter_raid') || url.includes('supporter/')) {
      this.appendSupporterDom(root);
      return root;
    }

    // 5. Combat Screen (#raid_multi/...)
    if (/#(raid(_multi|_semi)?|battle)\/\d+/.test(url)) {
      this.appendCombatDom(root);
      return root;
    }

    // 6. Default: Raid Finder (#quest/assist)
    this.appendAssistFinderDom(root);
    return root;
  }

  private appendAssistFinderDom(root: MockElement): void {
    const assistRoot = root.appendChild(this.makeEl('DIV', 'cnt-quest-assist'));

    const searchTab = this.makeEl(
      'DIV',
      `btn-tabs${this.uiState.activeAssistTab === 'search' ? ' selected active' : ''}`,
      { id: 'tab-search', 'data-tab': 'search' },
      'Finder'
    );
    this.regClickable(searchTab, () => {
      this.uiState.activeAssistTab = 'search';
    });
    assistRoot.appendChild(searchTab);

    const multiTab = this.makeEl(
      'DIV',
      `btn-tabs${this.uiState.activeAssistTab === 'multi' ? ' selected active' : ''}`,
      { id: 'tab-multi', 'data-tab': 'multi' },
      'Joined'
    );
    this.regClickable(multiTab, () => {
      this.uiState.activeAssistTab = 'multi';
    });
    assistRoot.appendChild(multiTab);

    const cooldownMs = this.world.config.faults?.finderSlotDisableCooldownMs ?? 0;
    const isCooldownActive = cooldownMs > 0 && Date.now() < this.uiState.finderDisableUntilMs;

    const refreshBtn = this.makeEl(
      'DIV',
      `btn-search-refresh btn-finder-update${isCooldownActive ? ' disable' : ''}`,
      {},
      'Refresh'
    );
    this.regClickable(refreshBtn, () => {
      if (cooldownMs > 0 && Date.now() < this.uiState.finderDisableUntilMs) return;
      if (cooldownMs > 0) this.uiState.finderDisableUntilMs = Date.now() + cooldownMs;
      this.world.refreshFinderRooms();
    });
    assistRoot.appendChild(refreshBtn);

    // Preconfigured Finder slots (Slot 3 Akasha, Slot 4 PBHL)
    for (const s of [1, 2, 3, 4]) {
      const isActive = s === this.uiState.activeFinderSlot;
      const slotDisabled = !isActive && isCooldownActive;
      const slotBtn = this.makeEl(
        'DIV',
        `btn-search-switch slot${s}${isActive ? ' active selected' : ''}${slotDisabled ? ' disable' : ''}`,
        { 'data-slot': String(s) },
        `Slot ${s}`
      );
      this.regClickable(slotBtn, () => {
        if (cooldownMs > 0 && Date.now() < this.uiState.finderDisableUntilMs) return;
        this.uiState.activeFinderSlot = s;
        if (cooldownMs > 0) this.uiState.finderDisableUntilMs = Date.now() + cooldownMs;
      });
      assistRoot.appendChild(slotBtn);

      const disp = this.makeEl(
        'DIV',
        `prt-search-switch-display slot${s}${isActive ? ' active' : ''}`,
        { 'data-slot': String(s) }
      );
      const slotChapter = s === 3 ? '303251' : s === 4 ? '301061' : this.world.raidSpec.chapterId;
      const img = this.makeEl('IMG', 'img-quest', {
        src: `https://prd-game-a-granbluefantasy.akamaized.net/assets_en/img/sp/quest/assets/lobby/${slotChapter}_high.png`
      });
      disp.appendChild(img);
      assistRoot.appendChild(disp);
    }

    // Unclaimed badge if pending raids exist
    if (this.world.pendingRaids.length > 0) {
      const unclaimedBtn = this.makeEl('DIV', 'btn-unclaimed', { 'data-href': '#quest/assist/unclaimed' });
      unclaimedBtn.appendChild(this.makeEl('DIV', 'prt-badge', {}, String(this.world.pendingRaids.length)));
      this.regClickable(unclaimedBtn, () => {
        this.navigateToUrl('#quest/assist/unclaimed');
      });
      assistRoot.appendChild(unclaimedBtn);
    }

    // Search list cards (show Akasha cards if Finder is currently on Slot 3 while targeting PBHL)
    const searchList = this.makeEl('DIV', 'prt-search-list', { id: 'prt-search-list' });
    searchList.visible = this.uiState.activeAssistTab === 'search';
    const showingForeignSlot3ForPbhl =
      this.world.raidSpec.raidType === 'pbhl' && this.uiState.activeFinderSlot === 3 && cooldownMs > 0;
    const roomsToRender = showingForeignSlot3ForPbhl
      ? [
          {
            ...this.world.finderRooms[0],
            raidId: '99900001',
            questId: '303251',
            chapterId: '303251',
            bossName: 'Omen of the Broken Skies'
          }
        ]
      : this.world.finderRooms;

    for (const room of roomsToRender) {
      const card = this.makeEl('DIV', 'btn-multi-raid lis-raid', {
        'data-raid-id': room.raidId,
        'data-quest-id': room.questId,
        'data-chapter-id': room.chapterId
      });
      card.appendChild(this.makeEl('DIV', 'txt-quest-name', {}, room.bossName));
      const gauge = this.makeEl('DIV', 'prt-raid-gauge-inner', {
        style: `width: ${room.hpPct.toFixed(1)}%`
      });
      gauge.style.width = `${room.hpPct.toFixed(1)}%`;
      card.appendChild(gauge);
      card.appendChild(this.makeEl('DIV', 'prt-flees-in txt-member', {}, `${room.currentPlayers}/${room.maxPlayers}`));
      card.appendChild(this.makeEl('DIV', 'prt-timer', {}, '01:20:00'));

      this.regClickable(card, () => {
        const res = this.world.attemptJoinFinderRoom(room.raidId);
        if (res.ok) {
          this.uiState.supporterConfirmed = false;
          this.uiState.berryConfirmStep = 0;
          this.uiState.selectedSupporterAttr = this.world.archetype.element === 'Fire' ? '1' : '6';
        }
      });
      searchList.appendChild(card);
    }
    assistRoot.appendChild(searchList);

    // Lingering joined list (#prt-assist-multi)
    const multiList = this.makeEl('DIV', 'prt-assist-multi cnt-quest-multi', { id: 'prt-assist-multi' });
    multiList.visible = this.uiState.activeAssistTab === 'multi';
    for (const room of this.world.activeJoinedRaids) {
      const card = this.makeEl('DIV', 'btn-multi-raid lis-raid', {
        'data-raid-id': room.raidId,
        'data-quest-id': room.questId
      });
      card.appendChild(this.makeEl('DIV', 'txt-quest-name', {}, room.bossName));
      const gauge = this.makeEl('DIV', 'prt-raid-gauge-inner', { style: `width: ${room.hpPct.toFixed(1)}%` });
      gauge.style.width = `${room.hpPct.toFixed(1)}%`;
      card.appendChild(gauge);
      card.appendChild(this.makeEl('DIV', 'prt-member', {}, `${room.currentPlayers}/${room.maxPlayers}`));
      this.regClickable(card, () => {
        this.world.activeRoom = room;
        this.world.currentHash = `https://game.granbluefantasy.jp/#raid_multi/${room.raidId}`;
      });
      multiList.appendChild(card);
    }
    assistRoot.appendChild(multiList);
  }

  private appendUnclaimedDom(root: MockElement): void {
    const container = this.makeEl('DIV', 'cnt-quest-unclaimed', { id: 'prt-unclaimed-list' });
    const remainingPending = this.world.pendingRaids.filter(r => !r.pendingClaimed);
    if (remainingPending.length === 0) {
      container.appendChild(this.makeEl('DIV', 'txt-no-list', {}, 'No pending battles'));
      root.appendChild(container);
      return;
    }

    for (const r of remainingPending) {
      const card = this.makeEl('DIV', 'btn-multi-raid', {
        'data-raid-id': r.raidId,
        'data-href': `#result_multi/${r.raidId}`
      });
      card.appendChild(this.makeEl('DIV', 'txt-quest-name', {}, r.bossName));
      this.regClickable(card, () => {
        r.pendingClaimed = true;
        this.uiState.confirmingPendingRaidId = r.raidId;
        this.world.currentHash = `https://game.granbluefantasy.jp/#result_multi/${r.raidId}`;
        this.emitNetworkResponse('result_data.json', {
          raid_id: r.raidId,
          user_point: r.myHonors,
          drop_info: r.dropOutcome
        });
      });
      container.appendChild(card);
    }
    root.appendChild(container);
  }

  private appendSupporterDom(root: MockElement): void {
    const wrapper = root.appendChild(this.makeEl('DIV', 'cnt-quest-supporter'));

    // Attribute tabs
    for (const attr of ['1', '2', '3', '4', '5', '6', '0']) {
      const isSelected = this.uiState.selectedSupporterAttr === attr;
      const tab = this.makeEl(
        'DIV',
        `btn-type btn-attribute icon-supporter-type-${attr === '0' ? '7' : attr}${isSelected ? ' selected active' : ''}`,
        { 'data-type': attr, 'data-attribute': attr },
        attr
      );
      this.regClickable(tab, () => {
        this.uiState.selectedSupporterAttr = attr;
      });
      wrapper.appendChild(tab);
    }

    // Supporter cards for currently selected attribute tab
    const cardsContainer = this.makeEl('DIV', 'prt-supporter-attribute selected');
    const cards = this.world.supporterCardsByAttr[this.uiState.selectedSupporterAttr] || [];
    for (const c of cards) {
      const card = this.makeEl('DIV', 'lis-supporter btn-supporter', {}, c.text);
      card.appendChild(this.makeEl('DIV', 'prt-supporter-name', {}, c.label));
      this.regClickable(card, () => {
        this.uiState.supporterConfirmed = true;
        if (this.world.epRemaining <= 0) {
          this.uiState.berryConfirmStep = 1;
        }
      });
      cardsContainer.appendChild(card);
    }
    wrapper.appendChild(cardsContainer);

    // Party Deck Confirmation panel after supporter click
    if (this.uiState.supporterConfirmed) {
      const popDeck = this.makeEl('DIV', 'pop-deck prt-deck-select');

      // Set tabs (#js-deck-group-select)
      const setSelect = this.makeEl('DIV', '', { id: 'js-deck-group-select' });
      for (const sName of ['setA', 'setB', 'setExtra'] as const) {
        const isSel = this.uiState.selectedDeckSet === sName;
        const setBtn = this.makeEl('DIV', `btn-select-set${isSel ? ' selected' : ''}`, { 'data-set': sName }, sName);
        this.regClickable(setBtn, () => {
          this.uiState.selectedDeckSet = sName;
          const defaultGrp = sName === 'setA' ? 1 : 8;
          this.uiState.selectedDeckGroup = defaultGrp;
          this.world.verifyAndSelectDeck(sName, String(defaultGrp), this.uiState.selectedDeckIndex);
        });
        setSelect.appendChild(setBtn);
      }
      popDeck.appendChild(setSelect);

      // Group buttons (.prt-select-group)
      const grpContainer = this.makeEl('DIV', 'prt-select-group');
      for (let g = 1; g <= 18; g++) {
        const isSel = this.uiState.selectedDeckGroup === g;
        const grpBtn = this.makeEl('DIV', `btn-select-group${isSel ? ' selected' : ''}`, { 'data-id': String(g) }, String(g));
        this.regClickable(grpBtn, () => {
          this.uiState.selectedDeckGroup = g;
          this.world.verifyAndSelectDeck(this.uiState.selectedDeckSet, String(g), this.uiState.selectedDeckIndex);
        });
        grpContainer.appendChild(grpBtn);
      }
      popDeck.appendChild(grpContainer);

      // Deck Slider (.prt-deck-slider)
      const slider = this.makeEl('DIV', 'prt-deck-slider');
      const activePriority = this.uiState.selectedDeckGroup * 10 + (this.uiState.selectedDeckIndex + 1);
      const isTargetMatch = activePriority === this.world.archetype.deckPriority;
      const slideElementAttr = isTargetMatch
        ? this.world.archetype.element === 'Fire'
          ? '1'
          : '6'
        : '2';
      const activeSlide = this.makeEl('DIV', 'lis-deck flex-active-slide', {
        'data-index': String(this.uiState.selectedDeckIndex),
        'data-deck-id': String(activePriority),
        'data-deck-name': isTargetMatch ? this.world.archetype.deckName : 'WrongParty'
      });
      activeSlide.appendChild(this.makeEl('DIV', `ico-attribute-${slideElementAttr}`));
      activeSlide.appendChild(
        this.makeEl('IMG', 'img-leader', {
          alt: isTargetMatch ? this.world.archetype.leaderName : 'WrongLeader'
        })
      );
      activeSlide.appendChild(
        this.makeEl('IMG', 'img-my-summon', {
          alt: isTargetMatch ? this.world.archetype.summonName : 'WrongSummon'
        })
      );
      activeSlide.appendChild(
        this.makeEl('IMG', 'img-my-weapon', {
          alt: isTargetMatch ? this.world.archetype.weaponAlt : 'WrongWeapon'
        })
      );
      const npcNames = isTargetMatch ? this.world.archetype.frontlineNames.slice(1) : ['Alt1', 'Alt2', 'Alt3'];
      for (const nName of npcNames) {
        const lp = this.makeEl('DIV', 'lis-party');
        lp.appendChild(this.makeEl('IMG', 'img-party', { alt: nName }));
        activeSlide.appendChild(lp);
      }
      slider.appendChild(activeSlide);

      // Flex paging dots (0..5)
      const controlNav = this.makeEl('OL', 'flex-control-nav flex-control-paging');
      for (let idx = 0; idx < 6; idx++) {
        const li = this.makeEl('LI', '');
        const dot = this.makeEl('A', this.uiState.selectedDeckIndex === idx ? 'flex-active' : '', {
          'data-index': String(idx)
        });
        this.regClickable(dot, () => {
          this.uiState.selectedDeckIndex = idx;
          this.world.verifyAndSelectDeck(this.uiState.selectedDeckSet, String(this.uiState.selectedDeckGroup), idx);
        });
        li.appendChild(dot);
        controlNav.appendChild(li);
      }
      slider.appendChild(controlNav);

      const nextBtn = this.makeEl('A', 'flex-next');
      this.regClickable(nextBtn, () => {
        this.uiState.selectedDeckIndex = (this.uiState.selectedDeckIndex + 1) % 6;
        this.world.verifyAndSelectDeck(
          this.uiState.selectedDeckSet,
          String(this.uiState.selectedDeckGroup),
          this.uiState.selectedDeckIndex
        );
      });
      slider.appendChild(nextBtn);
      popDeck.appendChild(slider);

      // EP Soul Berry Use OR Quest Start OK
      if (this.uiState.berryConfirmStep === 1 || this.world.epRemaining <= 0) {
        const berryBtn = this.makeEl('DIV', 'btn-use-item btn-usual-use', {}, 'Use Soul Berry');
        this.regClickable(berryBtn, () => {
          if (this.world.config.faults?.autoBerry !== false) {
            this.uiState.berryConfirmStep = 2;
          }
        });
        popDeck.appendChild(berryBtn);
      } else {
        const startBtn = this.makeEl('DIV', 'btn-usual-ok se-quest-start', {}, 'OK');
        this.regClickable(startBtn, () => {
          if (this.world.activeRoom) return;
          const res = this.world.startSelectedRaid();
          if (res.started && res.startPayload) {
            this.emitNetworkResponse('start.json', res.startPayload);
          }
        });
        popDeck.appendChild(startBtn);
      }

      const cancelBtn = this.makeEl('DIV', 'prt-btn-deck');
      const cancelInner = this.makeEl('DIV', 'btn-usual-cancel', {}, 'Cancel');
      this.regClickable(cancelInner, () => {
        this.uiState.supporterConfirmed = false;
      });
      cancelBtn.appendChild(cancelInner);
      popDeck.appendChild(cancelBtn);

      wrapper.appendChild(popDeck);
    }
  }

  private appendCombatDom(root: MockElement): void {
    const room = this.world.activeRoom;
    const cnt = root.appendChild(this.makeEl('DIV', 'cnt-raid'));

    if (!room) return;

    // Party wipe / cheer banner
    if (room.partyDead) {
      const revival = this.makeEl('DIV', 'pop-cheer pop-revival prt-defeat-info', {}, 'Your party has been defeated.');
      const cheerBtn = this.makeEl('DIV', 'btn-cheer', {}, 'Cheer');
      this.regClickable(cheerBtn, () => {
        this.world.cheerWipedParty();
        this.emitNetworkResponse('cheer.json', { status: 1, cheer_compleate: 1 });
      });
      revival.appendChild(cheerBtn);
      cnt.appendChild(revival);
    }

    // Attack button (.btn-attack-start.display-on)
    const canAttack = !room.hasEnded && !room.partyDead && this.uiState.openDrawerChar === null;
    const atkCls = `btn-attack-start${canAttack ? ' display-on' : ' display-off'}`;
    const atkBtn = this.makeEl('DIV', atkCls, {}, 'Attack');
    this.regClickable(atkBtn, () => {
      const res = this.world.executeAttack();
      if (res.ok && !res.networkDropped) {
        this.emitNetworkResponse('normal_attack_result.json', res.payload);
      }
    });
    cnt.appendChild(atkBtn);

    // Quick Summon button
    const qsReady = room.summonAvailable && !room.hasEnded && !room.partyDead;
    const qsCls = `btn-quick-summon ${qsReady ? 'qs-ready btn-summon-available' : 'btn-summon-unavailable'}`;
    const qsBtn = this.makeEl('DIV', qsCls, { id: 'js-btn-quick-summon' }, 'Quick Summon');
    this.regClickable(qsBtn, () => {
      const res = this.world.castQuickCall();
      if (res.lockoutError) {
        this.uiState.lockoutPopupMessage = res.payload?.popup?.body || 'Turn processing.';
        return;
      }
      if (res.ok && !res.networkDropped) {
        this.emitNetworkResponse('summon_result.json', res.payload);
      }
    });
    cnt.appendChild(qsBtn);

    // Character portraits (.prt-member)
    const prtMember = this.makeEl('DIV', 'prt-member');
    for (const slot of [1, 2, 3, 4] as const) {
      const cState = this.world.characters[slot];
      const pos = slot - 1;
      const charBtn = this.makeEl(
        'DIV',
        `btn-command-character lis-character${pos}`,
        { pos: String(pos), alt: cState.name },
        cState.name
      );
      this.regClickable(charBtn, () => {
        this.uiState.openDrawerChar = slot;
      });
      prtMember.appendChild(charBtn);
    }
    cnt.appendChild(prtMember);

    // Character command drawers & skill buttons
    for (const slot of [1, 2, 3, 4] as const) {
      const cState = this.world.characters[slot];
      const drawerVisible = this.uiState.openDrawerChar === null || this.uiState.openDrawerChar === slot;
      const drawer = this.makeEl(
        'DIV',
        `prt-command-chara chara${slot}${this.uiState.openDrawerChar === slot ? ' display-on' : ''}`
      );
      drawer.visible = drawerVisible;
      const abList = this.makeEl('DIV', 'prt-ability-list');
      for (const sNum of [1, 2, 3, 4] as const) {
        const sk = cState.skills[sNum];
        const unavailCls = !sk.available || sk.recast > 0 ? ' btn-ability-unavailable' : ' btn-ability-available';
        const skEl = this.makeEl(
          'DIV',
          `lis-ability ability-character-num-${slot}-${sNum}${unavailCls}`,
          {
            pos: String(sNum - 1),
            'ability-recast': String(sk.recast),
            'ability-id': `${slot}0${sNum}`,
            title: sk.name
          },
          sk.name
        );
        this.regClickable(skEl, () => {
          if (sk.needsTarget) {
            this.uiState.targetingSkill = { character: slot, skill: sNum };
            return;
          }
          const res = this.world.castSkill(slot, sNum);
          if (res.lockoutError) {
            this.uiState.lockoutPopupMessage = res.payload?.popup?.body || 'Previous turn is still processing.';
            return;
          }
          if (res.ok && !res.networkDropped) {
            this.emitNetworkResponse('ability_result.json', res.payload);
          }
        });
        abList.appendChild(skEl);
      }
      drawer.appendChild(abList);
      cnt.appendChild(drawer);
    }

    // Drawer back button
    if (this.uiState.openDrawerChar !== null) {
      const backBtn = this.makeEl('DIV', 'btn-command-back display-on', {}, 'Back');
      this.regClickable(backBtn, () => {
        this.uiState.openDrawerChar = null;
      });
      cnt.appendChild(backBtn);
    }

    // Targeted skill popup modal (e.g. C4S3 -> C1)
    if (this.uiState.targetingSkill) {
      const { character, skill } = this.uiState.targetingSkill;
      const pop = this.makeEl('DIV', 'pop-usual pop-select-member pop-target pop-show', {}, 'Select an ally');
      for (const targetSlot of [1, 2, 3, 4] as const) {
        const tIdx = targetSlot - 1;
        const targetBtn = this.makeEl(
          'DIV',
          `btn-command-character lis-character${tIdx}`,
          { pos: String(tIdx) },
          this.world.characters[targetSlot].name
        );
        this.regClickable(targetBtn, () => {
          this.uiState.targetingSkill = null;
          const res = this.world.castSkill(character, skill, targetSlot);
          if (res.lockoutError) {
            this.uiState.lockoutPopupMessage = res.payload?.popup?.body || 'Previous turn is still processing.';
            return;
          }
          if (res.ok && !res.networkDropped) {
            this.emitNetworkResponse('ability_result.json', res.payload);
          }
        });
        pop.appendChild(targetBtn);
      }
      cnt.appendChild(pop);
    }
  }

  private appendResultDom(root: MockElement): void {
    const targetRaidId = this.uiState.confirmingPendingRaidId || this.world.activeRoom?.raidId;
    const room =
      this.world.pendingRaids.find(r => r.raidId === targetRaidId) ||
      this.world.activeRoom;

    const pop = this.makeEl('DIV', 'pop-raid-result cnt-result', {}, 'EXP & Rewards gained');
    pop.appendChild(this.makeEl('DIV', 'prt-result-head', {}, 'Battle Results'));

    if (room?.dropOutcome) {
      const itemList = this.makeEl('DIV', 'prt-item-list');
      if (room.dropOutcome.goldBar) {
        const slot = this.makeEl('DIV', 'lis-treasure-box', { 'data-item-id': '20004', 'data-key': '17_20004' });
        slot.appendChild(this.makeEl('IMG', 'img-item', { alt: 'Gold Bar', title: 'Gold Bar', src: 'item/evolution/20004.jpg' }));
        itemList.appendChild(slot);
      }
      if (room.dropOutcome.eternitySand) {
        const slot = this.makeEl('DIV', 'lis-treasure-box', { 'data-item-id': '215', 'data-key': '10_215' });
        slot.appendChild(this.makeEl('IMG', 'img-item', { alt: 'Eternity Sand', title: 'Eternity Sand', src: 'item/article/215.jpg' }));
        itemList.appendChild(slot);
      }
      if (room.dropOutcome.blueChest) {
        const blue = this.makeEl('DIV', 'prt-treasure-blue txt-blue-chest prt-box-special', {}, 'Blue Chest');
        blue.appendChild(this.makeEl('IMG', '', { src: 'chest/blue_chest.png', alt: 'Blue Chest' }));
        itemList.appendChild(blue);
      }
      pop.appendChild(itemList);
    }

    const okBtn = this.makeEl('DIV', 'btn-usual-ok btn-result-close', {}, 'OK');
    this.regClickable(okBtn, () => {
      if (this.uiState.confirmingPendingRaidId) {
        const idx = this.world.pendingRaids.findIndex(r => r.raidId === this.uiState.confirmingPendingRaidId);
        if (idx >= 0) {
          this.world.pendingRaids.splice(idx, 1);
        }
        return;
      }
      this.world.currentHash = 'https://game.granbluefantasy.jp/#quest/assist';
    });
    pop.appendChild(okBtn);
    root.appendChild(pop);
  }

  private clickAtCoordinates(x: number, y: number): void {
    this.buildTree();
    let best: MockElement | null = null;
    let bestDist = Infinity;

    for (const el of this.clickableElements) {
      if (el.offsetParent === null) continue;
      const b = el.box;
      if (x >= b.x - 14 && x <= b.x + b.width + 14 && y >= b.y - 14 && y <= b.y + b.height + 14) {
        const cx = b.x + b.width / 2;
        const cy = b.y + b.height / 2;
        const dist = Math.hypot(x - cx, y - cy);
        if (dist < bestDist) {
          bestDist = dist;
          best = el;
        }
      }
    }

    best?.click();
  }

  private unwrapEvaluateArg(arg: any): any {
    if (arg && typeof arg === 'object' && typeof arg.__getMockEl === 'function') {
      return arg.__getMockEl();
    }
    return arg;
  }

  private makeElementHandle(selector: string, initialEl: MockElement, matchIndex = 0): any {
    const adapter = this;
    const resolveEl = () => adapter.buildTree().querySelectorAll(selector)[matchIndex] || initialEl;
    return {
      __getMockEl: resolveEl,
      boundingBox: async () => {
        const liveEl = resolveEl();
        return liveEl.offsetParent !== null ? { ...liveEl.box } : null;
      },
      evaluate: async (fn: any, ...args: any[]) => {
        const liveEl = resolveEl();
        const unwrapped = args.map(a => adapter.unwrapEvaluateArg(a));
        return typeof fn === 'function' ? fn(liveEl, ...unwrapped) : null;
      },
      click: async () => {
        const liveEl = resolveEl();
        liveEl.click();
      }
    };
  }

  private createPageProxy(): Page {
    const adapter = this;
    const proxy = {
      url: () => adapter.world.currentHash,
      viewport: () => ({ ...adapter.viewportState }),
      setViewport: async (vp: any) => {
        if (vp) adapter.viewportState = { ...adapter.viewportState, ...vp };
      },
      goto: async (url: string) => {
        adapter.navigateToUrl(url);
        return null;
      },
      screenshot: async () => Buffer.alloc(0),
      on: (event: string, fn: (...args: any[]) => void) => {
        if (!adapter.listeners.has(event)) adapter.listeners.set(event, new Set());
        adapter.listeners.get(event)!.add(fn);
      },
      off: (event: string, fn: (...args: any[]) => void) => {
        adapter.listeners.get(event)?.delete(fn);
      },
      removeListener: (event: string, fn: (...args: any[]) => void) => {
        adapter.listeners.get(event)?.delete(fn);
      },
      evaluate: async (fn: any, ...args: any[]) => {
        if (typeof fn !== 'function') return null;
        const unwrapped = args.map(a => adapter.unwrapEvaluateArg(a));
        return fn(...unwrapped);
      },
      $: async (selector: string) => {
        const el = adapter.buildTree().querySelector(selector);
        return el ? adapter.makeElementHandle(selector, el, 0) : null;
      },
      $$: async (selector: string) => {
        const els = adapter.buildTree().querySelectorAll(selector);
        return els.map((el, idx) => adapter.makeElementHandle(selector, el, idx));
      },
      waitForSelector: async (selector: string, opts?: { visible?: boolean; timeout?: number }) => {
        const timeout = Math.min(opts?.timeout ?? 1500, 1200);
        const start = Date.now();
        while (Date.now() - start <= timeout) {
          const matched = adapter.buildTree().querySelectorAll(selector);
          const matchIdx = opts?.visible ? matched.findIndex(m => m.offsetParent !== null) : 0;
          if (matchIdx >= 0 && matched[matchIdx]) {
            return adapter.makeElementHandle(selector, matched[matchIdx], matchIdx);
          }
          await new Promise(r => setTimeout(r, 10));
        }
        throw new Error(`MockGbfPageAdapter.waitForSelector timed out: ${selector}`);
      },
      waitForFunction: async (fn: any, opts?: any, ...args: any[]) => {
        const timeout = Math.min(typeof opts?.timeout === 'number' ? opts.timeout : 1200, 1200);
        const start = Date.now();
        while (Date.now() - start <= timeout) {
          const unwrapped = args.map(a => adapter.unwrapEvaluateArg(a));
          const val = typeof fn === 'function' ? await fn(...unwrapped) : Boolean(fn);
          if (val) return val;
          await new Promise(r => setTimeout(r, 10));
        }
        throw new Error('MockGbfPageAdapter.waitForFunction timed out');
      },
      waitForNavigation: async () => null,
      touchscreen: {
        tap: async (x: number, y: number) => {
          adapter.clickAtCoordinates(x, y);
        }
      },
      mouse: {
        click: async (x: number, y: number) => {
          adapter.clickAtCoordinates(x, y);
        },
        move: async () => {},
        down: async () => {},
        up: async () => {}
      },
      keyboard: {
        press: async () => {}
      }
    };

    return proxy as unknown as Page;
  }
}
