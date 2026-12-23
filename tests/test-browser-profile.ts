// tests/test-browser-profile.ts
import assert from 'assert';
import {
  applyBrowserDeviceProfile,
  buildBrowserProfile,
  getAppliedBrowserProfile,
  normalizeBrowserProfileId,
  parseChromeVersion
} from '../src/auth/browser-profile.js';

async function runTests() {
  console.log('========================================================================');
  console.log('   Browser Device Profile & User-Agent Fingerprint Test Suite           ');
  console.log('========================================================================');

  // 1. Alias normalization
  assert.strictEqual(normalizeBrowserProfileId('chrome-pc'), 'chrome-pc');
  assert.strictEqual(normalizeBrowserProfileId('pc'), 'chrome-pc');
  assert.strictEqual(normalizeBrowserProfileId('desktop'), 'chrome-pc');
  assert.strictEqual(normalizeBrowserProfileId('windows'), 'chrome-pc');
  assert.strictEqual(normalizeBrowserProfileId('s24-ultra'), 's24-ultra');
  assert.strictEqual(normalizeBrowserProfileId('samsung-s24-ultra'), 's24-ultra');
  assert.strictEqual(normalizeBrowserProfileId('SM-S928B'), 's24-ultra');
  assert.strictEqual(normalizeBrowserProfileId('phone'), 's24-ultra');
  assert.strictEqual(normalizeBrowserProfileId('mobile'), 's24-ultra');
  console.log('  ✅ [PASS] Profile aliases normalize cleanly to chrome-pc / s24-ultra');

  // 2. Chrome version parsing strips HeadlessChrome
  const v1 = parseChromeVersion('HeadlessChrome/159.0.8154.108');
  assert.strictEqual(v1.major, '159');
  assert.strictEqual(v1.fullVersion, '159.0.8154.108');

  const v2 = parseChromeVersion('Chrome/136.0.7103.93');
  assert.strictEqual(v2.major, '136');
  assert.strictEqual(v2.fullVersion, '136.0.7103.93');
  console.log('  ✅ [PASS] Dynamic Chromium version parser strips HeadlessChrome cleanly');

  // 3. Desktop Chrome PC profile consistency
  const pc = buildBrowserProfile({
    profile: 'chrome-pc',
    rawChromeVersion: 'HeadlessChrome/159.0.8154.108',
    isProduction: false
  });
  assert.strictEqual(pc.id, 'chrome-pc');
  assert.ok(!pc.userAgent.includes('HeadlessChrome'), 'UA must never contain HeadlessChrome');
  assert.ok(pc.userAgent.includes('Windows NT 10.0; Win64; x64'));
  assert.ok(pc.userAgent.includes('Chrome/159.0.0.0 Safari/537.36'));
  assert.strictEqual(pc.navigatorPlatform, 'Win32');
  assert.strictEqual(pc.maxTouchPoints, 0);
  assert.strictEqual(pc.userAgentMetadata.platform, 'Windows');
  assert.strictEqual(pc.userAgentMetadata.mobile, false);
  assert.strictEqual(pc.userAgentMetadata.architecture, 'x86');
  assert.strictEqual(pc.userAgentMetadata.bitness, '64');
  assert.strictEqual(pc.userAgentMetadata.model, '');
  assert.strictEqual(pc.viewport.isMobile, false);
  assert.strictEqual(pc.viewport.hasTouch, false);
  assert.strictEqual(pc.viewport.deviceScaleFactor, 1);
  console.log('  ✅ [PASS] chrome-pc profile matches Windows 11 x64 Desktop Chrome + Client Hints');

  // 4. Samsung Galaxy S24 Ultra profile consistency (local + prod)
  const s24 = buildBrowserProfile({
    profile: 's24-ultra',
    rawChromeVersion: 'HeadlessChrome/159.0.8154.108',
    isProduction: false
  });
  assert.strictEqual(s24.id, 's24-ultra');
  assert.ok(!s24.userAgent.includes('HeadlessChrome'), 'UA must never contain HeadlessChrome');
  assert.ok(s24.userAgent.includes('Linux; Android 10; K'));
  assert.ok(s24.userAgent.includes('Chrome/159.0.0.0 Mobile Safari/537.36'));
  assert.strictEqual(s24.navigatorPlatform, 'Linux armv81');
  assert.strictEqual(s24.maxTouchPoints, 5);
  assert.strictEqual(s24.userAgentMetadata.platform, 'Android');
  assert.strictEqual(s24.userAgentMetadata.platformVersion, '15.0.0');
  assert.strictEqual(s24.userAgentMetadata.model, 'SM-S928B');
  assert.strictEqual(s24.userAgentMetadata.mobile, true);
  assert.strictEqual(s24.viewport.width, 412);
  assert.strictEqual(s24.viewport.height, 915);
  assert.strictEqual(s24.viewport.deviceScaleFactor, 3);
  assert.strictEqual(s24.viewport.isMobile, true);
  assert.strictEqual(s24.viewport.hasTouch, true);

  const s24Prod = buildBrowserProfile({
    profile: 's24-ultra',
    rawChromeVersion: 'HeadlessChrome/159.0.8154.108',
    isProduction: true,
    viewportWidth: 360,
    viewportHeight: 720
  });
  assert.strictEqual(s24Prod.viewport.width, 360);
  assert.strictEqual(s24Prod.viewport.height, 720);
  assert.strictEqual(s24Prod.viewport.deviceScaleFactor, 1);
  assert.strictEqual(s24Prod.viewport.isMobile, true);
  console.log('  ✅ [PASS] s24-ultra profile matches Samsung Galaxy S24 Ultra (SM-S928B) + prod diet');

  // 5. CDP applyBrowserDeviceProfile dispatch test
  const cdpCalls: Array<{ method: string; params: any }> = [];
  let appliedViewport: any = null;
  const mockPage: any = {
    _client: () => ({
      send: async (method: string, params: any) => {
        cdpCalls.push({ method, params });
      }
    }),
    setViewport: async (vp: any) => {
      appliedViewport = vp;
    },
    browser: () => ({
      version: async () => 'HeadlessChrome/159.0.8154.108'
    })
  };

  const applied = await applyBrowserDeviceProfile(mockPage, { profile: 's24-ultra', quiet: true });
  assert.strictEqual(applied.id, 's24-ultra');
  assert.strictEqual(getAppliedBrowserProfile(mockPage).id, 's24-ultra');
  assert.ok(cdpCalls.some(c => c.method === 'Emulation.setUserAgentOverride' && c.params.userAgentMetadata.model === 'SM-S928B'));
  assert.ok(cdpCalls.some(c => c.method === 'Emulation.setTouchEmulationEnabled' && c.params.enabled === true && c.params.maxTouchPoints === 5));
  assert.strictEqual(appliedViewport?.isMobile, true);
  assert.strictEqual(appliedViewport?.hasTouch, true);
  console.log('  ✅ [PASS] applyBrowserDeviceProfile sends CDP UserAgentOverride, TouchEmulation & Viewport');

  console.log('\n🎉 ALL BROWSER DEVICE PROFILE TESTS PASSED (100%)\n');
}

runTests().catch(err => {
  console.error('❌ Browser profile test failed:', err);
  process.exit(1);
});
