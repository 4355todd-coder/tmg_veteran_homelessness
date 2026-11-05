import canonicalize from 'canonicalize';

// Parse before JSON.parse can discard duplicate keys. Bounded input/depth for service use.
export function parseStrict(text) {
  if (typeof text !== 'string' || Buffer.byteLength(text) > 1048576) throw Error('JSON input too large or invalid');
  let i = 0;
  const ws = () => { while (/[\x20\t\r\n]/.test(text[i] ?? '\0')) i++; };
  function string() {
    const start = i++;
    while (i < text.length) {
      if (text[i] === '\\') { i += 2; continue; }
      if (text[i++] === '"') return JSON.parse(text.slice(start, i));
    }
    throw Error('Unterminated string');
  }
  function value(depth = 0) {
    if (depth > 64) throw Error('JSON nesting limit');
    ws();
    if (text[i] === '"') return string();
    if (text[i] === '{') {
      i++; ws(); const obj = Object.create(null), seen = new Set();
      if (text[i] === '}') { i++; return obj; }
      while (true) {
        ws(); if (text[i] !== '"') throw Error('Expected object key');
        const key = string();
        if (seen.has(key)) throw Error('Duplicate JSON key');
        seen.add(key); ws(); if (text[i++] !== ':') throw Error('Expected colon');
        obj[key] = value(depth + 1); ws(); const delimiter = text[i++];
        if (delimiter === '}') return obj;
        if (delimiter !== ',') throw Error('Expected object delimiter');
      }
    }
    if (text[i] === '[') {
      i++; ws(); const arr = [];
      if (text[i] === ']') { i++; return arr; }
      while (true) {
        arr.push(value(depth + 1)); ws(); const delimiter = text[i++];
        if (delimiter === ']') return arr;
        if (delimiter !== ',') throw Error('Expected array delimiter');
      }
    }
    const match = /^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/.exec(text.slice(i));
    if (!match) throw Error('Invalid JSON value');
    i += match[0].length; return JSON.parse(match[0]);
  }
  const result = value(); ws(); if (i !== text.length) throw Error('Trailing JSON content');
  validate(result); return result;
}

function validate(value, seen = new Set(), depth = 0) {
  if (depth > 64) throw Error('JSON nesting limit');
  if (value === null || typeof value === 'boolean') return;
  if (typeof value === 'string') { if (!value.isWellFormed()) throw Error('Lone surrogate'); return; }
  if (typeof value === 'number') { if (!Number.isFinite(value)) throw Error('Nonfinite number'); return; }
  if (typeof value !== 'object') throw Error('Unsupported JSON type');
  if (seen.has(value)) throw Error('Cyclic JSON'); seen.add(value);
  if (!Array.isArray(value) && ![Object.prototype, null].includes(Object.getPrototypeOf(value))) throw Error('Plain JSON objects required');
  if (Object.getOwnPropertySymbols(value).length) throw Error('Symbol keys forbidden');
  if (Array.isArray(value) && Object.keys(value).length !== value.length) throw Error('Sparse or extended array');
  if (Array.isArray(value) && Object.keys(value).some((key,index)=>key!==String(index))) throw Error('Sparse or extended array');
  for (const [key, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(value))) {
    if (Array.isArray(value) && key === 'length') continue;
    if (!descriptor.enumerable || descriptor.get || descriptor.set) throw Error('Non-data JSON property');
    if (!key.isWellFormed()) throw Error('Lone surrogate key');
    validate(descriptor.value, seen, depth + 1);
  }
  seen.delete(value);
}

export function canonicalBytes(value) {
  validate(value); return Buffer.from(canonicalize(value), 'utf8');
}
export function parseCanonical(bytes) {
  const data = Buffer.from(bytes);
  const value = parseStrict(new TextDecoder('utf-8', { fatal: true }).decode(data));
  if (!canonicalBytes(value).equals(data)) throw Error('Noncanonical envelope bytes');
  return value;
}
