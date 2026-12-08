const assert = require('node:assert/strict');
const { gzipSync } = require('node:zlib');
const { decodeFirebaseBody } = require('./firebase-protobuf');
const { expandProxyEvents, classifyProxyEvent } = require('./server');
const { body, payload, stamp, bytes, int, event, param } = require('./test-fixtures/firebase-payload');

const decoded = decodeFirebaseBody(payload);
assert.equal(decoded.status, 'decoded');
assert.equal(decoded.compression, 'gzip');
assert.equal(decoded.decodedByteLength, body.length);
assert.equal(decoded.eventCount, 3);
const bundle = decoded.bundles[0];
assert.equal(bundle.app.bundle_id, 'com.example.defacto');
assert.equal(bundle.app.app_version, '1702');
assert.equal(bundle.user_properties._lte, '9007199254740993');
assert.deepEqual(bundle.events.map(e => e.name), ['session_start', 'screen_view', 'add_to_cart']);
assert.equal(bundle.events[1].params._si, '-9007199254740993');
assert.equal(bundle.events[2].params.value, 719.9);
assert.equal(bundle.events[2].params.quantity, 0);
assert.equal(bundle.events[2].params.empty, '');
assert.equal(Object.getPrototypeOf(bundle.events[2].params), Object.prototype);
assert.equal(bundle.events[2].params.__proto__, 'literal');
assert.equal(bundle.events[2].params.items[0].item_id, 'SKU-42');
assert.equal(bundle.events[2].params.items[0].price, 719.9);
assert(JSON.stringify(decoded.protobuf).includes('unknown-but-preserved'));

const uncompressed = decodeFirebaseBody({ ...payload, base64: body.toString('base64') });
assert.equal(uncompressed.compression, 'none', 'Stale gzip headers must never cause double decompression');
assert.deepEqual(uncompressed.bundles, decoded.bundles);
const multiple = decodeFirebaseBody({ ...payload, base64: Buffer.concat([body, body]).toString('base64') });
assert.equal(multiple.eventCount, 6);
assert.equal(multiple.bundles.length, 2);

for (const hostname of ['app-measurement.com', 'app-analytics-services.com', 'app-analytics-services-att.com', 'region1.app-analytics-services-att.com']) {
  const input = { id: 'batch-1', type: 'network', time: new Date(stamp + 5000).toISOString(), params: { url: `https://${hostname}/a`, requestBody: payload, responseBody: '', status: 204 }, raw: 'POST /a\nHTTP 204' };
  const records = expandProxyEvents(input);
  assert.equal(records.length, 4);
  assert.equal(records[0].type, 'network');
  assert.equal(records[0].params.requestBody.base64, payload.base64, 'The original bytes must survive mapping');
  assert.equal(records[2].title, 'screen_view');
  assert.equal(records[3].type, 'ecommerce');
  assert.equal(records[3].time, new Date(stamp + 2000).toISOString());
  assert.equal(records[3].firebaseEvent.sourceId, records[0].id);
  assert.equal(new Set(records.map(e => e.id)).size, records.length);
}
assert.equal(classifyProxyEvent({ type: 'network', params: { url: 'https://app-analytics-services-att.com.evil.example/a', requestBody: payload } }).type, 'network');

const unknown = decodeFirebaseBody({ ...payload, base64: int(99, 1).toString('base64') });
assert.equal(unknown.status, 'unrecognized');
assert(unknown.protobuf.length);
const partial = decodeFirebaseBody({ ...payload, base64: bytes(1, event('custom_event', stamp, [param('ok', 'yes'), bytes(1, bytes(1, 'no-value'))])).toString('base64') });
assert.equal(partial.status, 'partial');
assert.equal(partial.bundles[0].events[0].params.ok, 'yes');
assert(partial.warnings.length);
for (const invalid of [Buffer.from([0]), Buffer.from([10, 200, 1]), Buffer.from([9, 1]), Buffer.from([13, 1]), Buffer.from([0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0]), Buffer.from([0x1f, 0x8b, 0])]) {
  assert.equal(decodeFirebaseBody({ ...payload, base64: invalid.toString('base64') }).status, 'error');
}
assert.equal(decodeFirebaseBody({ ...payload, truncated: true }).status, 'error');
assert.equal(decodeFirebaseBody({ ...payload, base64: 'not base64!' }).status, 'error');
assert.equal(decodeFirebaseBody({ ...payload, base64: gzipSync(Buffer.alloc(5 * 1024 * 1024)).toString('base64') }).status, 'error', 'Gzip expansion is bounded');
assert.equal(decodeFirebaseBody({ ...payload, base64: Buffer.alloc(1024 * 1024 + 1).toString('base64') }).status, 'error');
const nested = depth => depth ? bytes(1, nested(depth - 1)) : int(1, 1);
assert.doesNotThrow(() => decodeFirebaseBody({ ...payload, base64: nested(100).toString('base64') }));
console.log('Firebase protobuf tests OK (gzip/plain batches, aliases, exact values, nested items, raw preservation, malformed input and limits)');
