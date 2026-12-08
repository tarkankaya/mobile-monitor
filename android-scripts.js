const fs = require('fs');
const path = require('path');
const net = require('net');
const crypto = require('crypto');
const { PNG } = require('pngjs');
const { execFile } = require('child_process');

const HELPER = 'com.mobilemonitor.highlight';
const sessions = new Map();
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function command(adb, args, binary = false, signal) {
  return new Promise((resolve, reject) => {
    execFile(adb, args, { windowsHide: true, timeout: args.includes('install') ? 60000 : 20000, maxBuffer: 24 * 1024 * 1024,
      encoding: binary ? 'buffer' : 'utf8', signal:signal || undefined }, (error, stdout, stderr) => {
      if (error) return reject(fail(String(stderr || stdout || error.message).trim(), 502));
      resolve(stdout);
    });
  });
}

function decodeXml(value) {
  return value.replace(/&(#x[\da-f]+|#\d+|quot|apos|lt|gt|amp);/gi, (match, code) => {
    const named = { quot: '"', apos: "'", lt: '<', gt: '>', amp: '&' };
    if (named[code]) return named[code];
    const point = code.startsWith('#x') ? parseInt(code.slice(2), 16) : Number(code.slice(1));
    return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : match;
  });
}

function parseHierarchy(xml) {
  if (!xml.includes('<hierarchy')) throw fail('Android ekran ağacı okunamadı. Ekranı açıp tekrar dene.', 502);
  const nodes = [];
  for (const match of xml.matchAll(/<node\b([^>]+)>/g)) {
    const attributes = {};
    for (const attr of match[1].matchAll(/([\w-]+)="([^"]*)"/g)) attributes[attr[1]] = decodeXml(attr[2]);
    const bounds = /^\[(\d+),(\d+)\]\[(\d+),(\d+)\]$/.exec(attributes.bounds || '');
    if (!bounds || attributes.package === HELPER) continue;
    const [, left, top, right, bottom] = bounds.map(Number);
    if (right <= left || bottom <= top || attributes['visible-to-user'] === 'false') continue;
    nodes.push({ bounds: { left, top, right, bottom }, resourceId: attributes['resource-id'] || '',
      text: attributes.text || '', description: attributes['content-desc'] || '',
      className: attributes.class || '', packageName: attributes.package || '',
      clickable: attributes.clickable === 'true', enabled: attributes.enabled !== 'false' });
  }
  return nodes;
}

function validateSteps(steps) {
  if (!Array.isArray(steps) || !steps.length || steps.length > 100) throw fail('1–100 adım eklemelisin.');
  return steps.map(step => {
    if (!step || !['tap', 'wait', 'waitFor'].includes(step.type)) throw fail('Geçersiz adım türü.');
    const result = { type: step.type };
    if (step.type === 'wait' || step.type === 'tap') {
      const seconds = step.seconds === undefined ? 0 : step.seconds;
      if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0 || seconds > 300) throw fail('Bekleme 0–300 saniye olmalı.');
      result.seconds = seconds;
    }
    if (step.type === 'waitFor') {
      if (typeof step.timeout !== 'number' || !Number.isFinite(step.timeout) || step.timeout < 1 || step.timeout > 300) throw fail('Zaman aşımı 1–300 saniye olmalı.');
      result.timeout = step.timeout;
    }
    if (step.type !== 'wait') {
      const t = step.target;
      if (!t || ![t.x, t.y].every(v => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1)) throw fail('Telefondan bir hedef seçmelisin.');
      const selector = {};
      for (const key of ['resourceId', 'text', 'description', 'className', 'packageName']) {
        if (t.selector?.[key] !== undefined) {
          if (typeof t.selector[key] !== 'string' || t.selector[key].length > 1000) throw fail('Geçersiz öğe seçicisi.');
          selector[key] = t.selector[key];
        }
      }
      if (step.type === 'waitFor' && !selector.resourceId && !selector.text && !selector.description) throw fail('Yüklenmeyi beklemek için kimliği veya metni olan bir öğe seç.');
      if (![t.width, t.height].every(v => Number.isInteger(v) && v > 0 && v <= 20000)) throw fail('Hedef ekran boyutu eksik. Hedefi tekrar seç.');
      result.target = { x: t.x, y: t.y, width: t.width, height: t.height, selector };
    }
    return result;
  });
}

function findTarget(nodes, target, width, height) {
  const s = target.selector || {};
  if (!s.resourceId && !s.text && !s.description) return null;
  const matches = nodes.filter(n => n.enabled && (!s.resourceId || n.resourceId === s.resourceId) &&
    (!s.text || n.text === s.text) && (!s.description || n.description === s.description) &&
    (!s.className || n.className === s.className) && (!s.packageName || n.packageName === s.packageName));
  // Repeated list items are disambiguated by their recorded relative position.
  const distance = n => ((n.bounds.left + n.bounds.right) / 2 / width - target.x) ** 2 +
    ((n.bounds.top + n.bounds.bottom) / 2 / height - target.y) ** 2;
  return matches.sort((a, b) => distance(a) - distance(b))[0] || null;
}

function overlayState(s) {
  return { overlayStatus:s.overlayStatus || 'connected', overlayMessage:s.overlayMessage || '' };
}

function setOverlayState(s, status, message = '') {
  s.overlayStatus = status; s.overlayMessage = message;
}

function overlayError(s) {
  return Object.assign(fail(s.overlayMessage || 'Vurgu bağlantısı yeniden kuruluyor; kısa süre sonra tekrar denenecek.', s.overlayStatus === 'in_use' ? 409 : 503), {
    code:s.overlayStatus === 'in_use' ? 'overlay_in_use' : 'overlay_reconnecting',
    retryAfterMs:Math.max(1000, (s.nextOverlayAttempt || 0) - Date.now())
  });
}

function overlayRequest(session, action, bounds = {}, port = session.forwardPort, timeout = 3000, signal = session.controller?.signal) {
  return new Promise((resolve, reject) => {
    if (!port || signal?.aborted) return reject(Object.assign(fail('Vurgu bağlantısı kapalı.', 503), { code:'overlay_transport' }));
    const socket = net.createConnection({ host: '127.0.0.1', port });
    let buffer = '', settled = false;
    const aborted = () => end(Object.assign(fail('Vurgu işlemi iptal edildi.', 503), { code:'overlay_transport' }));
    const end = (error, result) => {
      if (settled) return;
      settled = true; signal?.removeEventListener('abort', aborted); socket.destroy(); error ? reject(error) : resolve(result);
    };
    signal?.addEventListener('abort', aborted, { once:true });
    socket.setTimeout(timeout, () => end(Object.assign(fail('Vurgu bağlantısı yanıt vermedi.', 503), { code:'overlay_transport' })));
    socket.on('error', () => end(Object.assign(fail('Vurgu bağlantısı koptu.', 503), { code:'overlay_transport' })));
    socket.on('connect', () => socket.write(JSON.stringify({ token: session.token, action, ...bounds }) + '\n'));
    socket.on('data', chunk => {
      buffer += chunk.toString();
      if (!buffer.includes('\n')) return;
      try {
        const data = JSON.parse(buffer);
        const error = data.ok ? null : Object.assign(fail(data.error === 'Invalid session' ? 'Bu cihazda başka bir script oturumu açık.' : data.error || 'Vurgu gösterilemedi.', 409), {
          code:data.error === 'Invalid session' ? 'overlay_in_use' : 'overlay_rejected'
        });
        end(error, data);
      }
      catch (error) { end(error); }
    });
    socket.on('end', () => { if (!buffer.includes('\n')) end(Object.assign(fail('Vurgu bağlantısı kapandı.', 503), { code:'overlay_transport' })); });
    socket.on('close', () => { if (!settled) end(Object.assign(fail('Vurgu bağlantısı kapandı.', 503), { code:'overlay_transport' })); });
  });
}

async function newOverlayForward(s, signal = s.controller.signal) {
  const port = Number((await command(s.adb, ['-s', s.serial, 'forward', 'tcp:0', 'tcp:18765'], false, signal)).trim());
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw fail('ADB vurgu yönlendirmesi açılamadı.', 503);
  (s.overlayPorts ||= new Set()).add(port);
  return port;
}

async function removeOverlayForward(s, port) {
  if (!port || !s.overlayPorts?.has(port)) return;
  try {
    const list = await command(s.adb, ['forward', '--list']);
    if (String(list).split(/\r?\n/).some(line => {
      const [serial, local, remote] = line.trim().split(/\s+/);
      return serial === s.serial && local === `tcp:${port}` && remote === 'tcp:18765';
    })) await command(s.adb, ['-s', s.serial, 'forward', '--remove', `tcp:${port}`]);
    s.overlayPorts.delete(port);
  } catch (_) { /* Keep this port tracked for final cleanup. */ }
}

async function startOverlay(s) {
  if (s.closing || s.controller.signal.aborted) throw fail('Script oturumu kapalı.', 410);
  await command(s.adb, ['-s', s.serial, 'shell', 'am', 'start-foreground-service', '-n', `${HELPER}/.HighlightService`, '--es', 'token', s.token], false, s.controller.signal);
}

async function waitOverlay(s, port, attempts = 12) {
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (s.closing || s.controller.signal.aborted) throw fail('Script oturumu kapalı.', 410);
    try { await overlayRequest(s, 'ping', {}, port, 750); return; }
    catch (error) { if (error.code === 'overlay_in_use') throw error; }
    await sleep(250);
  }
  throw fail('Vurgu servisi hazır olmadı.', 503);
}

async function recoverOverlay(s) {
  if (s.overlayRecovery) return s.overlayRecovery;
  if (s.closing || s.controller.signal.aborted) throw fail('Script oturumu kapalı.', 410);
  if (Date.now() < (s.nextOverlayAttempt || 0)) throw overlayError(s);
  setOverlayState(s, 'reconnecting', 'Vurgu bağlantısı yeniden kuruluyor…');
  const previousPort = s.forwardPort;
  const recovery = (async () => {
    let freshPort;
    try {
      freshPort = await newOverlayForward(s);
      try { await overlayRequest(s, 'ping', {}, freshPort, 1000); }
      catch (error) {
        if (error.code === 'overlay_in_use') throw error;
        await startOverlay(s); await waitOverlay(s, freshPort);
      }
      if (s.closing || s.controller.signal.aborted) throw fail('Script oturumu kapalı.', 410);
      s.forwardPort = freshPort; s.ownsHelper = true; s.nextOverlayAttempt = 0;
      setOverlayState(s, 'connected');
      if (previousPort !== freshPort) await removeOverlayForward(s, previousPort);
    } catch (error) {
      if (freshPort && freshPort !== previousPort) await removeOverlayForward(s, freshPort);
      if (error.code === 'overlay_in_use') {
        s.ownsHelper = false; s.nextOverlayAttempt = Date.now() + 30000;
        setOverlayState(s, 'in_use', 'Vurgu başka bir script oturumunda kullanılıyor. Diğer script penceresini kapat.');
      } else {
        s.nextOverlayAttempt = Date.now() + 5000;
        setOverlayState(s, 'unavailable', 'Vurgu bağlantısı kesildi; 5 saniye sonra yeniden denenecek.');
      }
      throw overlayError(s);
    }
  })();
  s.overlayRecovery = recovery;
  try { await recovery; }
  finally { if (s.overlayRecovery === recovery) s.overlayRecovery = null; }
}

async function overlay(s, action, bounds = {}) {
  if (s.overlayRecovery) await s.overlayRecovery;
  if (Date.now() < (s.nextOverlayAttempt || 0)) throw overlayError(s);
  try {
    const result = await overlayRequest(s, action, bounds);
    s.nextOverlayAttempt = 0; setOverlayState(s, 'connected'); return result;
  } catch (error) {
    if (s.closing || s.controller.signal.aborted) throw fail('Script oturumu kapalı.', 410);
    if (error.code === 'overlay_in_use') {
      s.ownsHelper = false; s.nextOverlayAttempt = Date.now() + 30000;
      setOverlayState(s, 'in_use', 'Vurgu başka bir script oturumunda kullanılıyor. Diğer script penceresini kapat.');
      throw overlayError(s);
    }
    if (error.code !== 'overlay_transport') throw error;
    await recoverOverlay(s);
    try { return await overlayRequest(s, action, bounds); }
    catch (retryError) {
      s.nextOverlayAttempt = Date.now() + (retryError.code === 'overlay_in_use' ? 30000 : 5000);
      if (retryError.code === 'overlay_in_use') {
        s.ownsHelper = false; setOverlayState(s, 'in_use', 'Vurgu başka bir script oturumunda kullanılıyor. Diğer script penceresini kapat.');
      } else setOverlayState(s, 'unavailable', 'Vurgu bağlantısı kesildi; 5 saniye sonra yeniden denenecek.');
      throw overlayError(s);
    }
  }
}

async function hierarchy(s, signal) {
  const file = `/data/local/tmp/monitor-${s.id}.xml`;
  for (let attempt = 0; attempt < 2; attempt++) {
    const output = await command(s.adb, ['-s', s.serial, 'shell', 'uiautomator', 'dump', '--compressed', file], false, signal);
    // uiautomator can report failure with exit code 0. Never reuse an older dump.
    if (output.includes('dumped to:')) {
      return parseHierarchy(await command(s.adb, ['-s', s.serial, 'exec-out', 'cat', file], false, signal));
    }
    if (signal?.aborted) throw fail('Ekran okuma durduruldu.');
    if (attempt === 1) throw fail(`Android ekranı okunamadı. Cihazın kilidini açıp tekrar dene. ${output.trim()}`, 502);
    await sleep(300);
  }
}

async function screen(s, signal) {
  const png = await command(s.adb, ['-s', s.serial, 'exec-out', 'screencap', '-p'], true, signal);
  if (png.length < 24 || png.toString('hex', 0, 8) !== '89504e470d0a1a0a') throw fail('Android ekran görüntüsü alınamadı.', 502);
  return { width: png.readUInt32BE(16), height: png.readUInt32BE(20), image: `data:image/png;base64,${png.toString('base64')}` };
}

function screenFrame(image) {
  const bytes = Buffer.from(image.image.slice(image.image.indexOf(',') + 1), 'base64');
  if (image.width * image.height > 32 * 1024 * 1024) throw fail('Ekran görüntüsü otomatik kontrol için çok büyük.');
  return PNG.sync.read(bytes);
}

function sameScreenFrame(previous, current, highlight) {
  if (!previous || previous.width !== current.width || previous.height !== current.height) return false;
  const { width, height } = current;
  // Ignore the system clock/navigation strip and our own transient highlight.
  const top = Math.floor(height * .04), bottom = Math.ceil(height * .975);
  const rect = highlight ? { left:Math.max(0, highlight.left - 12), right:Math.min(width, highlight.right + 12),
    top:Math.max(0, highlight.top - 12), bottom:Math.min(height, highlight.bottom + 12) } : null;
  for (let y = top; y < bottom; y++) {
    const row = y * width * 4, end = row + width * 4;
    if (rect && y >= rect.top && y < rect.bottom) {
      if (!previous.data.subarray(row, row + rect.left * 4).equals(current.data.subarray(row, row + rect.left * 4))) return false;
      if (!previous.data.subarray(row + rect.right * 4, end).equals(current.data.subarray(row + rect.right * 4, end))) return false;
    } else if (!previous.data.subarray(row, end).equals(current.data.subarray(row, end))) return false;
  }
  return true;
}

async function capture(s, signal = s.controller.signal) {
  await overlay(s, 'clear');
  s.highlightBounds = null;
  let nodes = [], hierarchyWarning = '';
  try { nodes = await hierarchy(s, signal); } catch (error) {
    if (signal.aborted) throw error;
    hierarchyWarning = error.message;
  }
  const image = await screen(s, signal);
  s.width = image.width; s.height = image.height;
  s.frame = screenFrame(image);
  s.lastHierarchyAt = Date.now();
  const structureRevision = crypto.createHash('sha256').update(JSON.stringify([image.width, image.height, nodes, hierarchyWarning])).digest('hex');
  const imageRevision = crypto.createHash('sha256').update(image.image).digest('hex');
  s.snapshot = { ...image, nodes, hierarchyWarning, structureRevision, imageRevision };
  return { ...s.snapshot, ...overlayState(s) };
}

async function checkScreen(s, body, signal) {
  const image = await screen(s, signal);
  const current = screenFrame(image);
  if (!sameScreenFrame(s.frame, current, s.highlightBounds) || Date.now() - s.lastHierarchyAt >= 15000) {
    await capture(s, signal);
  }
  if (body.structureRevision === s.snapshot.structureRevision && (!body.preview || body.imageRevision === s.snapshot.imageRevision)) {
    return { unchanged:true, ...overlayState(s) };
  }
  return { ...s.snapshot, ...overlayState(s) };
}

async function screenOperation(s, kind, operation, res) {
  const controller = new AbortController();
  const signal = AbortSignal.any([s.controller.signal, controller.signal]);
  const pending = Promise.resolve().then(() => operation(signal));
  const disconnected = () => { if (!res.writableEnded) controller.abort(); };
  if (res) res.once('close', disconnected);
  s.operation = pending; s.operationKind = kind; s.operationController = controller;
  try { return await pending; }
  catch (error) {
    if (kind === 'check' && controller.signal.aborted && !s.controller.signal.aborted) return { unchanged:true, interrupted:true };
    throw error;
  } finally {
    if (res) res.off('close', disconnected);
    if (s.operation === pending) { s.operation = null; s.operationKind = ''; s.operationController = null; }
  }
}

async function close(s) {
  if (s.closing) return;
  s.closing = true;
  s.controller.abort();
  s.run?.controller.abort();
  clearInterval(s.heartbeat);
  // Wait for an in-flight ADB operation before closing the companion.
  await s.operation?.catch(() => {});
  await s.run?.promise?.catch(() => {});
  await s.overlayRecovery?.catch(() => {});
  // Authenticate before stopping the singleton helper: an older window must not stop a newer owner.
  if (s.ownsHelper) {
    let owned = false;
    try { await overlayRequest(s, 'ping', {}, s.forwardPort, 750, null); owned = true; }
    catch (_) {
      try { const probe = await newOverlayForward(s, null); await overlayRequest(s, 'ping', {}, probe, 750, null); owned = true; } catch (_) {}
    }
    if (owned) await command(s.adb, ['-s', s.serial, 'shell', 'am', 'stopservice', '-n', `${HELPER}/.HighlightService`]).catch(() => {});
  }
  for (const port of s.overlayPorts || []) await removeOverlayForward(s, port);
  await command(s.adb, ['-s', s.serial, 'shell', 'rm', '-f', `/data/local/tmp/monitor-${s.id}.xml`]).catch(() => {});
  sessions.delete(s.id);
}

async function openSession(adb, body) {
  if (body.platform !== 'android' || typeof body.serial !== 'string' || !/^[\w][\w.:-]{0,199}$/.test(body.serial)) throw fail('Script yalnızca Android cihazlarda kullanılabilir.');
  if (!/^[a-zA-Z]\w*(?:\.[\w]+)+$/.test(body.packageName || '')) throw fail('Geçerli bir Android uygulaması seç.');
  if ([...sessions.values()].some(s => s.serial === body.serial)) throw fail('Bu cihazda başka bir script penceresi açık. Önce onu kapat.', 409);
  const s = { id: crypto.randomBytes(16).toString('hex'), token: crypto.randomBytes(24).toString('hex'),
    adb, serial: body.serial, packageName: body.packageName, lastContact: Date.now(), run: null, closing: false, opening: true, controller: new AbortController() };
  sessions.set(s.id, s);
  try {
    s.forwardPort = await newOverlayForward(s);
    let alreadyReady = false;
    try { await overlayRequest(s, 'ping'); alreadyReady = true; }
    catch (error) { if (error.code === 'overlay_in_use') throw error; }
    const apk = path.join(__dirname, 'android-helper', 'monitor-highlight.apk');
    if (!fs.existsSync(apk)) throw fail('Vurgu APK dosyası yok. android-helper/build.ps1 dosyasını çalıştır.', 503);
    if (!alreadyReady) {
      await command(adb, ['-s', s.serial, 'install', '--no-incremental', '--no-streaming', '-r', apk]);
      await command(adb, ['-s', s.serial, 'shell', 'appops', 'set', HELPER, 'SYSTEM_ALERT_WINDOW', 'allow']);
      await startOverlay(s); await waitOverlay(s, s.forwardPort);
    }
    s.ownsHelper = true; setOverlayState(s, 'connected');
    s.heartbeat = setInterval(() => {
      if (!s.opening && Date.now() - s.lastContact > 25000) close(s);
      else overlay(s, 'ping').catch(() => {});
    }, 5000);
    s.heartbeat.unref();
    const snapshot = await capture(s);
    s.opening = false;
    s.lastContact = Date.now();
    return { sessionId: s.id, ...snapshot };
  } catch (error) { await close(s); throw error; }
}

function validateRepeat(body) {
  if (body.repeat !== undefined && typeof body.repeat !== 'boolean') throw fail('Geçersiz tekrar seçeneği.');
  const repeatDelay = body.repeatDelay === undefined ? 1 : body.repeatDelay;
  if (typeof repeatDelay !== 'number' || !Number.isFinite(repeatDelay) || repeatDelay < 0 || repeatDelay > 300) throw fail('Turlar arası bekleme 0–300 saniye olmalı.');
  return { repeat: body.repeat === true, repeatDelay };
}

async function repeatCycles(run, executeRound, wait) {
  do {
    if (run.controller.signal.aborted) throw fail('Durduruldu.');
    run.cycle++;
    run.current = 0;
    run.completed = 0;
    await executeRound();
    run.cyclesCompleted = run.cycle;
    if (run.repeat) {
      run.current = null;
      run.message = `${run.cycle}. tur tamamlandı. Sonraki tur bekleniyor…`;
      // Even a script containing only zero-second waits must yield so Stop can be handled.
      await wait(Math.max(100, run.repeatDelay * 1000));
    }
  } while (run.repeat);
}

async function runSteps(s, steps, run) {
  const signal = run.controller.signal;
  const check = () => { if (signal.aborted) throw fail('Durduruldu.'); };
  const wait = async ms => {
    const until = Date.now() + ms;
    while (Date.now() < until) { check(); await sleep(Math.min(100, until - Date.now())); }
    check();
  };
  try {
    await overlay(s, 'clear');
    await repeatCycles(run, async () => {
      for (let index = 0; index < steps.length; index++) {
        check();
        const step = steps[index]; run.current = index;
        run.message = `${run.repeat ? `Tur ${run.cycle} · ` : ''}${index + 1}/${steps.length}: ${step.type === 'waitFor' ? 'Öğe bekleniyor' : step.type === 'wait' ? 'Bekleniyor' : 'Tıklama hazırlanıyor'}`;
        if (step.type === 'wait') await wait(step.seconds * 1000);
        else {
          if (step.target.width !== s.width || step.target.height !== s.height) throw fail('Hedef farklı bir ekran boyutunda kaydedilmiş. Hedefi tekrar seç.');
          const deadline = Date.now() + (step.type === 'waitFor' ? step.timeout * 1000 : 20000);
          let node;
          do {
            check();
            const image = await screen(s, signal);
            if (image.width !== s.width || image.height !== s.height) throw fail('Ekran yönü veya boyutu değişti. Ekranı yenileyip hedefleri tekrar seç.');
            const remaining = Math.max(1, deadline - Date.now());
            const timed = AbortSignal.any([signal, AbortSignal.timeout(remaining)]);
            const selector = step.target.selector;
            const hasSelector = selector.resourceId || selector.text || selector.description;
            if (!hasSelector && step.type === 'tap') break;
            try { node = await hierarchy(s, timed).then(nodes => findTarget(nodes, step.target, s.width, s.height)); }
            catch (error) {
              if (!signal.aborted && Date.now() >= deadline) throw fail('Beklenen öğe zamanında görünmedi.');
              if (signal.aborted || step.type !== 'waitFor') throw error;
              await wait(Math.min(400, Math.max(1, deadline - Date.now())));
              continue;
            }
            if (node || (!hasSelector && step.type === 'tap')) break;
            if (step.type === 'tap') throw fail('Tıklanacak öğe bu ekranda bulunamadı; script durdu.');
            if (Date.now() >= deadline) throw fail('Beklenen öğe zamanında görünmedi.');
            await wait(Math.min(400, deadline - Date.now()));
          } while (true);
          if (step.type === 'tap') {
            await wait(step.seconds * 1000);
            // Resolve again after a delay: a list or layout may have moved.
            if (step.seconds > 0) {
              const image = await screen(s, signal);
              if (image.width !== s.width || image.height !== s.height) throw fail('Ekran yönü değişti. Hedefi tekrar seç.');
              if (node) {
                node = findTarget(await hierarchy(s, signal), step.target, s.width, s.height);
                if (!node) throw fail('Bekleme sırasında hedef kayboldu; script durdu.');
              }
            }
            const x = node ? Math.floor((node.bounds.left + node.bounds.right) / 2) : Math.min(s.width - 1, Math.floor(step.target.x * s.width));
            const y = node ? Math.floor((node.bounds.top + node.bounds.bottom) / 2) : Math.min(s.height - 1, Math.floor(step.target.y * s.height));
            check();
            await command(s.adb, ['-s', s.serial, 'shell', 'input', 'tap', String(x), String(y)], false, signal);
          }
        }
        run.completed = index + 1;
      }
    }, wait);
    run.status = 'done'; run.message = 'Script tamamlandı.';
  } catch (error) {
    run.status = signal.aborted ? 'stopped' : 'error';
    run.message = signal.aborted ? 'Script durduruldu.' : error.message;
  } finally { await overlay(s, 'clear').catch(() => {}); }
}

async function readBody(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 256 * 1024) throw fail('İstek çok büyük.', 413);
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch (_) { throw fail('Geçersiz JSON.'); }
}

async function handleScriptRequest(req, res, url, adb) {
  const reply = (status, data) => { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(data)); };
  try {
    if (req.method !== 'POST') throw fail('POST gerekli.', 405);
    if (!req.headers['content-type']?.startsWith('application/json')) throw fail('JSON gerekli.', 415);
    if (req.headers['sec-fetch-site'] === 'cross-site' ||
        (req.headers.origin && req.headers.origin !== `http://${req.headers.host}`)) throw fail('Geçersiz istek kaynağı.', 403);
    const body = await readBody(req);
    const action = url.pathname.slice('/api/android-script/'.length);
    if (action === 'open') return reply(200, await openSession(adb, body));
    const s = sessions.get(body.sessionId);
    if (!s || s.closing) throw fail('Script oturumu kapalı. Pencereyi yeniden aç.', 404);
    s.lastContact = Date.now();
    if (action === 'close') { await close(s); return reply(200, { ok: true }); }
    if (action === 'status') return reply(200, { ...(s.run ? { status: s.run.status, current: s.run.current, completed: s.run.completed, total: s.run.total, cycle: s.run.cycle, cyclesCompleted: s.run.cyclesCompleted, repeat: s.run.repeat, message: s.run.message } : { status:'idle' }), ...overlayState(s) });
    if (action === 'stop') {
      s.run?.controller.abort();
      await s.run?.promise;
      return reply(200, { ok: true });
    }
    if (s.run?.status === 'running') throw fail('Önce çalışan scripti durdur.', 409);
    if (s.operation && s.operationKind === 'check' && ['run', 'capture'].includes(action)) {
      s.operationController.abort();
      await s.operation.catch(() => {});
    }
    if (s.operation) throw fail('Ekran okunuyor, lütfen bekle.', 409);
    if (action === 'capture') {
      return reply(200, await screenOperation(s, 'capture', signal => capture(s, signal)));
    }
    if (action === 'check') {
      return reply(200, await screenOperation(s, 'check', signal => checkScreen(s, body, signal), res));
    }
    if (action === 'highlight') {
      if (!body.bounds) { await overlay(s, 'clear'); s.highlightBounds = null; return reply(200, { ok: true }); }
      const b = body.bounds;
      if (![b.left, b.top, b.right, b.bottom].every(Number.isInteger) || b.left < 0 || b.top < 0 || b.right > s.width || b.bottom > s.height || b.right <= b.left || b.bottom <= b.top) throw fail('Geçersiz vurgu alanı.');
      await overlay(s, 'highlight', b);
      s.highlightBounds = { ...b };
      return reply(200, { ok: true });
    }
    if (action === 'run') {
      const steps = validateSteps(body.steps);
      const repeat = validateRepeat(body);
      const run = { controller: new AbortController(), status: 'running', current: 0, completed: 0, total: steps.length, cycle: 0, cyclesCompleted: 0, ...repeat, message: 'Başlatılıyor…' };
      s.run = run;
      run.promise = runSteps(s, steps, run);
      return reply(200, { ok: true });
    }
    throw fail('Bilinmeyen script işlemi.', 404);
  } catch (error) { reply(error.status || 500, { error: error.message, ...(error.code ? { code:error.code, retryAfterMs:error.retryAfterMs } : {}) }); }
}

module.exports = { handleScriptRequest, parseHierarchy, validateSteps, findTarget, validateRepeat, repeatCycles, sameScreenFrame };
