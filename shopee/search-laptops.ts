import fs from 'fs';
import path from 'path';
import type { HTTPResponse, Page } from 'puppeteer-core';
import {
  checkShopeeLogin,
  DEFAULT_SHOPEE_PORT,
  detectVerificationGate,
  ensureShopeeDataDir,
  launchOrConnectShopeeBrowser,
  SHOPEE_BASE_URL,
} from './cdp.js';

type SortOption = 'relevancy' | 'sales' | 'ctime' | 'price_asc' | 'price_desc';

interface SearchCliArgs {
  query: string;
  minPrice?: number;
  maxPrice?: number;
  sort: SortOption;
  limit: number;
  pageNum: number;
  mallOnly: boolean;
  includeSoldOut: boolean;
  productUrl?: string;
  port: number;
  help: boolean;
}

interface NormalizedLaptopItem {
  itemid: number | string;
  shopid: number | string;
  name: string;
  priceMinIdr: number;
  priceMaxIdr: number;
  stock: number | null;
  available: boolean;
  itemStatus: string;
  historicalSold: number | null;
  rating: number | null;
  shopLocation: string;
  isOfficialShop: boolean;
  shopeeVerified: boolean;
  url: string;
}

interface NormalizedVariantModel {
  modelid: number | string;
  name: string;
  priceIdr: number;
  stock: number;
}

interface NormalizedProductDetail {
  itemid: number | string;
  shopid: number | string;
  name: string;
  priceMinIdr: number;
  priceMaxIdr: number;
  totalStock: number | null;
  itemStatus: string;
  shopName: string;
  shopLocation: string;
  url: string;
  models: NormalizedVariantModel[];
}

function parseArgs(argv: string[]): SearchCliArgs {
  const parsed: SearchCliArgs = {
    query: 'laptop',
    sort: 'relevancy',
    limit: 20,
    pageNum: 0,
    mallOnly: false,
    includeSoldOut: false,
    port: DEFAULT_SHOPEE_PORT,
    help: false,
  };

  const positionals: string[] = [];

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      parsed.help = true;
    } else if (arg === '--mall') {
      parsed.mallOnly = true;
    } else if (arg === '--include-sold-out') {
      parsed.includeSoldOut = true;
    } else if (arg === '--min-price' && argv[i + 1]) {
      const v = Number(argv[++i]);
      if (Number.isFinite(v) && v >= 0) parsed.minPrice = v;
    } else if (arg === '--max-price' && argv[i + 1]) {
      const v = Number(argv[++i]);
      if (Number.isFinite(v) && v > 0) parsed.maxPrice = v;
    } else if (arg === '--sort' && argv[i + 1]) {
      const s = argv[++i] as SortOption;
      if (['relevancy', 'sales', 'ctime', 'price_asc', 'price_desc'].includes(s)) {
        parsed.sort = s;
      }
    } else if (arg === '--limit' && argv[i + 1]) {
      const v = Number(argv[++i]);
      if (Number.isFinite(v) && v > 0) parsed.limit = Math.floor(v);
    } else if (arg === '--page' && argv[i + 1]) {
      const v = Number(argv[++i]);
      if (Number.isFinite(v) && v >= 0) parsed.pageNum = Math.floor(v);
    } else if (arg === '--url' && argv[i + 1]) {
      parsed.productUrl = argv[++i];
    } else if (arg === '--port' && argv[i + 1]) {
      parsed.port = Number(argv[++i]) || DEFAULT_SHOPEE_PORT;
    } else if (!arg.startsWith('-')) {
      positionals.push(arg);
    }
  }

  if (positionals.length > 0) {
    parsed.query = positionals.join(' ');
  }

  return parsed;
}

function printUsage(): void {
  console.log(`
Shopee Indonesia Laptop Availability Checker

Usage:
  bun shopee/search-laptops.ts [query] [options]
  bun shopee/search-laptops.ts --url <shopee-product-url>

Search Options:
  [query]             Search keywords (default: "laptop")
  --min-price <idr>   Minimum price in IDR (e.g. 5000000)
  --max-price <idr>   Maximum price in IDR (e.g. 12000000)
  --sort <mode>       relevancy | sales | ctime | price_asc | price_desc (default: relevancy)
  --limit <n>         Maximum items to display (default: 20)
  --page <n>          Zero-based result page index (default: 0)
  --mall              Filter to Shopee Mall official stores
  --include-sold-out  Include out-of-stock listings (hidden by default)
  --port <number>     CDP port for isolated Shopee Chrome (default: ${DEFAULT_SHOPEE_PORT})

Product Stock Check:
  --url <url>         Inspect exact per-variant stock for a specific Shopee product URL

Examples:
  bun shopee/search-laptops.ts "thinkpad t14" --min-price 4000000 --max-price 9000000
  bun shopee/search-laptops.ts "laptop rtx 4060" --mall --sort price_asc --limit 15
  bun shopee/search-laptops.ts --url "https://shopee.co.id/product/12345/67890"
`.trim());
}

function formatIdr(amount: number): string {
  if (!Number.isFinite(amount) || amount <= 0) return 'Rp -';
  return `Rp ${Math.round(amount).toLocaleString('id-ID')}`;
}

function normalizePriceFromApi(raw: number | undefined | null): number {
  if (!raw || !Number.isFinite(raw)) return 0;
  // Shopee v4 API returns price in 1/100,000 units (e.g. 850000000000 = Rp 8,500,000)
  return raw >= 100000 ? Math.round(raw / 100000) : Math.round(raw);
}

function buildSearchUrl(args: SearchCliArgs): string {
  const url = new URL('https://shopee.co.id/search');
  url.searchParams.set('keyword', args.query);
  url.searchParams.set('page', String(args.pageNum));

  if (args.minPrice !== undefined) {
    url.searchParams.set('minPrice', String(args.minPrice));
  }
  if (args.maxPrice !== undefined) {
    url.searchParams.set('maxPrice', String(args.maxPrice));
  }
  if (args.mallOnly) {
    url.searchParams.set('officialMall', 'true');
  }

  if (args.sort === 'price_asc') {
    url.searchParams.set('sortBy', 'price');
    url.searchParams.set('order', 'asc');
  } else if (args.sort === 'price_desc') {
    url.searchParams.set('sortBy', 'price');
    url.searchParams.set('order', 'desc');
  } else {
    url.searchParams.set('sortBy', args.sort);
  }

  return url.toString();
}

function parseSearchApiItems(payload: any): NormalizedLaptopItem[] {
  const rawItems: any[] = Array.isArray(payload?.items) ? payload.items : [];
  const results: NormalizedLaptopItem[] = [];

  for (const entry of rawItems) {
    const basic = entry?.item_basic || entry;
    if (!basic || !basic.itemid || !basic.shopid) continue;

    const priceMinIdr = normalizePriceFromApi(basic.price_min ?? basic.price);
    const priceMaxIdr = normalizePriceFromApi(basic.price_max ?? basic.price ?? basic.price_min);
    const stock = typeof basic.stock === 'number' ? basic.stock : null;
    const itemStatus = String(basic.item_status || 'normal');
    const available =
      itemStatus !== 'sold_out' &&
      itemStatus !== 'deleted' &&
      itemStatus !== 'banned' &&
      (stock === null || stock > 0);

    results.push({
      itemid: basic.itemid,
      shopid: basic.shopid,
      name: String(basic.name || '').trim(),
      priceMinIdr,
      priceMaxIdr,
      stock,
      available,
      itemStatus,
      historicalSold: typeof basic.historical_sold === 'number' ? basic.historical_sold : null,
      rating:
        typeof basic.item_rating?.rating_star === 'number'
          ? Number(basic.item_rating.rating_star.toFixed(2))
          : null,
      shopLocation: String(basic.shop_location || '').trim(),
      isOfficialShop: Boolean(basic.is_official_shop),
      shopeeVerified: Boolean(basic.shopee_verified),
      url: `https://shopee.co.id/product/${basic.shopid}/${basic.itemid}`,
    });
  }

  return results;
}

async function scrapeSearchDomFallback(page: Page): Promise<NormalizedLaptopItem[]> {
  const domItems = await page.evaluate(() => {
    const anchors = Array.from(document.querySelectorAll('a[href*="-i."], a[href*="/product/"]'));
    const seen = new Set<string>();
    const out: Array<{
      href: string;
      text: string;
      soldOut: boolean;
    }> = [];

    for (const a of anchors) {
      const href = (a as HTMLAnchorElement).href || '';
      if (!href || seen.has(href)) continue;
      seen.add(href);

      const cardText = ((a as HTMLElement).innerText || '').trim();
      if (!cardText) continue;

      const lower = cardText.toLowerCase();
      const soldOut = lower.includes('habis') || lower.includes('sold out');
      out.push({ href, text: cardText, soldOut });
    }
    return out;
  });

  const parsed: NormalizedLaptopItem[] = [];
  for (const item of domItems) {
    const idMatch =
      item.href.match(/-i\.(\d+)\.(\d+)/) || item.href.match(/\/product\/(\d+)\/(\d+)/);
    const shopid = idMatch?.[1] || 'unknown';
    const itemid = idMatch?.[2] || 'unknown';

    const lines = item.text
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    const title = lines[0] || 'Unknown item';
    const priceLine = lines.find((l) => /rp\s*[\d.]+/i.test(l)) || '';
    const numMatch = priceLine.replace(/[^\d]/g, '');
    const priceIdr = numMatch ? Number(numMatch) : 0;

    parsed.push({
      itemid,
      shopid,
      name: title,
      priceMinIdr: priceIdr,
      priceMaxIdr: priceIdr,
      stock: item.soldOut ? 0 : null,
      available: !item.soldOut,
      itemStatus: item.soldOut ? 'sold_out' : 'normal',
      historicalSold: null,
      rating: null,
      shopLocation: '',
      isOfficialShop: false,
      shopeeVerified: false,
      url: item.href,
    });
  }
  return parsed;
}

function parseProductApiDetail(payload: any, fallbackUrl: string): NormalizedProductDetail | null {
  const item = payload?.data?.item || payload?.item || payload?.data;
  if (!item || !item.itemid) return null;

  const shopInfo = payload?.data?.shop_detailed || payload?.shop_detailed || {};
  const rawModels: any[] = Array.isArray(item.models) ? item.models : [];

  const models: NormalizedVariantModel[] = rawModels.map((m) => ({
    modelid: m.modelid ?? '',
    name: String(m.name || 'Default').trim(),
    priceIdr: normalizePriceFromApi(m.price),
    stock: typeof m.stock === 'number' ? m.stock : 0,
  }));

  return {
    itemid: item.itemid,
    shopid: item.shopid ?? '',
    name: String(item.title || item.name || '').trim(),
    priceMinIdr: normalizePriceFromApi(item.price_min ?? item.price),
    priceMaxIdr: normalizePriceFromApi(item.price_max ?? item.price ?? item.price_min),
    totalStock: typeof item.stock === 'number' ? item.stock : null,
    itemStatus: String(item.item_status || 'normal'),
    shopName: String(shopInfo.name || item.shop_name || '').trim(),
    shopLocation: String(shopInfo.place || item.shop_location || '').trim(),
    url: fallbackUrl,
    models,
  };
}

async function runSearchMode(page: Page, args: SearchCliArgs): Promise<number> {
  let capturedApiPayload: any = null;

  const onResponse = async (res: HTTPResponse) => {
    const url = res.url();
    if (url.includes('/api/v4/search/search_items') && res.status() === 200) {
      try {
        const json = await res.json();
        if (json && Array.isArray(json.items)) {
          capturedApiPayload = json;
        }
      } catch {
        // Ignore non-JSON or aborted body
      }
    }
  };

  page.on('response', onResponse);

  try {
    const searchUrl = buildSearchUrl(args);
    console.log(`[Shopee:Search] Navigating to ${searchUrl}`);
    await page.goto(searchUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });

    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) {
      const currentUrl = page.url().toLowerCase();
      if (currentUrl.includes('/buyer/login')) {
        console.error(
          '[Shopee:Search] Redirected to /buyer/login. Session expired — run `bun run shopee:login` first.',
        );
        return 1;
      }

      if (await detectVerificationGate(page)) {
        console.error(
          '[Shopee:Search] Shopee verification/CAPTCHA gate detected. Please solve it manually in the visible Chrome window, then re-run the search.',
        );
        return 2;
      }

      if (capturedApiPayload) break;

      const hasDomCards = await page
        .evaluate(() => document.querySelectorAll('a[href*="-i."], a[href*="/product/"]').length > 0)
        .catch(() => false);
      if (hasDomCards) {
        await new Promise((resolve) => setTimeout(resolve, 1200));
        break;
      }

      await new Promise((resolve) => setTimeout(resolve, 350));
    }

    if (await detectVerificationGate(page)) {
      console.error(
        '[Shopee:Search] Shopee verification/CAPTCHA gate detected. Please solve it manually in the visible Chrome window, then re-run the search.',
      );
      return 2;
    }

    let items: NormalizedLaptopItem[] = capturedApiPayload
      ? parseSearchApiItems(capturedApiPayload)
      : await scrapeSearchDomFallback(page);

    if (!args.includeSoldOut) {
      items = items.filter((item) => item.available);
    }
    if (args.minPrice !== undefined) {
      items = items.filter((item) => item.priceMaxIdr === 0 || item.priceMaxIdr >= args.minPrice!);
    }
    if (args.maxPrice !== undefined) {
      items = items.filter((item) => item.priceMinIdr === 0 || item.priceMinIdr <= args.maxPrice!);
    }
    if (args.mallOnly && capturedApiPayload) {
      const mallFiltered = items.filter((item) => item.isOfficialShop);
      if (mallFiltered.length > 0) {
        items = mallFiltered;
      }
    }

    const limited = items.slice(0, args.limit);

    const dataDir = ensureShopeeDataDir();
    const outPath = path.join(dataDir, 'latest-search.json');
    fs.writeFileSync(
      outPath,
      JSON.stringify(
        {
          searchedAt: new Date().toISOString(),
          query: args.query,
          source: capturedApiPayload ? 'api' : 'dom',
          totalReturned: limited.length,
          items: limited,
        },
        null,
        2,
      ),
      'utf-8',
    );

    if (limited.length === 0) {
      console.log('[Shopee:Search] No matching available items found.');
      console.log(`[Shopee:Search] Saved empty result snapshot to ${outPath}`);
      return 0;
    }

    console.log(
      `\nFound ${limited.length} listing(s) for "${args.query}" (source: ${capturedApiPayload ? 'Shopee Search API' : 'DOM'}):\n`,
    );

    limited.forEach((item, idx) => {
      const priceText =
        item.priceMaxIdr > item.priceMinIdr
          ? `${formatIdr(item.priceMinIdr)} - ${formatIdr(item.priceMaxIdr)}`
          : formatIdr(item.priceMinIdr);
      const badge = item.isOfficialShop ? '[Mall] ' : item.shopeeVerified ? '[Star] ' : '';
      const stockLabel =
        item.stock !== null ? `stock: ${item.stock}` : item.available ? 'available' : 'sold out';
      const soldLabel = item.historicalSold !== null ? ` | sold: ${item.historicalSold}` : '';
      const ratingLabel = item.rating !== null ? ` | rating: ${item.rating}` : '';
      const locLabel = item.shopLocation ? ` | ${item.shopLocation}` : '';

      console.log(`${String(idx + 1).padStart(2, ' ')}. ${badge}${item.name}`);
      console.log(`    ${priceText} | ${stockLabel}${soldLabel}${ratingLabel}${locLabel}`);
      console.log(`    ${item.url}`);
    });

    console.log(`\nSaved full results to ${outPath}`);
    return 0;
  } finally {
    page.off('response', onResponse);
  }
}

async function runProductUrlMode(page: Page, productUrl: string): Promise<number> {
  let capturedDetailPayload: any = null;

  const onResponse = async (res: HTTPResponse) => {
    const url = res.url();
    if (
      (url.includes('/api/v4/pdp/get_pc') || url.includes('/api/v4/item/get')) &&
      res.status() === 200
    ) {
      try {
        const json = await res.json();
        if (json && (json.data || json.item)) {
          capturedDetailPayload = json;
        }
      } catch {
        // Ignore parse failures
      }
    }
  };

  page.on('response', onResponse);

  try {
    console.log(`[Shopee:Item] Navigating to ${productUrl}`);
    await page.goto(productUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });

    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) {
      const currentUrl = page.url().toLowerCase();
      if (currentUrl.includes('/buyer/login')) {
        console.error(
          '[Shopee:Item] Redirected to /buyer/login. Session expired — run `bun run shopee:login` first.',
        );
        return 1;
      }

      if (await detectVerificationGate(page)) {
        console.error(
          '[Shopee:Item] Shopee verification/CAPTCHA gate detected. Please solve it manually in the visible Chrome window, then re-run.',
        );
        return 2;
      }

      if (capturedDetailPayload) break;
      await new Promise((resolve) => setTimeout(resolve, 350));
    }

    let detail: NormalizedProductDetail | null = capturedDetailPayload
      ? parseProductApiDetail(capturedDetailPayload, productUrl)
      : null;

    if (!detail) {
      const domFallback = await page.evaluate(() => {
        const h1 = document.querySelector('h1, [class*="product"] span')?.textContent?.trim() || '';
        const bodyText = document.body?.innerText || '';
        const stockMatch = bodyText.match(/tersisa\s+(\d+)\s+buah/i) || bodyText.match(/(\d+)\s+pieces?\s+available/i);
        return {
          title: h1 || document.title,
          stock: stockMatch ? Number(stockMatch[1]) : null,
        };
      });

      detail = {
        itemid: 'unknown',
        shopid: 'unknown',
        name: domFallback.title,
        priceMinIdr: 0,
        priceMaxIdr: 0,
        totalStock: domFallback.stock,
        itemStatus: domFallback.stock === 0 ? 'sold_out' : 'unknown',
        shopName: '',
        shopLocation: '',
        url: productUrl,
        models: [],
      };
    }

    const dataDir = ensureShopeeDataDir();
    const outPath = path.join(dataDir, 'latest-item.json');
    fs.writeFileSync(
      outPath,
      JSON.stringify(
        {
          checkedAt: new Date().toISOString(),
          source: capturedDetailPayload ? 'api' : 'dom',
          item: detail,
        },
        null,
        2,
      ),
      'utf-8',
    );

    console.log(`\nProduct: ${detail.name}`);
    console.log(
      `Price: ${
        detail.priceMaxIdr > detail.priceMinIdr
          ? `${formatIdr(detail.priceMinIdr)} - ${formatIdr(detail.priceMaxIdr)}`
          : formatIdr(detail.priceMinIdr)
      }`,
    );
    console.log(
      `Total Stock: ${detail.totalStock !== null ? detail.totalStock : 'unknown'} | Status: ${detail.itemStatus}`,
    );
    if (detail.shopName || detail.shopLocation) {
      console.log(`Shop: ${detail.shopName || '-'} (${detail.shopLocation || '-'})`);
    }

    if (detail.models.length > 0) {
      console.log('\nVariants:');
      for (const m of detail.models) {
        const statusTag = m.stock > 0 ? `stock: ${m.stock}` : 'OUT OF STOCK';
        console.log(`  - ${m.name} | ${formatIdr(m.priceIdr)} | ${statusTag}`);
      }
    }

    console.log(`\nSaved product details to ${outPath}`);
    return 0;
  } finally {
    page.off('response', onResponse);
  }
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printUsage();
    process.exit(0);
  }

  const { browser, page, port } = await launchOrConnectShopeeBrowser({ port: args.port });
  let exitCode = 0;

  try {
    if (!page.url().includes('shopee.co.id')) {
      await page.goto(SHOPEE_BASE_URL, { waitUntil: 'domcontentloaded', timeout: 25000 });
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }

    const auth = await checkShopeeLogin(page);
    if (auth.needsVerification) {
      console.error(
        `[Shopee] Verification/CAPTCHA gate active on port ${port}. Complete it manually in Chrome before searching.`,
      );
      exitCode = 2;
      return;
    }

    if (!auth.loggedIn) {
      console.error(
        `[Shopee] Not logged in on port ${port}. Run \`bun run shopee:login\` and sign in with Google first.`,
      );
      exitCode = 1;
      return;
    }

    const who = auth.username || auth.userId || 'authenticated';
    console.log(`[Shopee] Authenticated as ${who} on CDP port ${port}.`);

    exitCode = args.productUrl
      ? await runProductUrlMode(page, args.productUrl)
      : await runSearchMode(page, args);
  } finally {
    browser.disconnect();
    process.exit(exitCode);
  }
}

main().catch((err) => {
  console.error('[Shopee:Search] Fatal error:', err?.message || err);
  process.exit(1);
});
