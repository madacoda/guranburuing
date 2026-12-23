import { execFileSync, spawn } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import puppeteer, { Browser, Page } from 'puppeteer-core';

export const DEFAULT_SHOPEE_PORT = Number(process.env.SHOPEE_CDP_PORT) || 9240;
export const DEFAULT_SHOPEE_PROFILE_DIR =
  process.env.SHOPEE_PROFILE_DIR || path.join(os.homedir(), '.shopee-chrome-profile');
export const SHOPEE_BASE_URL = 'https://shopee.co.id/';

export interface ShopeeAuthStatus {
  loggedIn: boolean;
  userId?: number | string;
  username?: string;
  needsVerification: boolean;
  currentUrl: string;
}

export interface ShopeeBrowserConnection {
  browser: Browser;
  page: Page;
  port: number;
  profileDir: string;
}

export function ensureShopeeDataDir(): string {
  const dataDir = path.resolve(process.cwd(), 'shopee', 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  return dataDir;
}

export function findChromeExecutable(): string {
  const envPath = process.env.CHROME_PATH?.trim();
  if (envPath && fs.existsSync(envPath)) {
    return envPath;
  }

  const candidates: string[] = [];
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || '';
    candidates.push(
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
      ...(localAppData ? [path.join(localAppData, 'Google', 'Chrome', 'Application', 'chrome.exe')] : []),
    );
  } else if (process.platform === 'darwin') {
    candidates.push('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
  } else {
    candidates.push(
      '/usr/bin/google-chrome',
      '/usr/bin/google-chrome-stable',
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser',
    );
  }

  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) {
      return candidate;
    }
  }

  throw new Error(
    'Google Chrome executable not found. Set CHROME_PATH environment variable to your Chrome binary.',
  );
}

async function fetchDebuggerWsUrl(port: number): Promise<string | null> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/json/version`, {
      signal: AbortSignal.timeout(1500),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { webSocketDebuggerUrl?: string };
    return data?.webSocketDebuggerUrl || null;
  } catch {
    return null;
  }
}

function cleanStaleProfileLocks(profileDir: string): void {
  const lockNames = ['SingletonLock', 'SingletonCookie', 'SingletonSocket', 'lockfile'];
  for (const name of lockNames) {
    const target = path.join(profileDir, name);
    try {
      if (fs.existsSync(target)) {
        fs.rmSync(target, { force: true });
      }
    } catch {
      // Ignore if held by an active process
    }
  }
}

export async function launchOrConnectShopeeBrowser(options?: {
  port?: number;
  profileDir?: string;
}): Promise<ShopeeBrowserConnection> {
  const port = options?.port || DEFAULT_SHOPEE_PORT;
  const profileDir = path.resolve(options?.profileDir || DEFAULT_SHOPEE_PROFILE_DIR);

  let wsEndpoint = await fetchDebuggerWsUrl(port);

  if (!wsEndpoint) {
    fs.mkdirSync(profileDir, { recursive: true });
    cleanStaleProfileLocks(profileDir);

    const chromeExe = findChromeExecutable();
    const args = [
      `--remote-debugging-port=${port}`,
      '--remote-allow-origins=*',
      `--user-data-dir=${profileDir}`,
      '--profile-directory=Default',
      '--no-first-run',
      '--no-default-browser-check',
      '--window-size=1440,960',
      SHOPEE_BASE_URL,
    ];

    if (process.platform === 'win32') {
      const quotedArgs = args.map((arg) => {
        if (arg.startsWith('--user-data-dir=')) {
          const dirPart = arg.slice('--user-data-dir='.length);
          return `--user-data-dir="${dirPart}"`;
        }
        return /[\s"]/.test(arg) ? `"${arg}"` : arg;
      });
      const fullCmdLine = `"${chromeExe}" ${quotedArgs.join(' ')}`;
      execFileSync(
        'powershell',
        [
          '-NoProfile',
          '-ExecutionPolicy',
          'Bypass',
          '-Command',
          'Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $env:SHOPEE_CHROME_CMD } | Out-Null',
        ],
        {
          stdio: 'ignore',
          env: {
            ...process.env,
            SHOPEE_CHROME_CMD: fullCmdLine,
          },
        },
      );
    } else {
      const child = spawn(chromeExe, args, {
        detached: true,
        stdio: 'ignore',
        windowsHide: false,
      });
      child.unref();
    }

    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 400));
      wsEndpoint = await fetchDebuggerWsUrl(port);
      if (wsEndpoint) break;
    }

    if (!wsEndpoint) {
      throw new Error(
        `Chrome launched for Shopee on port ${port} (${profileDir}), but CDP endpoint did not respond within 15s.`,
      );
    }
  }

  const browser = await puppeteer.connect({
    browserWSEndpoint: wsEndpoint,
    defaultViewport: null,
    protocolTimeout: 20000,
    targetFilter: (target) => {
      if (target.type() === 'browser_ui' || target.url().startsWith('chrome://')) {
        return false;
      }
      return true;
    },
  });

  const targets = browser.targets();
  const pageTargets = targets.filter((t) => t.type() === 'page');

  let page: Page | null = null;
  const shopeeTarget = pageTargets.find((t) => t.url().includes('shopee.co.id'));
  if (shopeeTarget) {
    page = await shopeeTarget.page().catch(() => null);
  }

  if (!page) {
    const blankTarget = pageTargets.find((t) => {
      const url = t.url();
      return url === 'about:blank' || url === '' || url === 'chrome://newtab/';
    });
    if (blankTarget) {
      page = await blankTarget.page().catch(() => null);
    }
  }

  if (!page) {
    page = await browser.newPage();
  }

  return { browser, page, port, profileDir };
}

/**
 * Checks whether Shopee is presenting a verification/CAPTCHA gate without interacting with it.
 */
export async function detectVerificationGate(page: Page): Promise<boolean> {
  const url = page.url().toLowerCase();
  if (
    url.includes('/verify/') ||
    url.includes('captcha') ||
    url.includes('/security-check') ||
    url.includes('anti-bot')
  ) {
    return true;
  }

  try {
    return await page.evaluate(() => {
      const bodyText = (document.body?.innerText || '').toLowerCase();
      const hasChallengeText =
        bodyText.includes('verify to continue') ||
        bodyText.includes('verifikasi untuk melanjutkan') ||
        bodyText.includes('geser untuk melengkapi') ||
        bodyText.includes('slide to complete') ||
        bodyText.includes('traffic anomaly');

      const selectors = [
        '#captcha-container',
        'iframe[src*="captcha" i]',
        'iframe[src*="verify" i]',
        '[id*="captcha" i]',
        '[class*="captcha" i]',
      ];
      const hasChallengeEl = selectors.some((sel) =>
        Array.from(document.querySelectorAll(sel)).some((el) => {
          if (el.closest('.grecaptcha-badge') || el.classList.contains('grecaptcha-badge')) {
            return false;
          }
          const rect = el.getBoundingClientRect();
          const style = window.getComputedStyle(el);
          return (
            rect.width > 40 &&
            rect.height > 40 &&
            style.display !== 'none' &&
            style.visibility !== 'hidden' &&
            Number(style.opacity || '1') > 0
          );
        }),
      );
      return hasChallengeText || hasChallengeEl;
    });
  } catch {
    return false;
  }
}

export async function checkShopeeLogin(page: Page): Promise<ShopeeAuthStatus> {
  const currentUrl = page.url();
  const needsVerification = await detectVerificationGate(page);

  let spcUValue = '';
  try {
    const cookies = await page.cookies(SHOPEE_BASE_URL);
    const spcU = cookies.find((c) => c.name === 'SPC_U');
    spcUValue = spcU?.value?.trim() || '';
  } catch {
    spcUValue = '';
  }

  const hasCookieUser = Boolean(spcUValue && spcUValue !== '-' && spcUValue !== '0');

  let userId: number | string | undefined = hasCookieUser ? spcUValue : undefined;
  let username: string | undefined;
  let apiLoggedIn = false;

  if (currentUrl.includes('shopee.co.id')) {
    try {
      const accountInfo = await page.evaluate(async () => {
        try {
          const res = await fetch('/api/v4/account/basic/get_account_info', {
            credentials: 'include',
          });
          if (!res.ok) return null;
          return (await res.json()) as {
            error?: number;
            data?: { userid?: number; username?: string };
          };
        } catch {
          return null;
        }
      });

      if (accountInfo && accountInfo.data && accountInfo.data.userid) {
        apiLoggedIn = true;
        userId = accountInfo.data.userid;
        username = accountInfo.data.username || undefined;
      }
    } catch {
      // Ignore evaluation errors during navigation transitions
    }
  }

  return {
    loggedIn: apiLoggedIn || hasCookieUser,
    userId,
    username,
    needsVerification,
    currentUrl,
  };
}
