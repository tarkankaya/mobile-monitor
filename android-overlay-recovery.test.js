const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const vm = require('node:vm');
const { PNG } = require('pngjs');

async function main() {
  const forwards = new Map();
  let serviceRunning = false, owner = '', offline = false, forwardCalls = 0, starts = 0, installs = 0, stops = 0, now = 1000;
  const serial = 'emulator-repair';
  const png = new PNG({ width:128, height:256 }); png.data.fill(255);
  const frame = PNG.sync.write(png);
  async function removeForward(port) {
    const server = forwards.get(port); if (!server) return;
    forwards.delete(port); await new Promise(resolve => server.close(resolve));
  }
  const childProcess = {
    execFile(command, args, options, callback) {
      assert.notEqual(options.signal, null, 'Node child_process rejects a null AbortSignal');
      if (args.includes('forward') && args.includes('tcp:0')) {
        forwardCalls++;
        if (offline) return setImmediate(() => callback(new Error('Device offline'), '', 'device offline'));
        const proxy = net.createServer(socket => {
          let buffer = '';
          socket.on('error', () => {});
          socket.on('data', chunk => {
            buffer += chunk;
            if (!buffer.includes('\n')) return;
            if (!serviceRunning || offline) return socket.end();
            const request = JSON.parse(buffer);
            socket.end(JSON.stringify(request.token === owner ? { ok:true } : { error:'Invalid session' }) + '\n');
          });
        });
        return proxy.listen(0, '127.0.0.1', () => {
          const port = proxy.address().port; forwards.set(port, proxy); callback(null, String(port), '');
        });
      }
      if (args.includes('--list')) return setImmediate(() => callback(null, [...forwards.keys()].map(port => `${serial} tcp:${port} tcp:18765`).join('\n'), ''));
      if (args.includes('--remove')) return removeForward(Number(args.at(-1).slice(4))).then(() => callback(null, '', ''));
      if (args.includes('install')) installs++;
      if (args.includes('start-foreground-service')) { starts++; serviceRunning = true; owner = args.at(-1); }
      if (args.includes('stopservice')) { stops++; serviceRunning = false; }
      if (args.includes('screencap')) return setImmediate(() => callback(null, frame, ''));
      const result = args.includes('uiautomator') ? 'UI hierarchy dumped to: test.xml' : args.includes('cat')
        ? '<hierarchy><node text="Ürün" resource-id="app:id/go" package="com.example.app" clickable="true" enabled="true" bounds="[10,20][100,100]" /></hierarchy>' : '';
      setImmediate(() => callback(null, result, ''));
    }
  };
  class RecoveryDate extends Date { static now() { return now; } }
  const sandbox = { require:name => name === 'child_process' ? childProcess : require(name), module:{ exports:{} },
    Buffer, Date:RecoveryDate, AbortController, AbortSignal, setTimeout, clearTimeout, setInterval, clearInterval, __dirname, console };
  vm.runInNewContext(fs.readFileSync('android-scripts.js', 'utf8'), sandbox, { filename:'android-scripts.js' });
  const server = http.createServer((req, res) => sandbox.module.exports.handleScriptRequest(req, res, new URL(req.url, `http://${req.headers.host}`), 'fake-adb'));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}/api/android-script/`;
  let sessionId;
  async function api(action, body = {}, expected = 200) {
    const response = await fetch(base + action, { method:'POST', headers:{ 'content-type':'application/json' }, body:JSON.stringify({ sessionId, ...body }) });
    const result = await response.json(); assert.equal(response.status, expected, JSON.stringify(result)); return result;
  }
  const open = async () => { const result = await api('open', { platform:'android', serial, packageName:'com.example.app' }); sessionId = result.sessionId; return result; };
  const bounds = { left:20, top:40, right:100, bottom:150 };
  try {
    await open(); assert.equal(installs, 1); assert.equal(starts, 1);
    const lostPort = [...forwards.keys()][0]; await removeForward(lostPort);
    const beforeConcurrent = forwardCalls;
    await Promise.all([api('highlight', { bounds }), api('highlight', { bounds })]);
    assert.equal(forwardCalls, beforeConcurrent + 1, 'Concurrent failures must share a single repair');
    assert.equal(starts, 1, 'A missing forward alone must not restart or reinstall the helper');
    assert.equal((await api('status')).overlayStatus, 'connected');
    serviceRunning = false;
    await api('highlight', { bounds });
    assert.equal(starts, 2); assert.equal(installs, 1, 'A stopped helper restarts with the existing session token, without APK reinstall');
    assert.equal(forwards.size, 1, 'A successful repair removes the previous owned forward');
    const beforeForeign = { starts, installs, stops };
    owner = 'another-script';
    const inUse = await api('highlight', { bounds }, 409);
    assert.equal(inUse.code, 'overlay_in_use');
    assert(!inUse.error.includes('ECONNREFUSED'));
    await api('close'); sessionId = null;
    assert.equal(stops, beforeForeign.stops, 'Closing an old session must not stop another session helper');
    assert.equal(forwards.size, 0);
    const occupied = await api('open', { platform:'android', serial, packageName:'com.example.app' }, 409);
    assert.equal(occupied.code, 'overlay_in_use');
    assert.equal(installs, beforeForeign.installs); assert.equal(starts, beforeForeign.starts);
    assert.equal(forwards.size, 0, 'An occupied-device probe cleans up only its own forward');
    serviceRunning = false; await open();
    offline = true;
    const failure = await api('highlight', { bounds }, 503);
    assert.equal(failure.code, 'overlay_reconnecting'); assert(failure.retryAfterMs >= 4000);
    const failedCalls = forwardCalls;
    for (let i = 0; i < 6; i++) await api('highlight', { bounds }, 503);
    assert.equal(forwardCalls, failedCalls, 'A disconnected device must not trigger one ADB repair per hover');
    assert.equal((await api('status')).overlayStatus, 'unavailable');
    offline = false; now += 5001;
    await api('highlight', { bounds }); assert.equal((await api('status')).overlayStatus, 'connected');
    const beforeLostClose = stops;
    for (const port of [...forwards.keys()]) await removeForward(port);
    await api('close'); sessionId = null;
    assert.equal(stops, beforeLostClose + 1, 'Close authenticates through a fresh probe if the original forward is missing');
    assert.equal(forwards.size, 0); assert(stops > 0);
    console.log('Overlay recovery tests OK (lost forward, helper restart, shared repair, backoff, ownership and cleanup)');
  } finally {
    offline = false;
    if (sessionId) await api('close').catch(() => {});
    for (const port of [...forwards.keys()]) await removeForward(port);
    await new Promise(resolve => server.close(resolve));
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
