const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createMonitorRuntime } = require('./monitor-runtime');

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'monitor-runtime-test-'));
try {
  fs.writeFileSync(path.join(directory, 'monitor-build.json'), JSON.stringify({ service:'mobile-device-event-monitor', revision:7, features:['runtimeDiscovery'] }));
  fs.writeFileSync(path.join(directory, 'server.js'), 'version one');
  const files = ['monitor-build.json', 'server.js'];
  const first = createMonitorRuntime(directory, files);
  assert.equal(first.health().current, true);
  first.record(5181);
  assert.equal(first.health().latestUrl, 'http://localhost:5181/');
  assert.equal(first.discoveryHeaders('http://localhost:5174')['access-control-allow-origin'], 'http://localhost:5174');
  assert.equal(first.discoveryHeaders('http://127.0.0.1:5180')['access-control-allow-origin'], 'http://127.0.0.1:5180');
  assert.equal(first.discoveryHeaders('http://[::1]:5174')['access-control-allow-origin'], 'http://[::1]:5174');
  for (const origin of ['null', 'https://other.example', 'http://localhost.other.example', 'http://localhost:5174/path', 'file://']) {
    assert.deepEqual(first.discoveryHeaders(origin), {}, 'Health discovery is restricted to local browser origins');
  }
  fs.writeFileSync(path.join(directory, 'server.js'), 'version two');
  assert.equal(first.health().current, false, 'A process must detect that its in-memory backend is stale');
  const updated = createMonitorRuntime(directory, files); updated.record(5182);
  assert.equal(updated.health().current, true);
  assert.equal(first.health().latestUrl, 'http://localhost:5182/', 'Even an older discovery server points to the newest registered process');
  assert.equal(first.health().workspaceId, updated.health().workspaceId);
  assert.notEqual(first.health().build, updated.health().build);
  fs.writeFileSync(path.join(directory, '.monitor-state/runtime.json'), JSON.stringify({ service:'mobile-device-event-monitor', workspaceId:'another-project', port:5190 }));
  assert.equal(updated.health().latestUrl, undefined);
  assert.throws(() => first.record(-1));
  console.log('Monitor runtime tests OK (source compatibility, stable registry, local-only discovery and workspace isolation)');
} finally {
  const resolved = path.resolve(directory);
  assert(resolved.startsWith(path.resolve(os.tmpdir()) + path.sep) && path.basename(resolved).startsWith('monitor-runtime-test-'));
  fs.rmSync(resolved, { recursive:true, force:true });
}
