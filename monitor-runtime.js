const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const SOURCE_FILES = ['server.js', 'android-scripts.js', 'script-library.js', 'firebase-protobuf.js', 'monitor-runtime.js', 'web-bridge.js', 'monitor-build.json', 'package.json', 'package-lock.json'];
function createMonitorRuntime(root, sourceFiles = SOURCE_FILES) {
  const config = JSON.parse(fs.readFileSync(path.join(root, 'monitor-build.json'), 'utf8'));
  const workspaceId = crypto.createHash('sha256').update(path.resolve(root).toLowerCase()).digest('hex').slice(0, 24);
  const directory = path.join(root, '.monitor-state');
  const registry = path.join(directory, 'runtime.json');
  function signature() {
    const digest = crypto.createHash('sha256');
    for (const file of sourceFiles) digest.update(file).update('\0').update(fs.readFileSync(path.join(root, file))).update('\0');
    return digest.digest('hex');
  }
  const startedBuild = signature();
  function record(port) {
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid monitor port');
    fs.mkdirSync(directory, { recursive:true });
    const temporary = `${registry}.${process.pid}.${crypto.randomUUID()}.tmp`;
    try {
      fs.writeFileSync(temporary, JSON.stringify({ service:config.service, workspaceId, port, revision:config.revision, build:startedBuild }, null, 2), { flag:'wx' });
      fs.renameSync(temporary, registry);
    } finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); }
  }
  function health() {
    let current = false, latestUrl;
    try { current = startedBuild === signature(); } catch (_) { /* Missing/partial update. */ }
    try {
      const latest = JSON.parse(fs.readFileSync(registry, 'utf8'));
      if (latest.service === config.service && latest.workspaceId === workspaceId && Number.isInteger(latest.port) && latest.port > 0 && latest.port <= 65535) latestUrl = `http://localhost:${latest.port}/`;
    } catch (_) { /* First startup. */ }
    return { ...config, workspaceId, build:startedBuild, current, ...(latestUrl ? { latestUrl } : {}) };
  }
  function discoveryHeaders(origin) {
    try {
      const url = new URL(origin);
      if (['http:', 'https:'].includes(url.protocol) && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) && url.origin === origin) {
        return { 'access-control-allow-origin':origin, vary:'Origin' };
      }
    } catch (_) { /* Other sites cannot discover the local monitor. */ }
    return {};
  }
  return { health, record, discoveryHeaders };
}

module.exports = { createMonitorRuntime };
