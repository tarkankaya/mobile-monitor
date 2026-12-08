const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM } = require('jsdom');

async function main() {
  const dom = new JSDOM(fs.readFileSync('android-ecommerce-event-viewer.html', 'utf8'), { url:'http://localhost:5174', runScripts:'outside-only', pretendToBeVisual:true });
  const w = dom.window, d = w.document, requests = [];
  const $ = selector => d.querySelector(selector), tick = () => new Promise(resolve => setImmediate(resolve));
  w.HTMLElement.prototype.scrollIntoView = function () {};
  w.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  w.HTMLDialogElement.prototype.show = function () { this.open = true; };
  w.HTMLDialogElement.prototype.close = function () { this.open = false; };
  w.state = { source:{}, selectedPlatform:'android', selectedDevice:'emulator', selectedPackage:'com.example.app' };
  w.nodes = { monitorView:$('#monitorView') };
  let now = 0, timerId = 0, hidden = false;
  w.Date.now = () => now;
  Object.defineProperty(d, 'hidden', { get:() => hidden });
  const timers = new Map();
  w.setTimeout = (callback, ms = 0) => { const id = ++timerId; timers.set(id, { callback, due:now + ms }); return id; };
  w.clearTimeout = id => timers.delete(id);
  w.setInterval = (callback, ms) => { const id = ++timerId; timers.set(id, { callback, due:now + ms, repeat:ms }); return id; };
  w.clearInterval = id => timers.delete(id);
  async function advance(ms) {
    const until = now + ms;
    for (;;) {
      const item = [...timers].filter(([, timer]) => timer.due <= until).sort((a, b) => a[1].due - b[1].due)[0];
      if (!item) break;
      const [id, timer] = item; now = timer.due;
      if (timer.repeat) timer.due += timer.repeat; else timers.delete(id);
      timer.callback(); await tick(); await tick();
    }
    now = until;
  }
  const snapshot = name => ({ sessionId:'auto-session', width:1080, height:2400, image:`data:image/png;base64,${name}`, structureRevision:name, imageRevision:name,
    nodes:[{ bounds:{ left:100, top:100, right:900, bottom:300 }, resourceId:`app:id/${name}`, text:name, description:'', className:'Button', packageName:'app', clickable:true, enabled:true }] });
  let current = snapshot('Product'), runStatus = { status:'idle' }, hold = false, release, aborted = 0, errorStatus = 0, hoverFault = false;
  w.fetch = async (url, options = {}) => {
    if (url.startsWith('/api/scripts')) return { ok:true, json:async () => ({ scripts:[], warnings:[] }) };
    const action = url.split('/').pop(), body = JSON.parse(options.body); requests.push({ action, body });
    if (action === 'highlight' && hoverFault) return { ok:false, status:502, json:async () => ({ error:'Emülatör vurgusu: connect ECONNREFUSED 127.0.0.1:55108' }) };
    if (action === 'check' && hold) {
      hold = false;
      return new Promise((resolve, reject) => {
        release = () => resolve({ ok:true, json:async () => current });
        options.signal.addEventListener('abort', () => { aborted++; reject(Object.assign(new Error('Aborted'), { name:'AbortError' })); }, { once:true });
      });
    }
    if (action === 'check' && errorStatus) { const status = errorStatus; errorStatus = 0; return { ok:false, status, json:async () => ({ error:'Watch failed' }) }; }
    if (action === 'run') runStatus = { status:'running', current:0, completed:0, total:body.steps.length, message:'Çalışıyor' };
    if (action === 'stop') runStatus = { ...runStatus, status:'stopped', message:'Durduruldu' };
    const result = action === 'status' ? runStatus : action === 'open' || action === 'capture' ? current
      : action === 'check' ? body.structureRevision === current.structureRevision ? { unchanged:true } : current : { ok:true };
    return { ok:true, json:async () => result };
  };
  const count = action => requests.filter(request => request.action === action).length;
  w.eval(fs.readFileSync('script-builder.js', 'utf8'));
  $('#scriptButton').click(); await tick(); await tick();
  assert.equal($('[data-auto-refresh]').checked, true);
  const phone = $('.script-phone');
  Object.defineProperties(phone, { clientWidth:{ value:270 }, clientHeight:{ value:600 }, clientLeft:{ value:7 }, clientTop:{ value:7 } });
  phone.getBoundingClientRect = () => ({ left:0, top:0, width:284, height:614 });
  const pointer = type => phone.dispatchEvent(new w.MouseEvent(type, { clientX:132, clientY:57, bubbles:true }));
  pointer('click');
  const firstStep = $('.script-step'), firstWire = $('.script-wire');
  await advance(1500);
  assert.equal(count('check'), 1);
  assert.equal($('.script-wire'), firstWire, 'Unchanged screens must not redraw the map');
  assert.equal($('.script-step'), firstStep, 'Screen checks must not rebuild or alter script steps');
  current = snapshot('Cart'); await advance(1500);
  pointer('click');
  assert.equal(d.querySelectorAll('.script-step').length, 2);
  assert(d.querySelectorAll('.script-step-target')[0].textContent.includes('Product'));
  assert(d.querySelectorAll('.script-step-target')[1].textContent.includes('Cart'));
  assert.equal($('[data-save-state]').textContent, 'Kaydedilmedi');
  const checksBeforePause = count('check');
  $('[data-minimize]').click(); await advance(5000); assert.equal(count('check'), checksBeforePause);
  $('[data-minimize]').click(); await advance(0); assert.equal(count('check'), checksBeforePause + 1);
  hidden = true; d.dispatchEvent(new w.Event('visibilitychange')); const hiddenCount = count('check');
  await advance(5000); assert.equal(count('check'), hiddenCount);
  hidden = false; d.dispatchEvent(new w.Event('visibilitychange')); await advance(0); assert.equal(count('check'), hiddenCount + 1);
  $('[data-auto-refresh]').click(); const manualOnly = count('check'); await advance(5000); assert.equal(count('check'), manualOnly);
  $('[data-auto-refresh]').click(); await advance(0); assert.equal(count('check'), manualOnly + 1);
  hold = true; await advance(1500); const beforeManual = aborted;
  $('[data-refresh]').click(); await tick(); await tick();
  assert.equal(aborted, beforeManual + 1); assert.equal(count('capture'), 1);
  assert.equal($('[data-refresh]').disabled, false);
  hold = true; await advance(1500);
  $('[data-run]').click(); await tick(); await tick();
  assert.equal($('[data-stop]').disabled, false);
  const duringRun = count('check'); await advance(5000); assert.equal(count('check'), duringRun);
  $('[data-stop]').click(); await tick(); await tick(); await advance(0);
  assert.equal(count('check'), duringRun + 1, 'A stopped run immediately checks the resulting screen');
  hold = true; await advance(1500); pointer('pointerdown'); current = snapshot('Checkout'); release(); await tick();
  assert($('.script-target-info').textContent !== 'Checkout');
  pointer('pointerup'); pointer('click'); await advance(0);
  assert(d.querySelectorAll('.script-step-target')[2].textContent.includes('Cart'), 'A press that started on the old map keeps that exact target');
  pointer('click');
  assert(d.querySelectorAll('.script-step-target')[3].textContent.includes('Checkout'), 'A new target uses the refreshed screen after pointer release');
  errorStatus = 503; await advance(1500);
  assert($('.script-screen-status').classList.contains('error'));
  const failedCount = count('check'); await advance(2999); assert.equal(count('check'), failedCount);
  await advance(1); assert.equal(count('check'), failedCount + 1);
  assert(!$('.script-screen-status').classList.contains('error'));
  const mainStatus = $('.script-status').textContent;
  hoverFault = true; pointer('pointerenter'); await tick();
  const failedHovers = count('highlight');
  await advance(4500);
  assert.equal(count('highlight'), failedHovers, 'A broken native highlight must back off instead of retrying every 450 ms');
  assert.equal($('.script-status').textContent, mainStatus, 'Transport failures must not overwrite editor messages repeatedly');
  assert(!$('.script-screen-status').textContent.includes('ECONNREFUSED'));
  hoverFault = false; await advance(1000);
  assert(count('highlight') > failedHovers);
  assert(!$('.script-screen-status').classList.contains('error'), 'Successful reconnection clears the connection warning');
  hold = true; await advance(1500); const beforeClose = aborted;
  w.scriptBuilder.disconnect(); await tick(); assert.equal(aborted, beforeClose + 1);
  const closedCount = count('check'); await advance(10000); assert.equal(count('check'), closedCount);
  assert.equal($('dialog').open, false);
  dom.window.close();
  console.log('Script auto-refresh tests OK (new targets, unchanged DOM, pointer safety, pause/resume, run/manual priority, retry and cleanup)');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
