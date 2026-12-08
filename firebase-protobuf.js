const { gunzipSync } = require('node:zlib');
const { TextDecoder } = require('node:util');

const MAX_BODY = 1024 * 1024;
const MAX_DECODED = 4 * MAX_BODY;
const MAX_FIELDS = 50000;
const MAX_DEPTH = 20;
const utf8 = new TextDecoder('utf-8', { fatal: true });
const eventAliases = { _vs: 'screen_view', _e: 'user_engagement', _s: 'session_start' };
const isBinaryBody = body => body && typeof body === 'object' && body.encoding === 'base64' && typeof body.base64 === 'string';

function fields(bytes, budget = { remaining: MAX_FIELDS }) {
  let offset = 0;
  const result = [];
  const varint = () => {
    let value = 0n;
    for (let index = 0; index < 10; index++) {
      if (offset >= bytes.length) throw new Error('Protobuf: eksik varint.');
      const byte = bytes[offset++];
      if (index === 9 && byte > 1) throw new Error('Protobuf: varint 64 biti aşıyor.');
      value |= BigInt(byte & 127) << BigInt(index * 7);
      if (!(byte & 128)) return value;
    }
    throw new Error('Protobuf: geçersiz varint.');
  };
  while (offset < bytes.length) {
    if (--budget.remaining < 0) throw new Error('Protobuf alan sınırı aşıldı.');
    const key = varint(), field = Number(key >> 3n), wire = Number(key & 7n);
    if (field < 1 || field > 0x1fffffff) throw new Error('Protobuf: geçersiz alan numarası.');
    let value;
    if (wire === 0) value = varint();
    else {
      let size;
      if (wire === 1) size = 8;
      else if (wire === 5) size = 4;
      else if (wire === 2) {
        const length = varint();
        if (length > BigInt(bytes.length - offset)) throw new Error('Protobuf: eksik alan gövdesi.');
        size = Number(length);
      } else throw new Error(`Protobuf: desteklenmeyen wire türü ${wire}.`);
      if (size > bytes.length - offset) throw new Error('Protobuf: eksik sabit genişlikli alan.');
      value = bytes.subarray(offset, offset + size);
      offset += size;
    }
    result.push({ field, wire, value });
  }
  return result;
}

const values = (list, number, wire) => list.filter(f => f.field === number && f.wire === wire);
const one = (list, number, wire) => values(list, number, wire).at(-1)?.value;
const text = value => value === undefined ? undefined : utf8.decode(value);
const string = (list, number) => text(one(list, number, 2));
function integer(value) {
  if (value === undefined) return undefined;
  const signed = BigInt.asIntN(64, value);
  return signed >= BigInt(Number.MIN_SAFE_INTEGER) && signed <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(signed) : signed.toString();
}
function numeric(bytes, type) {
  const value = type === 'double' ? bytes.readDoubleLE() : bytes.readFloatLE();
  return Number.isFinite(value) ? value : String(value);
}
function put(object, key, value) {
  if (Object.hasOwn(object, key)) object[key] = [object[key], value];
  else Object.defineProperty(object, key, { value, enumerable: true, writable: true, configurable: true });
}

function rawTree(list, depth = 0, budget = { remaining: MAX_FIELDS }) {
  return list.map(({ field, wire, value }) => {
    if (wire === 0) return { field, wire, int: value.toString() };
    // Fixed-width wire types alone cannot distinguish floats from integers.
    if (wire !== 2) return { field, wire, hex: value.toString('hex') };
    try {
      const str = text(value);
      if (!/[\x00-\x08\x0e-\x1f\x7f]/.test(str)) return { field, wire, str };
    } catch (_) { /* Binary length-delimited field. */ }
    if (depth < MAX_DEPTH && budget.remaining > 0) {
      try { return { field, wire, msg: rawTree(fields(value, budget), depth + 1, budget) }; }
      catch (_) { /* Preserve unsupported/ambiguous bytes verbatim. */ }
    }
    return { field, wire, hex: value.toString('hex') };
  });
}

function parameter(list, budget, depth = 0) {
  if (depth > MAX_DEPTH) throw new Error('Protobuf iç içe alan sınırı aşıldı.');
  const name = string(list, 1);
  if (name === undefined || !name || name.length > 256) throw new Error('Parametre adı tanınamadı.');
  let value;
  if (one(list, 2, 2) !== undefined) value = string(list, 2);
  else if (one(list, 3, 0) !== undefined) value = integer(one(list, 3, 0));
  else if (one(list, 5, 1) !== undefined) value = numeric(one(list, 5, 1), 'double');
  else if (one(list, 4, 5) !== undefined) value = numeric(one(list, 4, 5), 'float');
  else if (values(list, 6, 2).length) {
    // SDK nested parameter containers: only map structurally valid name/value pairs.
    value = values(list, 6, 2).map(item => {
      const nested = fields(item.value, budget);
      const children = values(nested, 6, 2);
      const object = {};
      for (const child of children.length ? children : [{ value: item.value }]) {
        const [key, nestedValue] = parameter(fields(child.value, budget), budget, depth + 1);
        put(object, key, nestedValue);
      }
      return object;
    });
  } else throw new Error(`Parametre değeri tanınamadı: ${name}`);
  return [name, value];
}

// Community field map, not an official Google schema:
// https://github.com/lari/firebase-ga4-app-measurement-protobuf
// Unknown fields remain available in the raw tree and original Base64 body.
function mapBatch(root, budget) {
  const bundles = [], warnings = [];
  for (const bundleField of values(root, 1, 2)) {
    const bundle = fields(bundleField.value, budget);
    const app = {};
    for (const [number, name] of [[8, 'platform'], [9, 'os_version'], [10, 'device_model'], [14, 'bundle_id'], [16, 'app_version'], [21, 'app_instance_id'], [25, 'firebase_app_id']]) {
      const value = string(bundle, number);
      if (value !== undefined) put(app, name, value);
    }
    const events = [], user_properties = {};
    for (const property of values(bundle, 3, 2)) {
      try {
        const p = fields(property.value, budget), name = string(p, 2);
        if (!name) continue;
        const value = one(p, 3, 2) !== undefined ? string(p, 3)
          : one(p, 4, 0) !== undefined ? integer(one(p, 4, 0))
            : one(p, 6, 1) !== undefined ? numeric(one(p, 6, 1), 'double') : undefined;
        if (value !== undefined) put(user_properties, name, value);
      } catch (error) { warnings.push(error.message); }
    }
    for (const eventField of values(bundle, 2, 2)) {
      try {
        const e = fields(eventField.value, budget), raw_name = string(e, 2);
        if (!raw_name || !/^[a-zA-Z_][a-zA-Z0-9_]{0,255}$/.test(raw_name)) throw new Error('Olay adı alanı tanınamadı.');
        const params = {};
        for (const p of values(e, 1, 2)) {
          try { const [name, value] = parameter(fields(p.value, budget), budget); put(params, name, value); }
          catch (error) { warnings.push(`${raw_name}: ${error.message}`); }
        }
        const event = { name: eventAliases[raw_name] || raw_name, raw_name, params };
        const timestamp = integer(one(e, 3, 0));
        if (timestamp !== undefined) event.timestamp_millis = timestamp;
        const previous = integer(one(e, 4, 0));
        if (previous !== undefined) event.previous_timestamp_millis = previous;
        events.push(event);
      } catch (error) { warnings.push(error.message); }
    }
    bundles.push({ app, user_properties, events });
  }
  return { bundles, warnings: [...new Set(warnings)].slice(0, 50) };
}

function decodeFirebaseBody(body) {
  if (!isBinaryBody(body)) return null;
  const result = { status: 'error', mapping: 'community-schema-v1' };
  try {
    if (body.truncated) throw new Error('Gövde yakalama sınırında kesilmiş; tam olarak çözümlenmedi.');
    if (body.base64.length > Math.ceil(MAX_BODY / 3) * 4 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(body.base64)) throw new Error('Geçersiz veya çok büyük Base64 gövdesi.');
    let bytes = Buffer.from(body.base64, 'base64');
    if (bytes.length > MAX_BODY) throw new Error('İkili gövde sınırı aşıldı.');
    result.compression = bytes[0] === 0x1f && bytes[1] === 0x8b ? 'gzip' : 'none';
    if (result.compression === 'gzip') bytes = gunzipSync(bytes, { maxOutputLength: MAX_DECODED });
    result.decodedByteLength = bytes.length;
    if (!bytes.length) throw new Error('Boş protobuf gövdesi.');
    const root = fields(bytes);
    result.protobuf = rawTree(root);
    const mapped = mapBatch(root, { remaining: MAX_FIELDS });
    Object.assign(result, mapped);
    result.eventCount = mapped.bundles.reduce((sum, b) => sum + b.events.length, 0);
    result.status = result.eventCount ? (mapped.warnings.length ? 'partial' : 'decoded') : 'unrecognized';
    if (!result.eventCount) result.error = 'Bilinen Firebase olay yapısı bulunamadı. Ham protobuf ve Base64 korunuyor.';
  } catch (error) { result.error = error.message; }
  return result;
}

module.exports = { decodeFirebaseBody, isBinaryBody, fields };
