const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { createScriptLibrary, validateScript } = require('./script-library');

async function main() {
  const temporaryRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'monitor-script-library-'));
  const library = createScriptLibrary(temporaryRoot);
  const server = http.createServer((req, res) => library.handle(req, res, new URL(req.url, `http://${req.headers.host}`)));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const draft = { name:'Sepete ekle', packageName:'com.example.shop', repeat:true, repeatDelay:2, steps:[{ type:'wait', seconds:5 }] };
  async function call(route, input, expected = 200, headers = {}) {
    const response = await fetch(base + route, input === undefined ? undefined : { method:'POST', headers:{ 'content-type':'application/json', ...headers }, body:JSON.stringify(input) });
    const data = await response.json(); assert.equal(response.status, expected, JSON.stringify(data)); return data;
  }
  try {
    assert.equal((await call('/api/scripts?package=com.example.shop')).scripts.length, 0);
    let first = await call('/api/scripts', draft);
    assert(first.id); assert(first.revision);
    const raw = await fs.readFile(path.join(temporaryRoot, first.fileName), 'utf8');
    assert(raw.includes('\n  "name": "Sepete ekle"'), 'Persist readable, editable TXT');
    const second = await call('/api/scripts', { ...draft, name:'Ödeme akışı' });
    assert.notEqual(second.id, first.id);
    assert.equal((await call('/api/scripts?package=com.example.shop')).scripts.length, 2);
    assert.equal((await call('/api/scripts?package=com.example.other')).scripts.length, 0);
    await call('/api/scripts', draft, 409);
    first = await call('/api/scripts', { ...first, name:'Sepete ekle – güncel', steps:[{ type:'wait', seconds:8 }], expectedRevision:first.revision });
    assert.equal(first.steps[0].seconds, 8);
    assert.equal(first.name, 'Sepete ekle – güncel');
    const stale = first.revision;
    const edited = JSON.parse(await fs.readFile(path.join(temporaryRoot, first.fileName), 'utf8'));
    edited.steps[0].seconds = 12;
    await fs.writeFile(path.join(temporaryRoot, first.fileName), '\uFEFF' + JSON.stringify(edited, null, 2));
    const external = await call(`/api/scripts/${first.id}`);
    assert.equal(external.steps[0].seconds, 12);
    assert.notEqual(external.revision, stale);
    await call('/api/scripts', { ...first, expectedRevision:stale }, 409);
    await call('/api/scripts', { ...external, packageName:'com.example.other', expectedRevision:external.revision }, 400);
    const updated = await call('/api/scripts', { ...external, expectedRevision:external.revision });
    assert.equal(updated.steps[0].seconds, 12);
    const legacy = await call('/api/scripts', { ...draft, name:'Önceki script', migrationKey:'local-v1' });
    const migratedAgain = await call('/api/scripts', { ...draft, name:'Önceki script', migrationKey:'local-v1' });
    assert.equal(legacy.id, migratedAgain.id);
    await call('/api/scripts/validate', { ...draft, steps:[{ type:'wait', seconds:301 }] }, 400);
    await call('/api/scripts/validate', { ...draft, version:99 }, 400);
    await call('/api/scripts/validate', { ...draft, name:'' }, 400);
    assert.equal((await call('/api/scripts/validate', { ...draft, steps:[] })).steps.length, 0);
    await call('/api/scripts/not-a-valid-id', undefined, 400);
    await call('/api/scripts', draft, 403, { origin:'https://other.example' });
    const malformedId = '00000000-0000-4000-8000-000000000000';
    await fs.writeFile(path.join(temporaryRoot, `${malformedId}.txt`), '{ broken JSON');
    const listed = await call('/api/scripts?package=com.example.shop');
    assert.equal(listed.scripts.length, 3);
    assert.equal(listed.warnings.length, 1);
    assert.throws(() => validateScript({ ...draft, steps:[{ type:'eval', code:'alert(1)' }] }));
    assert.throws(() => validateScript({ ...draft, steps:[{ type:'tap', target:{ x:5, y:0 } }] }));
    console.log('Script library tests OK (named TXT files, list/load/rename, external edits, conflict protection, migration and validation)');
  } finally {
    await new Promise(resolve => server.close(resolve));
    // Delete only the absolute test directory created above, within the temp root.
    const resolved = path.resolve(temporaryRoot), tempRoot = path.resolve(os.tmpdir()) + path.sep;
    assert(resolved.startsWith(tempRoot) && path.basename(resolved).startsWith('monitor-script-library-'));
    await fs.rm(resolved, { recursive:true, force:true });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
