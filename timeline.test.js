const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM } = require('jsdom');

async function main() {
  const dom = new JSDOM(fs.readFileSync('android-ecommerce-event-viewer.html', 'utf8'), {
    url: 'http://localhost:5174', runScripts: 'outside-only'
  });
  const w = dom.window, d = w.document;
  w.fetch = async () => ({ ok: true, json: async () => ({ devices: [] }) });
  w.HTMLElement.prototype.scrollIntoView = function () {};
  const copied = [];
  Object.defineProperty(w.navigator, 'clipboard', { value: { writeText: async text => copied.push(text) } });
  w.eval(d.querySelector('script:not([src])').textContent + '\nwindow.monitorTest = { state, nodes, addEvent, render, groupEvents };');
  const { state, nodes, addEvent, render, groupEvents } = w.monitorTest;
  const emit = (id, extra = {}) => addEvent({ id, type: 'analytics', title: 'screen_view',
    platform: 'android', serial: 'emulator-5554', time: '2026-11-11T10:00:00.000Z',
    detail: 'Ürün', raw: `Logging event ${id}`, params: { screen_name: 'Product', count: 0, enabled: false, price: '719.90', items: [{ item_id: 'A' }] }, ...extra });
  const tick = () => new Promise(resolve => setImmediate(resolve));
  const groupButton = name => [...d.querySelectorAll('[data-event-group]')].find(button => button.textContent.includes(name));
  assert.equal(d.querySelector('.stats'), null);
  assert.equal(nodes.typeFilter.value, 'useful');
  emit('connection', { type: 'connected' });
  emit('empty', { params: {}, detail: 'No parameters' });
  render();
  assert.equal(state.filtered.length, 0);
  assert(nodes.emptyState.textContent.includes('Verisiz'));
  emit('first');
  emit('second', { time: '2026-11-11T10:00:03.000Z' });
  emit('third', { params: { screen_name: 'Product', count: 1, enabled: false, items: [{ item_id: 'B' }] } });
  emit('third');
  render();
  assert.equal(state.events.length, 4, 'All unique records survive, even identical payloads');
  assert.equal(d.querySelectorAll('[data-event-group]').length, 1, 'Only the adjacent burst has a heading');
  assert.equal(d.querySelectorAll('tr[data-id]').length, 0, 'Groups start collapsed');
  assert(groupButton('screen_view').textContent.includes('×3'));
  groupButton('screen_view').click();
  assert.equal(groupButton('screen_view').getAttribute('aria-expanded'), 'true');
  assert.deepEqual([...d.querySelectorAll('tr[data-id]')].map(row => row.dataset.id), ['first', 'second', 'third']);
  assert(nodes.eventRows.textContent.includes('Aynı içerikle yeniden tetiklendi'));
  assert(nodes.eventRows.textContent.includes('Değişen alanlar: count'));
  d.querySelector('[data-id="second"]').click();
  assert(nodes.detailBody.querySelector('.occurrence-position').textContent.includes('2. tetiklenme / 3'));
  assert(!nodes.detailBody.querySelector('.fields'), 'Details use vertical entries');
  const field = key => [...d.querySelectorAll('[data-copy-entry]')].find(button => button.querySelector('.detail-entry-key').textContent === key);
  assert.equal(field('items[0].item_id').querySelector('.detail-entry-value').textContent, '"A"');
  field('count').click(); await tick();
  assert.equal(copied.at(-1), '0');
  field('enabled').click(); await tick();
  assert.equal(copied.at(-1), 'false');
  field('price').click(); await tick();
  assert.equal(copied.at(-1), '719.90', 'Copy retains the source decimal representation');
  d.querySelector('[data-copy-all]').click(); await tick();
  assert(copied.at(-1).includes('items[0].item_id: "A"'));
  assert(copied.at(-1).includes('Tetiklenme: 2 / 3'));
  d.querySelector('[data-occurrence="next"]').click();
  assert.equal(state.selectedId, 'third');
  assert.equal(d.querySelector('[data-occurrence="next"]').disabled, true);
  assert(nodes.detailBody.textContent.includes('items[0].item_id'));
  d.querySelector('[data-occurrence="previous"]').click();
  assert.equal(state.selectedId, 'second');
  d.querySelector('[data-pick-id="second"]').click();
  assert(state.exportIds.has('second'));
  assert.equal(state.selectedId, 'second');
  emit('live', { params: { screen_name: 'Product', count: 2 } });
  render();
  assert.equal(groupButton('screen_view').getAttribute('aria-expanded'), 'true');
  assert.equal(state.selectedId, 'second', 'Incoming records preserve the inspected occurrence');
  assert.equal(d.querySelectorAll('tr[data-id]').length, 4);
  nodes.detailSearch.value = 'Logging event'; render();
  assert(nodes.detailBody.querySelector('details').open);
  nodes.detailSearch.value = '';
  nodes.searchInput.value = 'not-a-real-event'; render();
  assert.equal(state.selectedId, '');
  assert.equal(nodes.eventRows.children.length, 0);
  nodes.searchInput.value = ''; nodes.typeFilter.value = ''; render();
  assert.equal(state.filtered.length, 5, 'The empty record remains available in all records');
  nodes.typeFilter.value = 'useful';
  emit('other', { type:'ecommerce', title:'add_to_cart', params:{item_id:'A'} });
  emit('after-other');
  assert.equal(state.events[0].burstId, state.events.find(e => e.id === 'first').burstId, 'Matching events within five seconds share a group even with other events between them');
  emit('five-minutes', {time:'2026-11-11T10:05:00Z'});
  assert.notEqual(state.events[0].burstId, state.events[1].burstId, 'A five-minute timestamp gap starts a new burst');
  emit('page', {type:'load', title:'Screen loaded', detail:'com.shop/.Cart'});
  emit('cart-screen', {time:'2026-11-11T10:05:01Z', params:{screen_name:'Cart'}});
  const cartPage = state.events[0].groupId;
  assert.equal(cartPage, state.events[1].groupId, 'Native load and matching screen_view describe the same page');
  emit('back-to-product', {time:'2026-11-11T10:05:02Z'});
  assert.notEqual(state.events[0].groupId, cartPage, 'screen_view alone detects page changes');
  assert.notEqual(state.events[0].burstId, state.events.find(e => e.id === 'first').burstId, 'Returning to a page never reopens an old burst');
  render();
  assert.equal(d.querySelectorAll('.page-separator').length, 3, 'Page sections have visible dividing lines');
  assert.equal(groupEvents(state.filtered).find(g => g.events.some(e => e.id === 'five-minutes')).events.length, 1);
  nodes.typeFilter.value = 'analytics'; render();
  assert.equal(groupEvents(state.filtered).find(g => g.events.some(e => e.id === 'after-other')).events.length, 5, 'Filtering preserves the five-second group across other event types');
  nodes.clearButton.click();
  assert.equal(state.events.length, 0);
  assert.equal(state.expandedEventKeys.size, 0);

  const realNow = w.Date.now;
  let now = realNow();
  w.Date.now = () => now;
  emit('receive-first');
  now += 5001;
  emit('receive-later');
  assert.notEqual(state.events[0].burstId, state.events[1].burstId, 'Receive-time gaps split records even when source timestamps repeat');
  nodes.clearButton.click();
  emit('window-first');
  now += 3000; emit('window-second', {time:'2026-11-11T10:00:03Z'});
  now += 3000; emit('window-third', {time:'2026-11-11T10:00:06Z'});
  assert.equal(state.events[1].burstId, state.events[2].burstId);
  assert.notEqual(state.events[0].burstId, state.events[1].burstId, 'Continuous echoes cannot grow a burst beyond five seconds');
  w.Date.now = realNow;
  nodes.clearButton.click();
  nodes.typeFilter.value = 'useful';
  emit('actual-screen', {params:{'ga_screen(_sn)':'Catalog Screen'}});
  const actualPage = state.events[0].groupId;
  const diagnosticUrl = 'https://console.firebase.google.com/project/defacto-flutter-app/performance/app/android:com.defacto.android/troubleshooting/trace/DURATION_TRACE/tr_native_catalog_page_load?utm_source=perf-android-sdk&utm_medium=android-ide';
  emit('old-server-diagnostic', {type:'page',title:'Page event',detail:diagnosticUrl,params:undefined});
  emit('after-diagnostic', {type:'ecommerce',title:'view_item',params:{item_id:'A'}});
  render();
  assert.equal(state.events[0].groupId, actualPage, 'A diagnostic link cannot replace the actual screen context');
  assert.equal(state.filtered.length, 2, 'Legacy diagnostic page events are hidden from the clean view');
  assert.equal(d.querySelectorAll('.page-separator').length, 1);
  assert(d.querySelector('.page-separator').textContent.includes('Catalog Screen'), 'Firebase verbose screen-name aliases identify the real page');
  nodes.typeFilter.value = ''; render();
  d.querySelector('[data-id="old-server-diagnostic"]').click();
  assert(nodes.detailBody.textContent.includes(diagnosticUrl), 'The full diagnostic address remains inspectable in all records');
  const promoted = state.events.find(e => e.id === 'after-diagnostic');
  const legacy = state.events.find(e => e.id === 'old-server-diagnostic');
  for (const record of [promoted, legacy]) {
    record.groupId = 'old-server-diagnostic';
    record.groupTitle = `Page: ${diagnosticUrl}}`;
    record.pageKey = diagnosticUrl;
  }
  state.currentGroupId = legacy.id;
  state.currentGroupTitle = `Page: ${diagnosticUrl}}`;
  state.exportIds.add(promoted.id);
  state.selectedId = promoted.id;
  render();
  assert.equal(state.events.length, 3, 'Repair preserves captured records');
  assert.equal(promoted.groupId, actualPage, 'An already contaminated record is reassigned to the real page');
  assert.equal(state.currentGroupTitle, 'Catalog Screen');
  assert(![...d.querySelectorAll('.page-separator')].some(row => row.textContent.includes('firebase.google.com')), 'Stale report URLs cannot survive in page headers, including all-records mode');
  assert.equal(state.selectedId, promoted.id);
  assert(state.exportIds.has(promoted.id));
  emit('sdk-url-screen', {params:{screen_name:diagnosticUrl}});
  assert.equal(state.currentGroupTitle, 'Catalog Screen', 'A diagnostic address inside SDK screen fields is not a page name');
  emit('exact-values', {title:'value_accuracy',params:{
    empty:'', actual_null:null, text_null:'null', text_zero:'0', text_false:'false',
    zero:0, disabled:false, whitespace:'  ', array:[], object:{},
    json_text:'{"id":1}', quoted_text:'"quoted"', missing:undefined
  }});
  state.selectedId = 'exact-values'; render();
  const expected = {
    empty:'""', actual_null:'null', text_null:'"null"', text_zero:'"0"', text_false:'"false"',
    zero:'0', disabled:'false', whitespace:'"  "', array:'[]', object:'{}',
    json_text:JSON.stringify('{"id":1}'), quoted_text:JSON.stringify('"quoted"')
  };
  for (const [key, value] of Object.entries(expected)) {
    assert.equal(field(key).querySelector('.detail-entry-value').textContent, value, `${key} retains its actual type and value`);
  }
  assert.equal(field('missing'), undefined, 'An absent value is never fabricated as empty text or null');
  assert(!nodes.detailBody.textContent.includes('(boş)'));
  field('empty').click(); await tick(); assert.equal(copied.at(-1), '');
  field('actual_null').click(); await tick(); assert.equal(copied.at(-1), 'null');
  field('json_text').click(); await tick(); assert.equal(copied.at(-1), '{"id":1}');
  d.querySelector('[data-copy-all]').click(); await tick();
  for (const [key, value] of Object.entries(expected)) assert(copied.at(-1).includes(`${key}: ${value}`));
  const body = JSON.stringify(JSON.stringify({empty:'', nil:null, text_null:'null', json_text:'{"id":1}'}));
  emit('body-values', {title:'body_accuracy',params:{requestBody:body}});
  state.selectedId = 'body-values'; render();
  assert.equal(field('requestBody.empty').querySelector('.detail-entry-value').textContent, '""');
  assert.equal(field('requestBody.nil').querySelector('.detail-entry-value').textContent, 'null');
  assert.equal(field('requestBody.text_null').querySelector('.detail-entry-value').textContent, '"null"');
  assert.equal(field('requestBody.json_text').querySelector('.detail-entry-value').textContent, JSON.stringify('{"id":1}'));
  assert.equal(state.events[0].params.requestBody, body, 'Structured display does not change the captured HTTP body');
  dom.window.close();
  console.log('Timeline tests OK (interleaved events within five seconds, page boundaries, fixed time windows, copy, live updates)');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
