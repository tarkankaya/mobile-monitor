const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const vm = require('node:vm');
const { PNG } = require('pngjs');
const { sameScreenFrame } = require('./android-scripts');

function image(color = 240, highlight, changedPixel = false, clock = false) {
  const frame = new PNG({ width:128, height:256 }); frame.data.fill(255);
  for (let y = 15; y < 245; y++) for (let x = 0; x < 128; x++) {
    const i = (y * 128 + x) * 4; frame.data[i] = color; frame.data[i + 1] = color; frame.data[i + 2] = color;
  }
  if (clock) frame.data[4] = 0;
  if (changedPixel) frame.data[(90 * 128 + 30) * 4] = 0;
  if (highlight) for (let y = highlight.top; y < highlight.bottom; y++) for (let x = highlight.left; x < highlight.right; x++) frame.data[(y * 128 + x) * 4] = 20;
  return frame;
}

async function main() {
  const clean = image();
  assert(sameScreenFrame(clean, image()));
  assert(sameScreenFrame(clean, image(240, null, false, true)), 'System clock changes must not rebuild the target map');
  assert(!sameScreenFrame(clean, image(100)));
  assert(!sameScreenFrame(clean, image(240, null, true)));
  const bounds = { left:20, top:60, right:80, bottom:180 };
  assert(sameScreenFrame(clean, image(240, bounds), bounds), 'Native highlight must not look like navigation');
  assert(!sameScreenFrame(clean, image(240, null, true)), 'Changes beneath a highlight are detected once it clears');
  assert(!sameScreenFrame(clean, new PNG({ width:256, height:128 })));

  let page = 'Product', color = 240, highlighted = null, changedPixel = false, clock = false;
  let dumps = 0, screenCalls = 0, holdNextScreen = false, held = false;
  const overlayActions = [];
  const overlayServer = net.createServer(socket => {
    let pending = '';
    socket.on('data', chunk => {
      pending += chunk;
      if (!pending.includes('\n')) return;
      const data = JSON.parse(pending); overlayActions.push(data.action);
      if (data.action === 'highlight') highlighted = data;
      if (data.action === 'clear') highlighted = null;
      socket.end('{"ok":true}\n');
    });
  });
  await new Promise(resolve => overlayServer.listen(0, '127.0.0.1', resolve));
  const fakeProcess = {
    execFile(command, args, options, callback) {
      if (args.includes('screencap')) {
        screenCalls++;
        if (holdNextScreen) {
          holdNextScreen = false; held = true;
          const abort = () => { held = false; callback(new Error('Aborted'), '', ''); };
          if (options.signal.aborted) setImmediate(abort);
          else options.signal.addEventListener('abort', abort, { once:true });
          return;
        }
        return setImmediate(() => callback(null, PNG.sync.write(image(color, highlighted, changedPixel, clock)), ''));
      }
      let stdout = '';
      if (args.includes('forward') && args.includes('tcp:0')) stdout = String(overlayServer.address().port);
      if (args.includes('uiautomator')) { dumps++; stdout = 'UI hierarchy dumped to: /data/local/tmp/test.xml'; }
      if (args.includes('cat')) stdout = `<hierarchy><node text="${page}" resource-id="app:id/page" package="com.example.app" clickable="true" enabled="true" bounds="[10,20][110,100]" /></hierarchy>`;
      setImmediate(() => callback(null, stdout, ''));
    }
  };
  let deviceTime = 1000;
  class DeviceDate extends Date { static now() { return deviceTime; } }
  const sandbox = { require:name => name === 'child_process' ? fakeProcess : require(name), module:{ exports:{} }, Date:DeviceDate,
    Buffer, AbortSignal, AbortController, setTimeout, clearTimeout, setInterval, clearInterval, __dirname, console };
  vm.runInNewContext(fs.readFileSync('android-scripts.js', 'utf8'), sandbox, { filename:'android-scripts.js' });
  const server = http.createServer((req, res) => sandbox.module.exports.handleScriptRequest(req, res, new URL(req.url, `http://${req.headers.host}`), 'fake-adb'));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}/api/android-script/`;
  let sessionId;
  async function api(action, extra = {}, signal) {
    const response = await fetch(base + action, { method:'POST', headers:{ 'content-type':'application/json' }, body:JSON.stringify({ sessionId, ...extra }), signal });
    const result = await response.json(); assert.equal(response.status, 200, JSON.stringify(result)); return result;
  }
  const waitFor = async predicate => { const end = Date.now() + 2000; while (!predicate()) { if (Date.now() > end) throw new Error('Watch operation timed out'); await new Promise(resolve => setTimeout(resolve, 5)); } };
  try {
    let snapshot = await api('open', { platform:'android', serial:'emulator-test', packageName:'com.example.app' }); sessionId = snapshot.sessionId;
    const revisions = data => ({ structureRevision:data.structureRevision, imageRevision:data.imageRevision });
    const before = dumps, clears = overlayActions.filter(a => a === 'clear').length;
    assert.equal((await api('check', revisions(snapshot))).unchanged, true);
    assert.equal(dumps, before);
    assert.equal(overlayActions.filter(a => a === 'clear').length, clears, 'An unchanged check must not blink the device highlight');
    clock = true; assert.equal((await api('check', revisions(snapshot))).unchanged, true); assert.equal(dumps, before);
    page = 'Cart'; color = 180;
    const changed = await api('check', revisions(snapshot));
    assert.equal(changed.nodes[0].text, 'Cart'); assert.notEqual(changed.structureRevision, snapshot.structureRevision);
    assert.equal(dumps, before + 1); snapshot = changed;
    color = 120;
    assert.equal((await api('check', revisions(snapshot))).unchanged, true, 'Image-only changes need not rebuild the empty wire view');
    const preview = await api('check', { ...revisions(snapshot), preview:true });
    assert.notEqual(preview.imageRevision, snapshot.imageRevision); snapshot = preview;
    await api('highlight', { bounds });
    const beforeHighlightCheck = dumps;
    assert.equal((await api('check', revisions(snapshot))).unchanged, true); assert.equal(dumps, beforeHighlightCheck);
    changedPixel = true; await api('highlight', { bounds:null });
    await api('check', revisions(snapshot)); assert.equal(dumps, beforeHighlightCheck + 1);
    const beforeFallback = dumps; page = 'Accessible change'; deviceTime += 15001;
    snapshot = await api('check', revisions(snapshot));
    assert.equal(snapshot.nodes[0].text, 'Accessible change'); assert.equal(dumps, beforeFallback + 1, 'Periodic hierarchy checks catch changes without a pixel change');
    holdNextScreen = true; const pendingCheck = api('check', revisions(snapshot)); await waitFor(() => held);
    await api('run', { steps:[{ type:'wait', seconds:0 }] });
    assert.equal((await pendingCheck).interrupted, true, 'Run takes priority over automatic inspection');
    let status; do { status = await api('status'); } while (status.status === 'running');
    assert.equal(status.status, 'done');
    holdNextScreen = true; const manualCheck = api('check', revisions(snapshot)); await waitFor(() => held);
    const manual = await api('capture'); assert.equal(manual.width, 128); assert.equal((await manualCheck).interrupted, true);
    holdNextScreen = true; const abort = new AbortController(); const cancelled = api('check', revisions(snapshot), abort.signal); cancelled.catch(() => {}); await waitFor(() => held);
    abort.abort(); await assert.rejects(cancelled); await waitFor(() => !held);
    assert.equal((await api('capture')).width, 128, 'Closing a watch request cancels its ADB work and frees capture');
    assert(screenCalls > dumps);
    console.log('Android screen watch tests OK (change detection, clock/overlay exclusion, preview, run/manual priority and cancellation)');
  } finally {
    if (sessionId) await api('close').catch(() => {});
    await new Promise(resolve => server.close(resolve));
    await new Promise(resolve => overlayServer.close(resolve));
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
