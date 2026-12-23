import type { Browser, Page, Target } from 'puppeteer-core';
import {
  checkShopeeLogin,
  DEFAULT_SHOPEE_PORT,
  detectVerificationGate,
  launchOrConnectShopeeBrowser,
  SHOPEE_BASE_URL,
} from './cdp.js';

interface LoginCliArgs {
  port: number;
  checkOnly: boolean;
  noClick: boolean;
  noWait: boolean;
  waitSeconds: number;
  help: boolean;
}

function parseArgs(argv: string[]): LoginCliArgs {
  const parsed: LoginCliArgs = {
    port: DEFAULT_SHOPEE_PORT,
    checkOnly: false,
    noClick: false,
    noWait: false,
    waitSeconds: 180,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      parsed.help = true;
    } else if (arg === '--check') {
      parsed.checkOnly = true;
    } else if (arg === '--no-click') {
      parsed.noClick = true;
    } else if (arg === '--no-wait') {
      parsed.noWait = true;
    } else if (arg === '--port' && argv[i + 1]) {
      parsed.port = Number(argv[++i]) || DEFAULT_SHOPEE_PORT;
    } else if (arg === '--wait' && argv[i + 1]) {
      const val = Number(argv[++i]);
      if (Number.isFinite(val) && val > 0) {
        parsed.waitSeconds = val;
      }
    }
  }

  return parsed;
}

function printUsage(): void {
  console.log(`
Shopee Indonesia Google Login Helper

Usage:
  bun shopee/login.ts [options]

Options:
  --port <number>   CDP port for isolated Shopee Chrome (default: ${DEFAULT_SHOPEE_PORT})
  --check           Check current login status and exit (0 = logged in, 1 = not logged in)
  --no-click        Open /buyer/login without automatically clicking the Google button
  --no-wait         Trigger login page/Google button and exit while keeping Chrome open
  --wait <seconds>  Poll for login completion up to N seconds (default: 180)
  --help, -h        Show this help message
`.trim());
}

async function clickGoogleLoginButton(page: Page): Promise<boolean> {
  const buttonBox = await page.evaluate(() => {
    const isVisible = (el: Element): boolean => {
      const rect = el.getBoundingClientRect();
      const style = window.getComputedStyle(el);
      return (
        rect.width > 0 &&
        rect.height > 0 &&
        style.visibility !== 'hidden' &&
        style.display !== 'none'
      );
    };

    const candidates = Array.from(
      document.querySelectorAll('button, a, div[role="button"], span[role="button"]'),
    );

    const match = candidates.find((el) => {
      if (!isVisible(el)) return false;
      const text = (el.textContent || '').trim();
      const aria = el.getAttribute('aria-label') || '';
      return /\bgoogle\b/i.test(text) || /\bgoogle\b/i.test(aria);
    });

    if (!match) return null;

    const rect = match.getBoundingClientRect();
    (match as HTMLElement).scrollIntoView({ block: 'center', inline: 'center' });
    return {
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
      text: (match.textContent || '').trim(),
    };
  });

  if (!buttonBox) {
    return false;
  }

  await page.mouse.click(buttonBox.x, buttonBox.y);
  console.log(`[Shopee:Login] Clicked "${buttonBox.text || 'Google'}" login button.`);
  return true;
}

async function waitForGooglePopup(browser: Browser, timeoutMs: number): Promise<Page | null> {
  const existing = await findGoogleTarget(browser);
  if (existing) return existing;

  return await new Promise<Page | null>((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        browser.off('targetcreated', onTargetCreated);
        resolve(null);
      }
    }, timeoutMs);

    const onTargetCreated = async (target: Target) => {
      if (target.type() !== 'page') return;
      const url = target.url();
      if (url.includes('accounts.google.com') || url === '' || url === 'about:blank') {
        const popupPage = await target.page().catch(() => null);
        if (!popupPage) return;
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          browser.off('targetcreated', onTargetCreated);
          resolve(popupPage);
        }
      }
    };

    browser.on('targetcreated', onTargetCreated);
  });
}

async function findGoogleTarget(browser: Browser): Promise<Page | null> {
  for (const target of browser.targets()) {
    if (target.type() === 'page' && target.url().includes('accounts.google.com')) {
      const p = await target.page().catch(() => null);
      if (p) return p;
    }
  }
  return null;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printUsage();
    process.exit(0);
  }

  const { browser, page, port, profileDir } = await launchOrConnectShopeeBrowser({
    port: args.port,
  });

  let exitCode = 0;

  try {
    console.log(`[Shopee:Login] Connected to Chrome CDP on port ${port} (profile: ${profileDir})`);

    if (!page.url().includes('shopee.co.id')) {
      await page.goto(SHOPEE_BASE_URL, { waitUntil: 'domcontentloaded', timeout: 25000 });
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }

    const initialStatus = await checkShopeeLogin(page);
    if (initialStatus.loggedIn) {
      const who = initialStatus.username
        ? `${initialStatus.username} (ID: ${initialStatus.userId ?? 'unknown'})`
        : `User ID: ${initialStatus.userId ?? 'authenticated'}`;
      console.log(`[Shopee:Login] Already logged in to Shopee as ${who}.`);
      return;
    }

    if (args.checkOnly) {
      console.log('[Shopee:Login] Not logged in to Shopee.');
      exitCode = 1;
      return;
    }

    console.log('[Shopee:Login] Opening https://shopee.co.id/buyer/login ...');
    await page.goto('https://shopee.co.id/buyer/login', {
      waitUntil: 'domcontentloaded',
      timeout: 25000,
    });
    await new Promise((resolve) => setTimeout(resolve, 2500));
    await page.bringToFront().catch(() => null);

    // Re-check in case /buyer/login redirected directly into an active session
    const postNavStatus = await checkShopeeLogin(page);
    if (postNavStatus.loggedIn) {
      const who = postNavStatus.username
        ? `${postNavStatus.username} (ID: ${postNavStatus.userId ?? 'unknown'})`
        : `User ID: ${postNavStatus.userId ?? 'authenticated'}`;
      console.log(`[Shopee:Login] Session active on Shopee as ${who}.`);
      return;
    }

    if (await detectVerificationGate(page)) {
      console.log(
        '[Shopee:Login] Shopee is showing a verification/CAPTCHA check in the Chrome window.',
      );
      console.log(
        '[Shopee:Login] Please complete the verification and Google login manually in the visible Chrome window.',
      );
    } else if (!args.noClick) {
      const popupPromise = waitForGooglePopup(browser, 4500);
      const clicked = await clickGoogleLoginButton(page);
      if (clicked) {
        await new Promise((resolve) => setTimeout(resolve, 2000));
        const popup = await popupPromise;
        if (popup) {
          await popup.bringToFront().catch(() => null);
          console.log(
            `[Shopee:Login] Google OAuth window is open (${popup.url() || 'accounts.google.com'}).`,
          );
        } else if (page.url().includes('accounts.google.com')) {
          console.log(`[Shopee:Login] Redirected to Google OAuth (${page.url()}).`);
        } else if (await detectVerificationGate(page)) {
          console.log(
            '[Shopee:Login] Shopee prompted a verification gate after clicking Google. Complete it manually in Chrome.',
          );
        } else {
          console.log(
            '[Shopee:Login] Google button clicked. Complete sign-in in the open Chrome window.',
          );
        }
      } else {
        console.log(
          '[Shopee:Login] Could not auto-locate the Google button. Please click "Google" directly in the open Chrome window.',
        );
      }
    }

    if (args.noWait) {
      console.log(
        '[Shopee:Login] Chrome remains open. Complete Google sign-in (and any verification/2FA if prompted), then run `bun run shopee:login -- --check` or `bun run shopee:search`.',
      );
      return;
    }

    console.log(
      `[Shopee:Login] Waiting up to ${args.waitSeconds}s for Google sign-in to complete in the Chrome window...`,
    );
    const deadline = Date.now() + args.waitSeconds * 1000;
    let verificationNotified = false;

    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      const status = await checkShopeeLogin(page);

      if (status.loggedIn) {
        const who = status.username
          ? `${status.username} (ID: ${status.userId ?? 'unknown'})`
          : `User ID: ${status.userId ?? 'authenticated'}`;
        console.log(`[Shopee:Login] Login confirmed! Authenticated as ${who}.`);
        return;
      }

      if (status.needsVerification && !verificationNotified) {
        verificationNotified = true;
        console.log(
          '[Shopee:Login] Shopee verification gate detected. Please solve it manually in the Chrome window...',
        );
      }
    }

    console.error(
      `[Shopee:Login] Timed out after ${args.waitSeconds}s before Shopee login completed.`,
    );
    exitCode = 1;
  } finally {
    browser.disconnect();
    process.exit(exitCode);
  }
}

main().catch((err) => {
  console.error('[Shopee:Login] Fatal error:', err?.message || err);
  process.exit(1);
});
