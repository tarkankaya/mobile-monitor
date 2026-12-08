// Opt-in smoke test: use a disposable emulator, never a personal device.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn, execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { PNG } = require('pngjs');
const { resolveAdbPath } = require('./server');
const serial = process.env.ANDROID_SCRIPT_TEST_SERIAL;
const packageName = process.env.ANDROID_SCRIPT_TEST_PACKAGE || 'com.google.android.deskclock';
if (!serial || !/^emulator-\d+$/.test(serial)) throw new Error('Set ANDROID_SCRIPT_TEST_SERIAL to a disposable emulator serial.');
const port = 5189;
const server = spawn(process.execPath, ['server.js'], { cwd:__dirname, env:{ ...process.env, PORT:String(port) }, windowsHide:true, stdio:['ignore','pipe','pipe'] });
let sessionId, heartbeat;
const delay = ms => new Promise(resolve => setTimeout(resolve,ms));
async function api(action, data = {}, expected = 200) {
  const response = await fetch(`http://127.0.0.1:${port}/api/android-script/${action}`, { method:'POST', headers:{ 'Content-Type':'application/json' }, body:JSON.stringify({ sessionId, ...data }) });
  const result = await response.json();
  assert.equal(response.status, expected, JSON.stringify(result));
  return result;
}
async function untilDone() {
  const end = Date.now()+40000;
  while (Date.now()<end) { const status = await api('status'); if (status.status !== 'running') return status; await delay(200); }
  throw new Error('Script timeout');
}
async function main() {
  await new Promise((resolve,reject) => {
    const timer = setTimeout(() => reject(new Error('Server startup timeout')),5000);
    server.stdout.on('data',data => { if (String(data).includes('Mobile event monitor running')) { clearTimeout(timer); resolve(); } });
    server.once('error',reject); server.once('exit',code => reject(new Error(`Server exit ${code}`)));
  });
  await promisify(execFile)(resolveAdbPath(),['-s',serial,'shell','cmd','statusbar','collapse'],{windowsHide:true});
  await promisify(execFile)(resolveAdbPath(),['-s',serial,'shell','monkey','-p',packageName,'-c','android.intent.category.LAUNCHER','1'],{windowsHide:true});
  let initial = await api('open',{ platform:'android', serial, packageName });
  sessionId = initial.sessionId;
  heartbeat = setInterval(() => api('status').catch(() => {}),2000);
  // Slow first boots can display an ANR dialog, which Android intentionally places above overlays.
  for (let retry=0;retry<3;retry++) {
    const waitButton = initial.nodes.find(n=>n.resourceId==='android:id/aerr_wait');
    if (!waitButton) break;
    await promisify(execFile)(resolveAdbPath(),['-s',serial,'shell','input','tap',String(Math.floor((waitButton.bounds.left+waitButton.bounds.right)/2)),String(Math.floor((waitButton.bounds.top+waitButton.bounds.bottom)/2))],{windowsHide:true});
    initial = await api('capture');
  }
  assert(initial.width>0 && initial.height>0 && initial.nodes.length>0, initial.hierarchyWarning || 'Empty Android hierarchy');
  await api('open',{ platform:'ios', serial, packageName },400);
  await api('run',{ steps:[{type:'shell'}] },400);
  const highlight = {bounds:{left:100,top:300,right:500,bottom:600}};
  await api('highlight',highlight);
  const artifacts = path.join(__dirname,'test-artifacts'); fs.mkdirSync(artifacts,{recursive:true});
  const maintain = setInterval(() => api('highlight',highlight).catch(()=>{}),400);
  let screenshot, highlighted = 0;
  try {
    // The acknowledgment precedes Android's next composed frame, especially on first draw.
    const deadline = Date.now()+6000;
    do {
      await delay(250);
      screenshot = (await promisify(execFile)(resolveAdbPath(),['-s',serial,'exec-out','screencap','-p'],{windowsHide:true,encoding:'buffer',maxBuffer:24*1024*1024})).stdout;
      const pixels = PNG.sync.read(screenshot);
      highlighted = 0;
      for (let y=300;y<600;y++) for (let x=100;x<500;x++) {
        const offset = (y*pixels.width+x)*4;
        if (pixels.data[offset]<90 && pixels.data[offset+1]>100 && pixels.data[offset+2]>80 && pixels.data[offset+2]<210) highlighted++;
      }
    } while (highlighted<=200 && Date.now()<deadline);
  } finally { clearInterval(maintain); }
  fs.writeFileSync(path.join(artifacts,'android-highlight.png'),screenshot);
  assert(highlighted>200, 'Native highlight is not visible. Dismiss Android system/permission dialogs and retry.');
  const targetNode = initial.nodes.find(n => n.enabled && (n.resourceId || n.text || n.description));
  assert(targetNode);
  const target = { x:(targetNode.bounds.left+targetNode.bounds.right)/2/initial.width, y:(targetNode.bounds.top+targetNode.bounds.bottom)/2/initial.height, width:initial.width, height:initial.height,
    selector:{resourceId:targetNode.resourceId,text:targetNode.text,description:targetNode.description,className:targetNode.className,packageName:targetNode.packageName} };
  await api('run',{steps:[{type:'waitFor',target,timeout:15},{type:'wait',seconds:.2}]});
  assert.equal((await untilDone()).status,'done');
  await api('run',{steps:[{type:'wait',seconds:30},{type:'tap',target,seconds:0}]});
  await api('capture',{},409);
  await api('stop');
  const stopped = await api('status'); assert.equal(stopped.status,'stopped'); assert.equal(stopped.completed,0);
  await api('run',{steps:[{type:'wait',seconds:0}],repeat:true,repeatDelay:0});
  const repeatDeadline = Date.now()+5000;
  let repeated;
  do { repeated = await api('status'); if (repeated.cyclesCompleted>=2) break; await delay(100); } while (Date.now()<repeatDeadline);
  assert.equal(repeated.status,'running'); assert(repeated.cyclesCompleted>=2);
  await api('stop');
  const repeatStopped = await api('status'); assert.equal(repeatStopped.status,'stopped');
  await delay(200); assert.equal((await api('status')).cycle,repeatStopped.cycle);
  await api('run',{steps:[{type:'waitFor',target:{...target,selector:{resourceId:'missing:id/never'}},timeout:1}]});
  assert.equal((await untilDone()).status,'error');
  // Tap an inert screen point to exercise native input without changing settings.
  await api('run',{steps:[{type:'tap',target:{...target,x:.01,y:.5,selector:{}},seconds:0}]});
  assert.equal((await untilDone()).status,'done');
  await api('close');
  await api('status',{},404);
  console.log('Android emulator integration OK (native overlay, waitFor, tap, timeout, cancellation, cleanup)');
}
main().catch(error => { console.error(error); process.exitCode=1; }).finally(async () => { clearInterval(heartbeat); if (sessionId) await api('close',{},404).catch(()=>{}); server.kill(); });
