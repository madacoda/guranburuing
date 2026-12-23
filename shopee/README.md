# Shopee Indonesia CDP Module

Dedicated folder (`shopee/`) reusing this project's Bun + `puppeteer-core` + Chrome CDP architecture to sign into [shopee.co.id](https://shopee.co.id/) via Google in an isolated desktop Chrome session and check real in-stock laptop availability.

## Isolation & Safety

- **Dedicated CDP Port**: `9240` (override with `SHOPEE_CDP_PORT`) — never collides with GBF ports (`9222`, `9223`).
- **Dedicated Profile**: `~/.shopee-chrome-profile` (override with `SHOPEE_PROFILE_DIR`).
- **Manual OAuth & Verification**: Runs in visible desktop Chrome without `--headless` or `--enable-automation`. Any Google OAuth, 2FA, or Shopee verification/CAPTCHA challenge must be completed manually by the user directly in the open Chrome window.

## Commands

### 1. Open Shopee & Sign In with Google

```bash
bun run shopee:login
```

Flags:
- `--check`: Verify whether the Shopee session is logged in (`exit 0` if active, `exit 1` if not).
- `--no-wait`: Open `/buyer/login`, click Google if present, and exit immediately while leaving Chrome open.
- `--no-click`: Open `/buyer/login` without clicking the Google button automatically.
- `--wait <seconds>`: Poll up to N seconds for login completion (default `180`).
- `--port <number>`: Custom CDP port (default `9240`).

### 2. Search Available Laptops

```bash
# Default laptop search (in-stock only, top 20)
bun run shopee:search

# Filtered search with IDR price bounds and sorting
bun run shopee:search -- "thinkpad t14" --min-price 4000000 --max-price 10000000 --sort price_asc --limit 15

# Shopee Mall official stores only
bun run shopee:search -- "laptop rtx 4060" --mall --sort sales
```

Search results are saved to `shopee/data/latest-search.json` (git-ignored).

### 3. Check Exact Variant Stock on a Product URL

```bash
bun run shopee:search -- --url "https://shopee.co.id/product/<shopid>/<itemid>"
```

Variant stock breakdown is saved to `shopee/data/latest-item.json` (git-ignored).
