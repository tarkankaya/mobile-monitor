const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { validateSteps, validateRepeat } = require('./android-scripts');

const MAX_BYTES = 256 * 1024;
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const validId = id => typeof id === 'string' && /^[a-f0-9-]{36}$/.test(id);
const validPackage = value => typeof value === 'string' && /^[a-zA-Z]\w*(?:\.[\w]+)+$/.test(value);

function validateScript(document) {
  if (!document || typeof document !== 'object' || Array.isArray(document)) throw fail('Script bir JSON nesnesi olmalı.');
  if (document.version !== undefined && ![1, 2].includes(document.version)) throw fail('Desteklenmeyen script sürümü.');
  if (document.format !== undefined && document.format !== 'mobile-monitor-script') throw fail('Bu dosya bir monitör scripti değil.');
  if (typeof document.name !== 'string' || !document.name.trim() || document.name.trim().length > 80 || /[\x00-\x1f]/.test(document.name)) throw fail('Script adı 1–80 karakter olmalı.');
  if (!validPackage(document.packageName)) throw fail('Scriptin uygulama paket adı geçersiz.');
  if (!Array.isArray(document.steps)) throw fail('steps alanı bir adım listesi olmalı.');
  return { format: 'mobile-monitor-script', version: 2, name: document.name.trim(), packageName: document.packageName,
    ...validateRepeat(document), steps: document.steps.length ? validateSteps(document.steps) : [] };
}

function createScriptLibrary(directory = path.join(__dirname, 'saved-scripts')) {
  let writes = Promise.resolve();
  const filePath = id => {
    if (!validId(id)) throw fail('Geçersiz script kimliği.');
    return path.join(directory, `${id}.txt`);
  };
  async function read(id) {
    let raw;
    try {
      const file = await fs.open(filePath(id), 'r');
      try {
        if ((await file.stat()).size > MAX_BYTES) throw fail('Script dosyası 256 KiB sınırını aşıyor.');
        raw = await file.readFile('utf8');
      } finally { await file.close(); }
    } catch (error) { if (error.code === 'ENOENT') throw fail('Script bulunamadı.', 404); throw error; }
    let document;
    try { document = JSON.parse(raw.replace(/^\uFEFF/, '')); }
    catch (_) { throw fail('Script dosyasındaki JSON geçersiz.'); }
    const normalized = validateScript(document);
    return { ...normalized, id, createdAt: document.createdAt, updatedAt: document.updatedAt,
      ...(document.migrationKey === 'local-v1' ? { migrationKey: 'local-v1' } : {}),
      revision: crypto.createHash('sha256').update(raw).digest('hex'), fileName: `${id}.txt` };
  }
  async function list(packageName) {
    if (!validPackage(packageName)) throw fail('Geçerli bir uygulama seç.');
    let names;
    try { names = await fs.readdir(directory); }
    catch (error) { if (error.code === 'ENOENT') return { scripts: [], warnings: [] }; throw error; }
    const scripts = [], warnings = [];
    for (const name of names.filter(name => name.endsWith('.txt'))) {
      const id = name.slice(0, -4);
      if (!validId(id)) continue;
      try {
        const document = await read(id);
        if (document.packageName === packageName) scripts.push({ id, name: document.name, packageName,
          stepCount: document.steps.length, updatedAt: document.updatedAt, migrationKey: document.migrationKey, fileName: name });
      } catch (error) { warnings.push(`${name}: ${error.message}`); }
    }
    scripts.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')) || a.name.localeCompare(b.name));
    return { scripts, warnings };
  }
  async function save(input) {
    const document = validateScript(input);
    const { scripts } = await list(document.packageName);
    if (!input.id && input.migrationKey === 'local-v1') {
      const previous = scripts.find(item => item.migrationKey === 'local-v1');
      if (previous) return read(previous.id);
    }
    const old = input.id ? await read(input.id) : null;
    if (old && old.packageName !== document.packageName) throw fail('Bu script başka bir uygulamaya ait.');
    if (old && input.expectedRevision !== old.revision) throw fail('Dosya dışarıdan veya başka bir sekmede değişmiş. Aç ile yeniden yükle ya da kopyasını kaydet.', 409);
    if (scripts.some(item => item.id !== old?.id && item.name.toLocaleLowerCase('tr') === document.name.toLocaleLowerCase('tr'))) throw fail('Bu isimde bir script var. Farklı bir isim ver.', 409);
    const id = old?.id || crypto.randomUUID();
    const now = new Date().toISOString();
    const stored = { ...document, id, createdAt: old?.createdAt || now, updatedAt: now,
      ...((old?.migrationKey || input.migrationKey === 'local-v1') ? { migrationKey: 'local-v1' } : {}) };
    const serialized = JSON.stringify(stored, null, 2) + '\n';
    if (Buffer.byteLength(serialized) > MAX_BYTES) throw fail('Script 256 KiB sınırını aşıyor.');
    await fs.mkdir(directory, { recursive: true });
    const temporary = `${filePath(id)}.${crypto.randomUUID()}.tmp`;
    try {
      await fs.writeFile(temporary, serialized, { flag: 'wx' });
      await fs.rename(temporary, filePath(id));
    } finally { await fs.unlink(temporary).catch(() => {}); }
    return read(id);
  }
  async function handle(req, res, url) {
    const reply = (status, data) => { res.writeHead(status, { 'content-type':'application/json; charset=utf-8', 'cache-control':'no-store' }); res.end(JSON.stringify(data)); };
    try {
      if (req.method === 'GET') {
        if (url.pathname === '/api/scripts') return reply(200, await list(url.searchParams.get('package')));
        if (!url.pathname.startsWith('/api/scripts/')) throw fail('Bulunamadı.', 404);
        return reply(200, await read(url.pathname.slice('/api/scripts/'.length)));
      }
      if (req.method !== 'POST') throw fail('GET veya POST gerekli.', 405);
      if (!req.headers['content-type']?.startsWith('application/json')) throw fail('JSON gerekli.', 415);
      if (req.headers['sec-fetch-site'] === 'cross-site' || (req.headers.origin && req.headers.origin !== `http://${req.headers.host}`)) throw fail('Geçersiz istek kaynağı.', 403);
      let size = 0; const chunks = [];
      for await (const chunk of req) { size += chunk.length; if (size > MAX_BYTES) throw fail('Script 256 KiB sınırını aşıyor.', 413); chunks.push(chunk); }
      let body;
      try { body = JSON.parse(Buffer.concat(chunks).toString('utf8').replace(/^\uFEFF/, '')); }
      catch (_) { throw fail('Geçersiz JSON.'); }
      if (url.pathname === '/api/scripts/validate') return reply(200, validateScript(body));
      if (url.pathname !== '/api/scripts') throw fail('Bulunamadı.', 404);
      const operation = writes.then(() => save(body));
      writes = operation.catch(() => {});
      return reply(200, await operation);
    } catch (error) { reply(error.status || 500, { error: error.message }); }
  }
  return { handle, read, list };
}

module.exports = { createScriptLibrary, validateScript };
