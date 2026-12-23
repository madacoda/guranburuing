// src/auth/browser-profile.ts
import os from 'os';
import { Browser, Page } from 'puppeteer-core';
import { config } from '../config.js';

export type BrowserProfileId = 'chrome-pc' | 's24-ultra';

export interface UserAgentBrandVersion {
  brand: string;
  version: string;
}

export interface BrowserUserAgentMetadata {
  brands: UserAgentBrandVersion[];
  fullVersionList: UserAgentBrandVersion[];
  fullVersion: string;
  platform: string;
  platformVersion: string;
  architecture: string;
  model: string;
  mobile: boolean;
  bitness: string;
  wow64: boolean;
}

export interface BrowserViewportProfile {
  width: number;
  height: number;
  deviceScaleFactor: number;
  isMobile: boolean;
  hasTouch: boolean;
}

export interface ResolvedBrowserProfile {
  id: BrowserProfileId;
  label: string;
  chromeMajor: string;
  chromeFullVersion: string;
  userAgent: string;
  acceptLanguage: string;
  navigatorPlatform: string;
  maxTouchPoints: number;
  userAgentMetadata: BrowserUserAgentMetadata;
  viewport: BrowserViewportProfile;
}

const DEFAULT_CHROME_VERSION = '134.0.6998.165';

const PROFILE_ALIASES: Record<string, BrowserProfileId> = {
  'chrome-pc': 'chrome-pc',
  'chrome_pc': 'chrome-pc',
  'pc': 'chrome-pc',
  'desktop': 'chrome-pc',
  'chrome': 'chrome-pc',
  'windows': 'chrome-pc',
  'win': 'chrome-pc',
  'win11': 'chrome-pc',
  's24-ultra': 's24-ultra',
  's24_ultra': 's24-ultra',
  's24ultra': 's24-ultra',
  'samsung-s24-ultra': 's24-ultra',
  'galaxy-s24-ultra': 's24-ultra',
  's24u': 's24-ultra',
  's24': 's24-ultra',
  'samsung': 's24-ultra',
  'sm-s928b': 's24-ultra',
  'mobile': 's24-ultra',
  'phone': 's24-ultra',
  'android': 's24-ultra'
};

/**
 * Normalizes any profile name or alias into a canonical BrowserProfileId.
 */
export function normalizeBrowserProfileId(raw?: string | null): BrowserProfileId {
  const key = (raw || '').trim().toLowerCase();
  if (key && PROFILE_ALIASES[key]) {
    return PROFILE_ALIASES[key];
  }
  const envRaw = (process.env.BROWSER_PROFILE || process.env.USER_AGENT_PROFILE || config.BROWSER_PROFILE || 'chrome-pc')
    .trim()
    .toLowerCase();
  return PROFILE_ALIASES[envRaw] || 'chrome-pc';
}

/**
 * Parses `browser.version()` (e.g. "HeadlessChrome/159.0.8154.108" or "Chrome/134.0.6998.165")
 * into clean Chromium major and full version strings without ever leaking HeadlessChrome.
 */
export function parseChromeVersion(rawVersion?: string | null): { major: string; fullVersion: string } {
  const src = (rawVersion || '').trim();
  const match = src.match(/(?:Headless)?Chrome\/(\d+)\.(\d+)\.(\d+)\.(\d+)/i) || src.match(/(\d+)\.(\d+)\.(\d+)\.(\d+)/);
  if (match) {
    return {
      major: match[1],
      fullVersion: `${match[1]}.${match[2]}.${match[3]}.${match[4]}`
    };
  }
  const majorOnly = src.match(/(\d{2,3})/);
  if (majorOnly) {
    return {
      major: majorOnly[1],
      fullVersion: `${majorOnly[1]}.0.0.0`
    };
  }
  return {
    major: DEFAULT_CHROME_VERSION.split('.')[0],
    fullVersion: DEFAULT_CHROME_VERSION
  };
}

/**
 * Resolves the Windows Sec-CH-UA-Platform-Version string matching real Chrome on Windows 10/11.
 */
function resolveWindowsPlatformVersion(): string {
  if (process.platform === 'win32') {
    const rel = os.release(); // e.g. "10.0.26200" (Windows 11 24H2/25H2)
    const parts = rel.split('.');
    const build = parseInt(parts[2] || '0', 10);
    if (build >= 26100) return '19.0.0';
    if (build >= 22621) return '15.0.0';
    if (build >= 22000) return '14.0.0';
    return '10.0.0';
  }
  // When running on Linux VPS impersonating a Windows 11 PC
  return '19.0.0';
}

/**
 * Builds a fully self-consistent User-Agent, Client Hints (Sec-CH-UA*), platform, and viewport
 * definition for either:
 * - `chrome-pc`: Google Chrome on Windows 11 x64 desktop (matching host Chromium version)
 * - `s24-ultra`: Google Chrome on Samsung Galaxy S24 Ultra (SM-S928B, Android 15 / One UI 7)
 */
export function buildBrowserProfile(options: {
  profile?: string | null;
  rawChromeVersion?: string | null;
  isProduction?: boolean;
  viewportWidth?: number;
  viewportHeight?: number;
  acceptLanguage?: string;
} = {}): ResolvedBrowserProfile {
  const id = normalizeBrowserProfileId(options.profile);
  const { major, fullVersion } = parseChromeVersion(options.rawChromeVersion);
  const isProd = options.isProduction ?? config.isProduction;
  const acceptLanguage = options.acceptLanguage || 'en-US,en;q=0.9';

  const brands: UserAgentBrandVersion[] = [
    { brand: 'Google Chrome', version: major },
    { brand: 'Chromium', version: major },
    { brand: 'Not:A-Brand', version: '24' }
  ];

  const fullVersionList: UserAgentBrandVersion[] = [
    { brand: 'Google Chrome', version: fullVersion },
    { brand: 'Chromium', version: fullVersion },
    { brand: 'Not:A-Brand', version: '24.0.0.0' }
  ];

  if (id === 's24-ultra') {
    // Samsung Galaxy S24 Ultra (SM-S928B) — Chrome for Android (UA-Reduction compliant)
    // Modern Chrome on Android sends "Linux; Android 10; K" in the reduced UA string and exposes
    // exact device model ("SM-S928B") and OS version ("15.0.0") via Sec-CH-UA Client Hints.
    const width = isProd ? (options.viewportWidth || config.VIEWPORT_WIDTH || 360) : 412;
    const height = isProd ? (options.viewportHeight || config.VIEWPORT_HEIGHT || 720) : 915;

    return {
      id: 's24-ultra',
      label: 'Samsung Galaxy S24 Ultra (SM-S928B, Android 15 Chrome)',
      chromeMajor: major,
      chromeFullVersion: fullVersion,
      userAgent: `Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Mobile Safari/537.36`,
      acceptLanguage,
      navigatorPlatform: 'Linux armv81',
      maxTouchPoints: 5,
      userAgentMetadata: {
        brands,
        fullVersionList,
        fullVersion,
        platform: 'Android',
        platformVersion: '15.0.0',
        architecture: '',
        model: 'SM-S928B',
        mobile: true,
        bitness: '',
        wow64: false
      },
      viewport: {
        width,
        height,
        deviceScaleFactor: isProd ? 1 : 3,
        isMobile: true,
        hasTouch: true
      }
    };
  }

  // Default: `chrome-pc` — Google Chrome on Windows 11 x64 desktop (matching this PC)
  const width = options.viewportWidth || config.VIEWPORT_WIDTH || (isProd ? 360 : 480);
  const height = options.viewportHeight || config.VIEWPORT_HEIGHT || (isProd ? 720 : 960);

  return {
    id: 'chrome-pc',
    label: 'Google Chrome Desktop (Windows 11 x64)',
    chromeMajor: major,
    chromeFullVersion: fullVersion,
    userAgent: `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`,
    acceptLanguage,
    navigatorPlatform: 'Win32',
    maxTouchPoints: 0,
    userAgentMetadata: {
      brands,
      fullVersionList,
      fullVersion,
      platform: 'Windows',
      platformVersion: resolveWindowsPlatformVersion(),
      architecture: 'x86',
      model: '',
      mobile: false,
      bitness: '64',
      wow64: false
    },
    viewport: {
      width,
      height,
      deviceScaleFactor: 1,
      isMobile: false,
      hasTouch: false
    }
  };
}

/**
 * Returns the browser profile already attached to a Page (if any), or builds one from config.
 */
export function getAppliedBrowserProfile(page?: Page | null): ResolvedBrowserProfile {
  const cached = (page as any)?.__gbfBrowserProfile as ResolvedBrowserProfile | undefined;
  if (cached) return cached;
  return buildBrowserProfile();
}

/**
 * Applies the resolved User-Agent, Sec-CH-UA Client Hints (`userAgentMetadata`), `navigator.platform`,
 * touch emulation, and matching viewport directly on a Puppeteer Page via CDP `Emulation` APIs.
 */
export async function applyBrowserDeviceProfile(
  page: Page,
  options: {
    profile?: string | null;
    browser?: Browser | null;
    rawChromeVersion?: string | null;
    applyViewport?: boolean;
    quiet?: boolean;
  } = {}
): Promise<ResolvedBrowserProfile> {
  let rawChromeVersion = options.rawChromeVersion || undefined;
  if (!rawChromeVersion && options.browser && typeof options.browser.version === 'function') {
    rawChromeVersion = await options.browser.version().catch(() => undefined);
  }
  if (!rawChromeVersion && typeof page.browser === 'function') {
    try {
      const b = page.browser();
      if (b && typeof b.version === 'function') {
        rawChromeVersion = await b.version().catch(() => undefined);
      }
    } catch {}
  }

  const resolved = buildBrowserProfile({
    profile: options.profile,
    rawChromeVersion
  });

  (page as any).__gbfBrowserProfile = resolved;

  // 1. Apply full CDP Emulation.setUserAgentOverride (HTTP User-Agent + Sec-CH-UA* + navigator.userAgentData + navigator.platform)
  let cdpOverrideApplied = false;
  const client = typeof (page as any)._client === 'function' ? (page as any)._client() : null;
  try {
    if (client && typeof client.send === 'function') {
      await client.send('Emulation.setUserAgentOverride', {
        userAgent: resolved.userAgent,
        acceptLanguage: resolved.acceptLanguage,
        platform: resolved.navigatorPlatform,
        userAgentMetadata: resolved.userAgentMetadata
      });
      cdpOverrideApplied = true;
    }
  } catch {
    cdpOverrideApplied = false;
  }

  // Fallback for pages without raw `_client()` (e.g. Puppeteer v24+ public API or mock adapters)
  if (!cdpOverrideApplied && typeof page.setUserAgent === 'function') {
    await (page.setUserAgent as any)(resolved.userAgent, resolved.userAgentMetadata).catch(() =>
      page.setUserAgent(resolved.userAgent).catch(() => null)
    );
  }

  // 2. Apply matching viewport (consistent isMobile / hasTouch / deviceScaleFactor)
  if (options.applyViewport !== false && typeof page.setViewport === 'function') {
    await page.setViewport(resolved.viewport).catch(() => null);
  }

  // 3. Apply Touch Emulation AFTER setViewport so Puppeteer's internal setViewport call does not reset maxTouchPoints to 1
  if (client && typeof client.send === 'function') {
    await client.send('Emulation.setTouchEmulationEnabled', {
      enabled: resolved.viewport.hasTouch,
      maxTouchPoints: resolved.maxTouchPoints
    }).catch(() => null);
  }

  if (!options.quiet) {
    console.log(
      `[BrowserProfile] Active: ${resolved.id} (${resolved.label} | Chrome ${resolved.chromeFullVersion} | ${resolved.viewport.width}x${resolved.viewport.height}@${resolved.viewport.deviceScaleFactor}x | mobile=${resolved.viewport.isMobile})`
    );
  }

  return resolved;
}
