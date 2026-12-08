const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM } = require('jsdom');
const { buildSite } = require('./scripts/build-site');

async function main() {
  const token = 'a'.repeat(43), origin = 'http://localhost:5182';
  const pairing = { origin, token, expires:Date.now() + 100000 };
  const html = '<div id="startView"><div class="setup"></div></div>';
  const dom = new JSDOM(html, { url:'https://monitor.example/#monitorBridge=' + encodeURIComponent(JSON.stringify(pairing)), runScripts:'outside-only' });
  const w = dom.window, requests = [];
  Object.assign(w, { Headers, AbortController, AbortSignal });
  let streamController;
  w.fetch = async (url, init = {}) => {
    requests.push({ url, init });
    if (url.includes('/api/stream')) {
      const encoded = new TextEncoder().encode('data: {"title":"Türkçe"}\r\n\r\ndata: second\ndata: line\n\n');
      return new Response(new ReadableStream({ start(controller) {
        streamController = controller;
        // Include boundaries inside a UTF-8 sequence and between SSE lines.
        for (let index = 0; index < encoded.length; index += 3) controller.enqueue(encoded.slice(index, index + 3));
      } }), { headers:{ 'Content-Type':'text/event-stream' } });
    }
    return new Response('{"devices":[]}', { headers:{ 'Content-Type':'application/json' } });
  };
  w.eval(fs.readFileSync('monitor-transport.js', 'utf8'));
  const tick = () => new Promise(resolve => setImmediate(resolve));
  try {
    await tick();
    assert.equal(w.location.hash, '', 'Pairing secrets must be removed before any public-host request');
    assert.equal(w.localStorage.length, 0, 'Credentials must not be persisted to localStorage');
    assert(w.sessionStorage.getItem('mobile-monitor-web-bridge:v1'));
    assert.match(w.document.querySelector('[data-bridge-status]').textContent, /Bağlantı kontrol ediliyor/, 'A saved token alone must not be presented as a working connection');
    const response = await w.monitorTransport.fetch('/api/devices'); assert.equal(response.status, 200);
    const request = requests.at(-1);
    assert.equal(request.url, origin + '/api/devices');
    assert.equal(request.init.headers.get('Authorization'), `Bearer ${token}`);
    assert.equal(request.init.credentials, 'omit');
    assert(!request.url.includes(token));
    w.navigator.permissions = { query:async () => ({ state:'denied' }) };
    const count = requests.length;
    await assert.rejects(w.monitorTransport.fetch('/api/devices'), /site ayarlarında/);
    assert.equal(requests.length, count, 'Denied permission must show remediation without firing a request');
    w.navigator.permissions = { query:async () => ({ state:'prompt' }) };
    const beforePrompt = requests.length;
    assert.equal((await w.monitorTransport.fetch('/api/devices')).status, 200);
    assert.equal(requests.length, beforePrompt + 1, 'Prompt state must reach native fetch so the browser can request permission');
    assert.equal(w.document.querySelector('[data-bridge-status]').textContent, 'Bu sekme bilgisayarına bağlı.');
    let ready = 0;
    w.addEventListener('monitor-bridge-ready', () => ready++);
    w.document.querySelector('[data-bridge-connect]').click();
    await tick();
    assert.equal(ready, 1, 'An explicit click must retry an existing pairing and refresh the device list');
    assert.equal(w.document.querySelector('[data-bridge-connect]').disabled, false);
    delete w.navigator.permissions;
    await assert.rejects(w.monitorTransport.fetch('https://other.example/api/devices'));
    const events = [], stream = new w.monitorTransport.EventSource('/api/stream?serial=test');
    stream.onmessage = event => events.push(event.data);
    await tick(); await tick();
    assert.deepEqual(events, ['{"title":"Türkçe"}', 'second\nline']);
    stream.close(); streamController.close(); await tick();
    assert.equal(stream.readyState, 2); assert(stream.controller.signal.aborted);
    assert(w.document.querySelector('[data-bridge-connect]'));
  } finally { w.close(); }
  const unpaired = new JSDOM(html, { url:'https://monitor.example/', runScripts:'outside-only' });
  unpaired.window.fetch = () => { throw new Error('Must not call a device before pairing'); };
  unpaired.window.eval(fs.readFileSync('monitor-transport.js', 'utf8'));
  await assert.rejects(unpaired.window.monitorTransport.fetch('/api/devices'), /Bilgisayarı bağla/);
  unpaired.window.close();
  const files = buildSite();
  assert.deepEqual(fs.readdirSync('dist').sort(), files.sort());
  assert(!fs.existsSync('dist/server.js')); assert(!fs.existsSync('dist/saved-scripts'));
  const page = new JSDOM(fs.readFileSync('dist/index.html', 'utf8'), { url:'https://tarkankaya.github.io/mobile-monitor/' });
  for (const element of page.window.document.querySelectorAll('script[src],link[href]')) {
    assert.equal(new URL(element.src || element.href).pathname.startsWith('/mobile-monitor/'), true, 'All hosted assets must stay under the project path');
  }
  page.window.close();
  const pagesFiles = buildSite('docs', { pages:true });
  assert.deepEqual(fs.readdirSync('docs').sort(), pagesFiles.sort());
  assert(fs.existsSync('docs/.nojekyll'));
  console.log('Monitor transport tests OK (private pairing transfer, API routing, UTF-8 event stream, cancellation, unpaired isolation and frontend-only build)');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
