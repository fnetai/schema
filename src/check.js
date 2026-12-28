/**
 * Pure JavaScript runtime interpreter over models built by `buildSchemaModel`.
 * No dynamic code evaluation — safe under ahead-of-time compilation.
 */

import { checkFormat } from './format-check.js';

const BRANCH_ERROR_CAP = 1000;

const isObj = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

const escapePointer = (k) => k.replace(/~/g, '~0').replace(/\//g, '~1');

const textLength = (s) => {
  let n = 0;
  for (const _ of s) n++;
  return n;
};

const deepEqual = (a, b) => {
  if (a === b) return true;
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    if (Array.isArray(a) !== Array.isArray(b)) return false;
    if (Array.isArray(a)) return a.length === b.length && a.every((x, i) => deepEqual(x, b[i]));
    const k = Object.keys(a);
    return k.length === Object.keys(b).length && k.every((x) => Object.hasOwn(b, x) && deepEqual(a[x], b[x]));
  }
  return a !== a && b !== b;
};

const matchesType = (type, v) => {
  switch (type) {
    case 'string': return typeof v === 'string';
    case 'number': return typeof v === 'number';
    case 'integer': return typeof v === 'number' && !(v % 1) && !Number.isNaN(v);
    case 'boolean': return typeof v === 'boolean';
    case 'null': return v === null;
    case 'array': return Array.isArray(v);
    case 'object': return isObj(v);
    default: throw new Error(`Unknown JSON Schema type "${type}"`);
  }
};

const matchesAnyType = (types, v) => {
  for (let i = 0; i < types.length; i++) {
    if (matchesType(types[i], v)) return true;
  }
  return false;
};

const findDuplicate = (a, scalarTypes) => {
  if (scalarTypes) {
    const seen = new Map();
    for (let i = a.length; i--;) {
      if (!matchesAnyType(scalarTypes, a[i])) continue;
      if (seen.has(a[i])) return [i, seen.get(a[i])];
      seen.set(a[i], i);
    }
    return null;
  }
  for (let i = a.length; i--;) {
    for (let j = i; j--;) {
      if (deepEqual(a[i], a[j])) return [i, j];
    }
  }
  return null;
};

const extraKeys = (d, known, regexes) => {
  const out = [];
  for (const k in d) {
    if (!Object.hasOwn(d, k)) continue;
    if (known && known.has(k)) continue;
    if (regexes && regexes.some((r) => r.test(k))) continue;
    out.push(k);
  }
  return out;
};

const decParts = (x) => {
  const m = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(String(x));
  if (!m) return null;
  const frac = m[3] || '';
  let dg = (m[2] + frac).replace(/^0+/, '') || '0';
  let ex = (m[4] ? Number(m[4]) : 0) - frac.length;
  let z = 0;
  while (z < dg.length - 1 && dg.charCodeAt(dg.length - 1 - z) === 48) z++;
  if (z > 0) {
    dg = dg.slice(0, -z);
    ex += z;
  }
  return { dg, ex };
};

const isMultipleOf = (d, m) => {
  if (m === 0) return false;
  const r = d / m;
  if (r === parseInt(r)) return true;
  if (!Number.isFinite(d) || !Number.isFinite(m)) return false;
  if (d === 0) return true;
  const a = decParts(d);
  const b = decParts(m);
  if (!a || !b) return false;
  const diff = a.ex - b.ex;
  if (diff > 4000 || diff < -4000) return false;
  if (diff >= 0) return (BigInt(a.dg) * (10n ** BigInt(diff))) % BigInt(b.dg) === 0n;
  return BigInt(a.dg) % (BigInt(b.dg) * (10n ** BigInt(-diff))) === 0n;
};

const checkBound = (d, failOp, limit) => {
  if (Number.isNaN(d)) return true;
  switch (failOp) {
    case '>': return d > limit;
    case '<': return d < limit;
    case '>=': return d >= limit;
    case '<=': return d <= limit;
    default: throw new Error(`Unknown bound operator "${failOp}"`);
  }
};

const valueEquals = (d, v, isComplex) => (isComplex ? deepEqual(d, v) : d === v);

const pushFault = (E, instancePath, schemaPath, keyword, params, message) => {
  E.push({ instancePath, schemaPath, keyword, params, message });
};

const pushCapped = (target, src) => {
  if (target.length < BRANCH_ERROR_CAP) {
    const take = Math.min(src.length, BRANCH_ERROR_CAP - target.length);
    for (let i = 0; i < take; i++) target.push(src[i]);
  }
};

const modelCache = /* @__PURE__ */ new WeakMap();

function getCache(model) {
  let cache = modelCache.get(model);
  if (cache) return cache;
  const regexes = new Map();
  const getRegex = (pattern) => {
    let re = regexes.get(pattern);
    if (!re) {
      re = new RegExp(pattern, 'u');
      regexes.set(pattern, re);
    }
    return re;
  };
  const ruleData = new WeakMap();
  const getExtraMatchers = (rule) => {
    let entry = ruleData.get(rule);
    if (!entry) {
      entry = {
        known: rule.knownKeys.length > 0 ? new Set(rule.knownKeys) : null,
        res: rule.patternKeys.length > 0 ? rule.patternKeys.map(getRegex) : null,
      };
      ruleData.set(rule, entry);
    }
    return entry;
  };
  cache = { getRegex, getExtraMatchers };
  modelCache.set(model, cache);
  return cache;
}

function runPlace(model, cache, placeId, d, p, E, memo) {
  const place = model.places[placeId];
  if (memo && place.memo) {
    if (d === null || typeof d !== 'object') {
      execPlace(model, cache, place, d, p, E, memo);
      return;
    }
    let pm = memo.maps.get(place.id);
    if (!pm) {
      pm = new Map();
      memo.maps.set(place.id, pm);
    }
    const hit = pm.get(d);
    if (hit && hit.gen === memo.gen && hit.p === p) {
      pushCapped(E, hit.errs);
      return;
    }
    const startGen = memo.gen;
    const local = [];
    execPlace(model, cache, place, d, p, local, memo);
    if (memo.gen === startGen) {
      pm.set(d, { gen: startGen, p, errs: local });
    }
    pushCapped(E, local);
    return;
  }
  execPlace(model, cache, place, d, p, E, memo);
}

function execRule(model, cache, rule, d, p, E, memo) {
  switch (rule.kind) {
    case 'falseSchema':
      pushFault(E, p, rule.schemaPath, rule.keyword, rule.params, rule.message);
      return;
    case 'type':
      if (!matchesAnyType(rule.testTypes ?? rule.types, d)) {
        pushFault(E, p, rule.schemaPath, rule.keyword, rule.params, rule.message);
      }
      return;
    case 'ref':
      runPlace(model, cache, rule.placeId, d, p, E, memo);
      return;
    case 'const':
      if (!valueEquals(d, rule.value, rule.isComplex)) {
        pushFault(E, p, rule.schemaPath, rule.keyword, rule.params, rule.message);
      }
      return;
    case 'enum': {
      let ok = false;
      for (let i = 0; i < rule.values.length; i++) {
        const v = rule.values[i];
        if (valueEquals(d, v, v !== null && typeof v === 'object')) {
          ok = true;
          break;
        }
      }
      if (!ok) {
        pushFault(E, p, rule.schemaPath, rule.keyword, rule.params, rule.message);
      }
      return;
    }
    case 'not': {
      if (rule.placeId === null) {
        pushFault(E, p, rule.schemaPath, rule.keyword, rule.params, rule.message);
        return;
      }
      const subE = [];
      runPlace(model, cache, rule.placeId, d, p, subE, memo);
      if (!subE.length) {
        const fault = { instancePath: p, schemaPath: rule.schemaPath, keyword: rule.keyword, params: rule.params, message: rule.message };
        if (rule.forbidden !== undefined) fault.forbidden = rule.forbidden;
        E.push(fault);
      }
      return;
    }
    case 'anyOf': {
      let ok = false;
      const errs = [];
      for (let i = 0; i < rule.branchPlaceIds.length; i++) {
        const e = [];
        runPlace(model, cache, rule.branchPlaceIds[i], d, p, e, memo);
        if (!e.length) ok = true;
        else if (!ok) pushCapped(errs, e);
      }
      if (ok) return;
      for (let i = 0; i < errs.length; i++) E.push(errs[i]);
      pushFault(E, p, rule.schemaPath, 'anyOf', {}, 'must match a schema in anyOf');
      return;
    }
    case 'oneOf': {
      const errs = [];
      let hit = null;
      for (let i = 0; i < rule.branchPlaceIds.length; i++) {
        const e = [];
        runPlace(model, cache, rule.branchPlaceIds[i], d, p, e, memo);
        if (!e.length) {
          if (hit !== null) {
            hit = [hit, i];
            break;
          }
          hit = i;
        } else {
          pushCapped(errs, e);
        }
      }
      if (hit !== null && !Array.isArray(hit)) return;
      for (let i = 0; i < errs.length; i++) E.push(errs[i]);
      pushFault(E, p, rule.schemaPath, 'oneOf', { passingSchemas: hit }, 'must match exactly one schema in oneOf');
      return;
    }
    case 'allOf':
      for (let i = 0; i < rule.branchPlaceIds.length; i++) {
        runPlace(model, cache, rule.branchPlaceIds[i], d, p, E, memo);
      }
      return;
    case 'ifThenElse': {
      const ifE = [];
      runPlace(model, cache, rule.ifPlaceId, d, p, ifE, memo);
      if (!ifE.length) {
        if (rule.thenPlaceId !== null) {
          const n = E.length;
          runPlace(model, cache, rule.thenPlaceId, d, p, E, memo);
          if (E.length > n) {
            pushFault(E, p, rule.schemaPath, rule.keyword, rule.thenParams, rule.thenMessage);
          }
        }
      } else if (rule.elsePlaceId !== null) {
        const n = E.length;
        runPlace(model, cache, rule.elsePlaceId, d, p, E, memo);
        if (E.length > n) {
          pushFault(E, p, rule.schemaPath, rule.keyword, rule.elseParams, rule.elseMessage);
        }
      }
      return;
    }
    case 'numberBound':
      if (checkBound(d, rule.failOp, rule.limit)) {
        pushFault(E, p, rule.schemaPath, rule.keyword, rule.params, rule.message);
      }
      return;
    case 'multipleOf':
      if (!isMultipleOf(d, rule.multipleOf)) {
        pushFault(E, p, rule.schemaPath, rule.keyword, rule.params, rule.message);
      }
      return;
    case 'stringLength': {
      const len = textLength(d);
      if (rule.failOp === '>' ? len > rule.limit : len < rule.limit) {
        pushFault(E, p, rule.schemaPath, rule.keyword, rule.params, rule.message);
      }
      return;
    }
    case 'pattern':
      if (!cache.getRegex(rule.pattern).test(d)) {
        pushFault(E, p, rule.schemaPath, rule.keyword, rule.params, rule.message);
      }
      return;
    case 'format':
      if (!checkFormat(rule.format, d)) {
        pushFault(E, p, rule.schemaPath, rule.keyword, rule.params, rule.message);
      }
      return;
    case 'arrayLength':
      if (rule.failOp === '>' ? d.length > rule.limit : d.length < rule.limit) {
        pushFault(E, p, rule.schemaPath, rule.keyword, rule.params, rule.message);
      }
      return;
    case 'prefixItems':
      for (let i = 0; i < rule.items.length; i++) {
        const item = rule.items[i];
        if (d.length > item.index) {
          runPlace(model, cache, item.placeId, d[item.index], `${p}/${item.index}`, E, memo);
        }
      }
      return;
    case 'itemsMax':
      if (d.length > rule.limit) {
        pushFault(E, p, rule.schemaPath, rule.keyword, rule.params, rule.message);
      }
      return;
    case 'items':
      for (let i = rule.startIndex; i < d.length; i++) {
        runPlace(model, cache, rule.placeId, d[i], `${p}/${i}`, E, memo);
      }
      return;
    case 'contains': {
      if (rule.impossible) {
        pushFault(E, p, rule.schemaPath, rule.keyword, rule.params, rule.message);
        return;
      }
      let hits = 0;
      const ce = [];
      for (let i = 0; i < d.length; i++) {
        const e = [];
        runPlace(model, cache, rule.placeId, d[i], `${p}/${i}`, e, memo);
        if (!e.length) {
          hits++;
          if (rule.maxContains !== null ? hits > rule.maxContains : hits >= rule.minContains) {
            break;
          }
        } else {
          pushCapped(ce, e);
        }
      }
      if (hits < rule.minContains || (rule.maxContains !== null && hits > rule.maxContains)) {
        for (let j = 0; j < ce.length; j++) E.push(ce[j]);
        pushFault(E, p, rule.schemaPath, rule.keyword, rule.params, rule.message);
      }
      return;
    }
    case 'uniqueItems': {
      const dup = findDuplicate(d, rule.uniqueMode === 'scalar' ? rule.scalarTypes : null);
      if (dup) {
        pushFault(
          E,
          p,
          rule.schemaPath,
          rule.keyword,
          { i: dup[0], j: dup[1] },
          `must NOT have duplicate items (items ## ${dup[1]} and ${dup[0]} are identical)`
        );
      }
      return;
    }
    case 'defaults':
      for (let i = 0; i < rule.items.length; i++) {
        const item = rule.items[i];
        if (!Object.hasOwn(d, item.key) || d[item.key] === undefined) {
          const val = item.isComplex ? structuredClone(item.value) : item.value;
          if (item.key === '__proto__') {
            Object.defineProperty(d, item.key, {
              value: val,
              writable: true,
              enumerable: true,
              configurable: true,
            });
          } else {
            d[item.key] = val;
          }
          if (memo) memo.gen++;
        }
      }
      return;
    case 'propertyCount': {
      const count = Object.keys(d).length;
      if (rule.failOp === '>' ? count > rule.limit : count < rule.limit) {
        pushFault(E, p, rule.schemaPath, rule.keyword, rule.params, rule.message);
      }
      return;
    }
    case 'required':
      for (let i = 0; i < rule.items.length; i++) {
        const item = rule.items[i];
        if (!Object.hasOwn(d, item.key) || d[item.key] === undefined) {
          pushFault(E, p, item.schemaPath, rule.keyword, item.params, item.message);
        }
      }
      return;
    case 'propertyNames':
      for (const k in d) {
        if (!Object.hasOwn(d, k)) continue;
        const pe = [];
        runPlace(model, cache, rule.placeId, k, p, pe, memo);
        if (pe.length) {
          for (let j = 0; j < pe.length; j++) E.push({ ...pe[j], propertyName: k });
          pushFault(E, p, rule.schemaPath, rule.keyword, { propertyName: k }, rule.message);
        }
      }
      return;
    case 'additionalPropertiesFalse': {
      const { known, res } = cache.getExtraMatchers(rule);
      const extras = extraKeys(d, known, res);
      for (let i = 0; i < extras.length; i++) {
        pushFault(E, p, rule.schemaPath, rule.keyword, { additionalProperty: extras[i] }, rule.message);
      }
      return;
    }
    case 'additionalPropertiesSchema': {
      const { known, res } = cache.getExtraMatchers(rule);
      const extras = extraKeys(d, known, res);
      for (let i = 0; i < extras.length; i++) {
        const k = extras[i];
        runPlace(model, cache, rule.placeId, d[k], `${p}/${escapePointer(k)}`, E, memo);
      }
      return;
    }
    case 'properties':
      for (let i = 0; i < rule.items.length; i++) {
        const item = rule.items[i];
        if (Object.hasOwn(d, item.key) && d[item.key] !== undefined) {
          runPlace(model, cache, item.placeId, d[item.key], `${p}/${item.pointerSegment}`, E, memo);
        }
      }
      return;
    case 'patternProperties':
      for (let i = 0; i < rule.items.length; i++) {
        const item = rule.items[i];
        const re = cache.getRegex(item.pattern);
        for (const k in d) {
          if (Object.hasOwn(d, k) && re.test(k)) {
            runPlace(model, cache, item.placeId, d[k], `${p}/${escapePointer(k)}`, E, memo);
          }
        }
      }
      return;
    case 'dependentRequired':
      for (let i = 0; i < rule.items.length; i++) {
        const item = rule.items[i];
        if (Object.hasOwn(d, item.key) && d[item.key] !== undefined) {
          for (let j = 0; j < item.deps.length; j++) {
            const dep = item.deps[j];
            if (!Object.hasOwn(d, dep.missingProperty) || d[dep.missingProperty] === undefined) {
              pushFault(E, p, dep.schemaPath, rule.keyword, dep.params, dep.message);
            }
          }
        }
      }
      return;
    case 'dependentSchemas':
      for (let i = 0; i < rule.items.length; i++) {
        const item = rule.items[i];
        if (Object.hasOwn(d, item.key) && d[item.key] !== undefined) {
          runPlace(model, cache, item.placeId, d, p, E, memo);
        }
      }
      return;
    default:
      throw new Error(`Unhandled schema model rule kind "${rule.kind}"`);
  }
}

function execPlace(model, cache, place, d, p, E, memo) {
  for (let i = 0; i < place.groups.length; i++) {
    const group = place.groups[i];
    if (group.guardType !== null) {
      if (matchesType(group.guardType, d)) {
        for (let j = 0; j < group.rules.length; j++) {
          execRule(model, cache, group.rules[j], d, p, E, memo);
        }
      } else if (group.elseTypeError) {
        const err = group.elseTypeError;
        pushFault(E, p, err.schemaPath, err.keyword, err.params, err.message);
      }
    } else {
      for (let j = 0; j < group.rules.length; j++) {
        execRule(model, cache, group.rules[j], d, p, E, memo);
      }
    }
  }
}

/**
 * Validate `value` against a compiled `model` from `buildSchemaModel`.
 *
 * Returns an array of fault objects (`[]` when valid). Mutates `value` in place
 * to apply schema defaults only when `model` was built with defaults enabled
 * (`useDefaults !== false`).
 *
 * @param {object} model
 * @param {unknown} value
 * @returns {Array<{ instancePath: string, schemaPath: string, keyword: string, params: object, message: string, propertyName?: string, forbidden?: unknown[] }>}
 */
export function check(model, value) {
  const E = [];
  const cache = getCache(model);
  const memo = model.helpers.memo ? { gen: 0, maps: new Map() } : null;
  runPlace(model, cache, model.rootPlaceId, value, '', E, memo);
  return E;
}
