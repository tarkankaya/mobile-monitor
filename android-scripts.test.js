const assert = require('node:assert/strict');
const { parseHierarchy, validateSteps, findTarget, validateRepeat, repeatCycles } = require('./android-scripts');

const xml = `<?xml version="1.0"?><hierarchy rotation="0">
<node text="Ürün &amp; fiyat &#x20ba;" resource-id="app:id/buy" content-desc="Satın al &quot;ürün&quot;" class="android.widget.Button" package="app" clickable="true" enabled="true" bounds="[10,20][110,90]" />
<node text="Gizli" bounds="[0,0][0,0]" />
<node text="Overlay" package="com.mobilemonitor.highlight" bounds="[0,0][100,100]" />
</hierarchy>`;
const nodes = parseHierarchy(xml);
assert.equal(nodes.length, 1);
assert.equal(nodes[0].text, 'Ürün & fiyat ₺');
assert.equal(nodes[0].description, 'Satın al "ürün"');
assert.deepEqual(nodes[0].bounds, { left:10, top:20, right:110, bottom:90 });
assert.throws(() => parseHierarchy('ERROR: null root node'), /ekran ağacı/);

const target = { x:.5, y:.5, width:1080, height:2400, selector:{ resourceId:'app:id/buy', text:'Ürün' } };
assert.equal(validateSteps([{ type:'tap', target, seconds:5 }])[0].seconds, 5);
assert.equal(validateSteps([{ type:'waitFor', target, timeout:30 }])[0].target.width, 1080);
assert.throws(() => validateSteps([{ type:'wait', seconds:-1 }]), /Bekleme/);
assert.throws(() => validateSteps([{ type:'wait', seconds:NaN }]), /Bekleme/);
assert.throws(() => validateSteps([{ type:'tap', target:{ ...target, x:Infinity } }]), /hedef/);
assert.throws(() => validateSteps([{ type:'tap', target:{ ...target, width:undefined } }]), /boyutu/);
assert.throws(() => validateSteps([{ type:'waitFor', target:{ ...target, selector:{} }, timeout:5 }]), /kimliği/);
assert.throws(() => validateSteps([{ type:'waitFor', target, timeout:0 }]), /Zaman aşımı/);
assert.throws(() => validateSteps([{ type:'shell', command:'rm' }]), /türü/);
assert.throws(() => validateSteps(Array(101).fill({ type:'wait', seconds:0 })), /100/);
assert.throws(() => validateSteps([]), /100/);

const repeated = [
  { ...nodes[0], text:'Ürün', bounds:{ left:10, top:0, right:110, bottom:100 } },
  { ...nodes[0], text:'Ürün', bounds:{ left:10, top:800, right:110, bottom:900 } }
];
assert.equal(findTarget(repeated, { ...target, y:.85 }, 120, 1000), repeated[1]);
assert.equal(findTarget(repeated, { ...target, selector:{ resourceId:'missing' } },120,1000), null);
assert.equal(findTarget(repeated, { ...target, selector:{} },120,1000), null);
assert.equal(findTarget(repeated.map(n => ({ ...n, enabled:false })),target,120,1000),null);
async function testRepeats() {
  assert.deepEqual(validateRepeat({}), { repeat:false, repeatDelay:1 });
  assert.deepEqual(validateRepeat({ repeat:true, repeatDelay:2.5 }), { repeat:true, repeatDelay:2.5 });
  assert.throws(() => validateRepeat({ repeat:'true' }), /tekrar/);
  for (const repeatDelay of [-1, 301, Infinity, NaN, '2']) assert.throws(() => validateRepeat({ repeat:true, repeatDelay }), /Turlar/);
  const makeRun = repeat => ({ controller:new AbortController(), repeat, repeatDelay:0, cycle:0, cyclesCompleted:0, current:0, completed:0 });
  const once = makeRun(false);
  let rounds = 0;
  await repeatCycles(once, async () => { rounds++; }, async () => { assert.fail('Single run must not wait for another round'); });
  assert.equal(rounds,1); assert.equal(once.cyclesCompleted,1);

  const looping = makeRun(true);
  const progress = [];
  const stop = setTimeout(() => looping.controller.abort(),230);
  try {
    await assert.rejects(repeatCycles(looping, async () => {
      progress.push({ cycle:looping.cycle, completed:looping.completed });
      looping.completed = 2;
    }, async ms => {
      assert(ms >= 100, 'Zero-delay rounds must yield to the Stop request');
      await new Promise(resolve => setTimeout(resolve,ms));
      if (looping.controller.signal.aborted) throw new Error('Stopped');
    }), /Stopped|Durduruldu/);
  } finally { clearTimeout(stop); }
  assert(progress.length>=2, 'The full script must actually repeat');
  assert(progress.every((p,i) => p.cycle === i+1 && p.completed === 0));
  assert.equal(looping.cyclesCompleted,progress.length);
  const stoppedRounds = progress.length;
  await new Promise(resolve => setTimeout(resolve,30));
  assert.equal(progress.length,stoppedRounds,'Stop must prevent subsequent rounds');

  const failing = makeRun(true);
  await assert.rejects(repeatCycles(failing, async () => {
    if (failing.cycle === 2) throw new Error('Target missing');
  }, async () => {}), /Target missing/);
  assert.equal(failing.cycle,2); assert.equal(failing.cyclesCompleted,1);
  const cancelled = makeRun(true); cancelled.controller.abort();
  await assert.rejects(repeatCycles(cancelled, async () => assert.fail('Cancelled run must not start'), async () => {}), /Durduruldu/);
  console.log('Android script tests OK (repetition, cancellation, round progress, stop on error)');
}
testRepeats().catch(error => { console.error(error); process.exitCode=1; });
