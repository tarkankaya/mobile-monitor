const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM } = require('jsdom');
const { parseForegroundPackage } = require('./server');

async function main() {
  assert.equal(parseForegroundPackage('topResumedActivity=ActivityRecord{abc u0 com.shop.android/.Product t17}'), 'com.shop.android');
  assert.equal(parseForegroundPackage('mResumedActivity: ActivityRecord{abc u0 com.shop/com.shop.MainActivity t1}'), 'com.shop');
  assert.equal(parseForegroundPackage('mCurrentFocus=Window{abc u0 com.shop/.MainActivity}'), 'com.shop');
  assert.equal(parseForegroundPackage('mCurrentFocus=null\nnot an activity com.other/.MainActivity'), '');
  assert.equal(parseForegroundPackage('mCurrentFocus=Window{abc u0 com.keyboard/.Ime}\n mResumedActivity: ActivityRecord{abc u0 com.shop/.MainActivity}'), 'com.shop');

  const dom = new JSDOM(fs.readFileSync('android-ecommerce-event-viewer.html', 'utf8'), {
    url: 'http://localhost:5174', runScripts: 'outside-only'
  });
  const w = dom.window, d = w.document, requests = [], sources = [];
  const tick = () => new Promise(resolve => setImmediate(resolve));
  w.fetch = async url => {
    requests.push(url);
    assert.equal(url, '/api/devices', 'Startup must not enumerate installed apps');
    return { ok: true, json: async () => ({ devices: [
      { serial: 'emulator-5554', state: 'device', platform: 'android', label: 'Android' },
      { serial: 'iphone', state: 'device', platform: 'ios', label: 'iPhone' },
      { serial: 'wifi-proxy', state: 'device', platform: 'proxy', label: 'Wi-Fi proxy' }
    ] }) };
  };
  w.EventSource = class {
    constructor(url) { this.url = url; sources.push(this); }
    close() { this.closed = true; }
    emit(event) { this.onmessage({ data: JSON.stringify(event) }); }
  };
  w.eval(d.querySelector('script:not([src])').textContent + '\nwindow.flow = { state, nodes };');
  await tick();
  const { state, nodes } = w.flow;
  let availabilityUpdates = 0, disconnects = 0;
  w.scriptBuilder = { updateAvailability() { availabilityUpdates++; }, disconnect() { disconnects++; } };
  assert.equal(d.querySelector('#appSelect'), null);
  assert.equal(d.querySelector('#compactButton'), null);
  assert.equal(nodes.connectButton.disabled, false);
  nodes.connectButton.click();
  assert.equal(nodes.monitorView.style.display, 'grid');
  assert.equal(new URL(sources[0].url, w.location).searchParams.get('package'), '');
  sources[0].emit({ type: 'connected', packageName: 'com.shop.android' });
  assert.equal(state.selectedPackage, 'com.shop.android');
  assert(nodes.connectedDevice.textContent.includes('com.shop.android'));
  assert.equal(state.events.length, 0);
  assert.equal(availabilityUpdates, 1);
  nodes.disconnectButton.click();
  assert.equal(sources[0].closed, true);
  assert.equal(state.source, null);
  assert.equal(nodes.startView.style.display, 'grid');
  assert(disconnects > 0);

  for (const [serial, platform] of [['iphone', 'ios'], ['wifi-proxy', 'proxy'], ['emulator-5554', 'android']]) {
    nodes.deviceSelect.value = serial;
    nodes.deviceSelect.dispatchEvent(new w.Event('change'));
    assert.equal(nodes.connectButton.disabled, false);
    assert.equal(state.selectedPlatform, platform);
    nodes.connectButton.click();
    const stream = sources.at(-1);
    assert.equal(new URL(stream.url, w.location).searchParams.get('platform'), platform);
    stream.emit({ type: 'connected' });
    assert.equal(state.selectedPackage, '', 'An earlier app must never survive reconnect');
    if (platform === 'android') assert(nodes.streamStatus.textContent.includes('could not be detected'));
    nodes.disconnectButton.click();
  }
  assert.equal(requests.length, 1);
  dom.window.close();
  console.log('Browser flow tests OK (device-only setup, foreground app, reconnect, iOS and proxy)');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
