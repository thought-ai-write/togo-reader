import assert from 'node:assert/strict';

// Bump this one expectation with public/sw.js when the offline shell changes.
// Keep asset-specific assertions in the individual feature tests.
export const EXPECTED_SHELL_CACHE = 'folio-shell-v44';

export function assertCurrentShellCache(sw) {
  assert.ok(sw.includes("const CACHE_NAME = '" + EXPECTED_SHELL_CACHE + "';"),
    'offline cache must match the current release revision');
  assert.match(sw, /keys\.filter\(key => key\.startsWith\('folio-shell-'\) && key !== CACHE_NAME\)/,
    'activation may remove obsolete app-shell caches, never unrelated caches');
}
