// Synthetic SDK-shaped batch: no captured customer/device data.
const { gzipSync } = require('node:zlib');
const varint = input => {
  let value = BigInt.asUintN(64, BigInt(input));
  const bytes = [];
  do { const byte = Number(value & 127n); value >>= 7n; bytes.push(byte | (value ? 128 : 0)); } while (value);
  return Buffer.from(bytes);
};
const int = (field, value) => Buffer.concat([varint(field * 8), varint(value)]);
const bytes = (field, value) => {
  const body = Buffer.isBuffer(value) ? value : Buffer.from(value);
  return Buffer.concat([varint(field * 8 + 2), varint(body.length), body]);
};
const double = (field, value) => {
  const body = Buffer.alloc(8); body.writeDoubleLE(value);
  return Buffer.concat([varint(field * 8 + 1), body]);
};
const param = (name, value) => bytes(1, Buffer.concat([bytes(1, name), typeof value === 'string' ? bytes(2, value) : typeof value === 'bigint' || Number.isInteger(value) ? int(3, value) : double(5, value)]));
const event = (name, time, params) => bytes(2, Buffer.concat([...params, bytes(2, name), int(3, time)]));
const stamp = 1796702400000;
const item = Buffer.concat([bytes(6, Buffer.concat([bytes(1, 'item_id'), bytes(2, 'SKU-42')])), bytes(6, Buffer.concat([bytes(1, 'price'), double(5, 719.9)]))]);
const items = bytes(1, Buffer.concat([bytes(1, 'items'), bytes(6, item)]));
const body = bytes(1, Buffer.concat([
  int(1, 1), bytes(8, 'ios'), bytes(9, '18.1'), bytes(10, 'iPhone16,1'), bytes(14, 'com.example.defacto'), bytes(16, '1702'), bytes(25, '1:123:ios:fixture'),
  bytes(3, Buffer.concat([int(1, stamp), bytes(2, '_lte'), int(4, 9007199254740993n)])),
  event('_s', stamp, [param('_o', 'auto')]),
  event('_vs', stamp + 1000, [param('_sn', 'ProductDetail'), param('_si', -9007199254740993n)]),
  event('add_to_cart', stamp + 2000, [param('currency', 'TRY'), param('value', 719.9), param('quantity', 0), param('empty', ''), param('__proto__', 'literal'), items]),
  bytes(50, 'unknown-but-preserved')
]));
const payload = { encoding: 'base64', base64: gzipSync(body).toString('base64'), byteLength: gzipSync(body).length, capturedBytes: gzipSync(body).length, truncated: false, source: 'wire', contentEncoding: 'gzip', contentType: 'application/x-www-form-urlencoded' };
module.exports = { body, payload, stamp, varint, int, bytes, double, param, event };
