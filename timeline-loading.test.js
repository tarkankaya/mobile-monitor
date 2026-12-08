const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM } = require('jsdom');

async function main() {
  const dom = new JSDOM(fs.readFileSync('android-ecommerce-event-viewer.html', 'utf8'), { url: 'http://localhost:5174', runScripts: 'outside-only' });
  const w = dom.window, d = w.document;
  w.fetch = async () => ({ ok: true, json: async () => ({ devices: [] }) });
  w.HTMLElement.prototype.scrollIntoView = function () {};
  let now = 0, timerId = 0;
  const timers = new Map();
  w.setTimeout = (callback, delay = 0) => { const id = ++timerId; timers.set(id, { callback, due: now + delay }); return id; };
  w.clearTimeout = id => timers.delete(id);
  w.Date.now = () => now;
  function advance(ms) {
    const until = now + ms;
    while (true) {
      const next = [...timers].filter(([, timer]) => timer.due <= until).sort((a, b) => a[1].due - b[1].due)[0];
      if (!next) break;
      timers.delete(next[0]); now = next[1].due; next[1].callback();
    }
    now = until;
  }
  w.eval(d.querySelector('script:not([src])').textContent + '\nwindow.loadingTest = { state, nodes, addEvent, render, disconnect };');
  const { state, nodes, addEvent, render, disconnect } = w.loadingTest;
  const emit = (id, title = id) => addEvent({ id, title, type: 'ecommerce', platform: 'android', serial: 'emulator',
    time: '2026-12-08T10:00:00Z', params: { item_id: id }, raw: id });
  const busy = () => nodes.timelineContent.getAttribute('aria-busy') === 'true';
  emit('selected'); render(); advance(200);
  const row = d.querySelector('[data-id="selected"]');
  const detail = nodes.detailBody.firstElementChild;
  const checkbox = row.querySelector('input'); checkbox.focus();
  for (let i = 0; i < 40; i++) emit(`burst-${i}`);
  assert(busy());
  assert(nodes.timelineLoader.classList.contains('is-loading'));
  assert.equal(nodes.eventRows.querySelectorAll('[data-id]').length, 1, 'Keep the previous list visible while collecting the burst');
  advance(599);
  assert.equal(nodes.eventRows.querySelectorAll('[data-id]').length, 1);
  advance(1);
  assert.equal(nodes.eventRows.querySelectorAll('[data-id]').length, 41, 'Commit the complete burst together');
  assert.equal(d.querySelector('[data-id="selected"]'), row);
  assert.equal(d.activeElement, checkbox, 'Live commits preserve keyboard focus');
  assert.equal(nodes.detailBody.firstElementChild, detail, 'Unrelated events must not rebuild the inspected detail');
  advance(200); assert(!busy());
  checkbox.click(); assert(state.exportIds.has('selected'));
  checkbox.click(); assert(!state.exportIds.has('selected'), 'Delegated controls fire exactly once after repeated commits');

  emit('group-a', 'repeated'); emit('group-b', 'repeated'); advance(600);
  let groupButton = [...d.querySelectorAll('[data-event-group]')].find(button => button.textContent.includes('repeated'));
  groupButton.click();
  const focusedGroup = groupButton;
  groupButton.focus();
  emit('group-c', 'repeated'); advance(600);
  groupButton = [...d.querySelectorAll('[data-event-group]')].find(button => button.textContent.includes('repeated'));
  assert.equal(groupButton, focusedGroup, 'Updating a group count must preserve its button');
  assert.equal(d.activeElement, focusedGroup);
  assert(groupButton.textContent.includes('×3'));
  assert.equal(groupButton.getAttribute('aria-expanded'), 'true');
  assert.equal(d.querySelectorAll('[data-id^="group-"]').length, 3);

  // Continuous input must still commit regularly and keep one calm activity icon.
  for (let i = 0; i < 14; i++) { emit(`continuous-${i}`); advance(100); assert(busy()); }
  assert(d.querySelector('[data-id="continuous-0"]'), 'Continuous input cannot postpone the commit indefinitely');
  advance(800); assert(!busy());
  emit('clear-pending'); nodes.clearButton.click(); advance(1000);
  assert.equal(nodes.eventRows.children.length, 0);
  assert(!busy());
  emit('disconnect-pending'); disconnect();
  assert.equal(state.renderTimer, null);
  assert(!busy());
  dom.window.close();
  console.log('Timeline loading tests OK (bounded batches, spinner, stable rows/detail/focus, grouped controls, clear and disconnect)');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
