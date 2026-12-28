import { encodePointerSegment, collectAnchors, resolveLocalRef } from './refs.js';

/**
 * Detect whether a schema can re-enter a `$ref` on the SAME value without descending into
 * `properties`/`patternProperties`/`additionalProperties`/`items`/`prefixItems`, which would
 * recurse without bound.
 *
 * @param {object|boolean} root
 * @returns {boolean}
 */
export function hasUnguardedSameValueCycle(root) {
  if (!isPlainObject(root)) return false;
  const active = new WeakSet();
  const safeDone = new WeakSet();
  const reachableVisited = new WeakSet();

  const dfsSameValue = (node, crossedRef) => {
    if (!isPlainObject(node)) return false;
    if (active.has(node)) return crossedRef;
    if (safeDone.has(node)) return false;
    active.add(node);

    if (Object.hasOwn(node, '$ref')) {
      const res = resolveLocalRef(root, node.$ref);
      if (res.ok && isPlainObject(res.target)) {
        if (active.has(res.target)) {
          active.delete(node);
          return true;
        }
        if (dfsSameValue(res.target, true)) {
          active.delete(node);
          return true;
        }
      }
    }
    for (const arrKey of ['allOf', 'anyOf', 'oneOf']) {
      if (Object.hasOwn(node, arrKey) && Array.isArray(node[arrKey])) {
        for (const sub of node[arrKey]) {
          if (dfsSameValue(sub, crossedRef)) {
            active.delete(node);
            return true;
          }
        }
      }
    }
    for (const singleKey of ['not', 'if', 'then', 'else']) {
      if (Object.hasOwn(node, singleKey) && dfsSameValue(node[singleKey], crossedRef)) {
        active.delete(node);
        return true;
      }
    }
    if (Object.hasOwn(node, 'dependentSchemas') && isPlainObject(node.dependentSchemas)) {
      for (const sub of Object.values(node.dependentSchemas)) {
        if (dfsSameValue(sub, crossedRef)) {
          active.delete(node);
          return true;
        }
      }
    }
    if (Object.hasOwn(node, 'dependencies') && isPlainObject(node.dependencies)) {
      for (const sub of Object.values(node.dependencies)) {
        if (!Array.isArray(sub) && dfsSameValue(sub, crossedRef)) {
          active.delete(node);
          return true;
        }
      }
    }

    active.delete(node);
    safeDone.add(node);
    return false;
  };

  const scan = (node) => {
    if (!isPlainObject(node) || reachableVisited.has(node)) return false;
    reachableVisited.add(node);
    if (dfsSameValue(node, false)) return true;

    if (Object.hasOwn(node, '$ref')) {
      const res = resolveLocalRef(root, node.$ref);
      if (res.ok && scan(res.target)) return true;
    }
    for (const mapKey of ['properties', 'patternProperties']) {
      if (Object.hasOwn(node, mapKey) && isPlainObject(node[mapKey])) {
        for (const sub of Object.values(node[mapKey])) {
          if (scan(sub)) return true;
        }
      }
    }
    for (const singleKey of ['additionalProperties', 'propertyNames', 'not', 'if', 'then', 'else']) {
      if (Object.hasOwn(node, singleKey) && scan(node[singleKey])) return true;
    }
    if (Object.hasOwn(node, 'dependentSchemas') && isPlainObject(node.dependentSchemas)) {
      for (const sub of Object.values(node.dependentSchemas)) {
        if (scan(sub)) return true;
      }
    }
    if (Object.hasOwn(node, 'dependencies') && isPlainObject(node.dependencies)) {
      for (const sub of Object.values(node.dependencies)) {
        if (!Array.isArray(sub) && scan(sub)) return true;
      }
    }
    if (Object.hasOwn(node, 'items') && !Array.isArray(node.items) && scan(node.items)) return true;
    if (Object.hasOwn(node, 'contains') && scan(node.contains)) return true;
    for (const arrKey of ['prefixItems', 'allOf', 'anyOf', 'oneOf']) {
      if (Object.hasOwn(node, arrKey) && Array.isArray(node[arrKey])) {
        for (const sub of node[arrKey]) {
          if (scan(sub)) return true;
        }
      }
    }
    return false;
  };

  return scan(root);
}

export const VALID_TYPES = /* @__PURE__ */ new Set([
  'string', 'number', 'integer', 'boolean', 'null', 'array', 'object',
]);

export const KNOWN_KEYWORDS = /* @__PURE__ */ new Set([
  'type', 'nullable', 'enum', 'const',
  'maximum', 'minimum', 'exclusiveMaximum', 'exclusiveMinimum', 'multipleOf',
  'maxLength', 'minLength', 'pattern', 'format',
  'maxItems', 'minItems', 'uniqueItems', 'prefixItems', 'items', 'contains', 'minContains', 'maxContains',
  'maxProperties', 'minProperties', 'required', 'additionalProperties',
  'properties', 'patternProperties', 'propertyNames', 'dependentRequired', 'dependentSchemas', 'dependencies',
  'allOf', 'anyOf', 'oneOf', 'not', 'if', 'then', 'else', '$ref',
]);

export const STRUCTURAL_KEYWORDS = /* @__PURE__ */ new Set([
  '$schema', '$id', '$anchor', '$defs', 'definitions', 'default',
]);

export const ANNOTATION_KEYWORDS = /* @__PURE__ */ new Set([
  '$comment', '$vocabulary',
  'title', 'description', 'examples',
  'deprecated', 'readOnly', 'writeOnly',
  'contentEncoding', 'contentMediaType', 'contentSchema',
]);

export const UNCOVERED_KEYWORDS = /* @__PURE__ */ new Set([
  '$dynamicRef', '$dynamicAnchor', '$recursiveRef', '$recursiveAnchor',
  '$async',
  'unevaluatedItems', 'unevaluatedProperties',
  'discriminator',
  'formatMinimum', 'formatMaximum', 'formatExclusiveMinimum', 'formatExclusiveMaximum',
  'id',
]);

const ID_FRAGMENT_RE = /^[^#]*#?$/;
const STRING_META_KEYWORDS = ['title', 'description', '$comment', 'contentEncoding', 'contentMediaType'];
const BOOLEAN_META_KEYWORDS = ['deprecated', 'readOnly', 'writeOnly'];

const DRAFT_2020_12_URIS = /* @__PURE__ */ new Set([
  'http://json-schema.org/draft/2020-12/schema',
  'http://json-schema.org/draft/2020-12/schema#',
  'https://json-schema.org/draft/2020-12/schema',
  'https://json-schema.org/draft/2020-12/schema#',
]);

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

export function isAlwaysValid(schema) {
  if (typeof schema === 'boolean') return schema;
  if (!isPlainObject(schema)) return true;
  for (const key of Object.keys(schema)) {
    if (KNOWN_KEYWORDS.has(key) || UNCOVERED_KEYWORDS.has(key)) return false;
  }
  return true;
}

function validatePatternShape(pat, keyLabel, faultPath, keyword, addFault) {
  if (typeof pat !== 'string') {
    addFault(faultPath, keyword, `${keyLabel} must be a string`, { invalid: true });
  }
}

function validatePatternReachable(pat, keyLabel, faultPath, keyword, addFault) {
  if (typeof pat !== 'string') return;
  try {
    new RegExp(pat, 'u');
  } catch (err) {
    addFault(faultPath, keyword, `invalid ${keyLabel} regex "${pat}": ${err.message}`, { invalid: true });
  }
}

function isValidTypeValue(t) {
  if (typeof t === 'string') return VALID_TYPES.has(t);
  if (Array.isArray(t) && t.length > 0) {
    const seen = new Set();
    for (const x of t) {
      if (typeof x !== 'string' || !VALID_TYPES.has(x) || seen.has(x)) return false;
      seen.add(x);
    }
    return true;
  }
  return false;
}

function isUniqueStringArray(arr) {
  if (!Array.isArray(arr)) return false;
  const seen = new Set();
  for (const item of arr) {
    if (typeof item !== 'string' || seen.has(item)) return false;
    seen.add(item);
  }
  return true;
}

function resolveRefTargetPath(canonicalRef, anchorInfo) {
  if (canonicalRef === '#') return '';
  if (canonicalRef.startsWith('#/')) return canonicalRef.slice(1);
  if (canonicalRef.startsWith('#')) {
    return anchorInfo.anchors.get(canonicalRef.slice(1))?.path ?? '';
  }
  return '';
}

/**
 * Walk the entire schema tree upfront (including every `$ref` target!) and collect all
 * meta-schema faults and uncovered-keyword reasons in one pass without stopping at the first fault.
 *
 * @param {object|boolean|null|undefined} root
 * @returns {{ ok: boolean, reasons: string[], uncoveredLabels: string[], invalid: boolean, faults: Array<{ path: string, keyword: string, message: string, invalid: boolean, label: string|null }> }}
 */
export function inspectSchema(root) {
  const reasons = [];
  const seenReasons = new Set();
  const uncoveredLabels = [];
  const seenLabels = new Set();
  const faults = [];
  let invalid = false;

  const addFault = (faultPath, keyword, msg, { invalid: isInvalid = false, label = null } = {}) => {
    if (isInvalid) invalid = true;
    faults.push({ path: faultPath, keyword, message: msg, invalid: isInvalid, label });
    if (!seenReasons.has(msg)) {
      seenReasons.add(msg);
      reasons.push(msg);
    }
    if (!isInvalid && label && !seenLabels.has(label)) {
      seenLabels.add(label);
      uncoveredLabels.push(label);
    }
  };

  if (typeof root === 'boolean') {
    return { ok: true, reasons: [], uncoveredLabels: [], invalid: false, faults: [] };
  }
  if (!isPlainObject(root)) {
    addFault('', 'schema', 'schema root must be an object or boolean', { invalid: true });
    return { ok: false, reasons, uncoveredLabels, invalid, faults };
  }

  const anchorInfo = collectAnchors(root);
  if (!anchorInfo.ok) {
    for (const f of anchorInfo.faults) {
      addFault(f.path, f.keyword, f.message, { invalid: true });
    }
  }

  const visitedShape = new WeakSet();
  const visitedReachable = new WeakSet();

  const walk = (node, isRoot, path, reachable) => {
    if (typeof node === 'boolean') return;
    if (!isPlainObject(node)) {
      addFault(path, 'schema', 'subschema must be an object or boolean', { invalid: true });
      return;
    }
    const doShape = !visitedShape.has(node);
    const doReachable = reachable && !visitedReachable.has(node);
    if (!doShape && !doReachable) return;
    if (doShape) visitedShape.add(node);
    if (doReachable) visitedReachable.add(node);

    if (doShape) {
      if (Object.hasOwn(node, '$schema')) {
        if (typeof node.$schema !== 'string' || !DRAFT_2020_12_URIS.has(node.$schema)) {
          addFault(`${path}/$schema`, '$schema', `$schema "${String(node.$schema)}" is not draft 2020-12`, { invalid: true });
        }
      }
      if (Object.hasOwn(node, '$id')) {
        if (typeof node.$id !== 'string' || !ID_FRAGMENT_RE.test(node.$id)) {
          addFault(`${path}/$id`, '$id', `$id must be a string without a non-empty fragment`, { invalid: true });
        }
      }
      if (Object.hasOwn(node, '$vocabulary')) {
        const vocab = node.$vocabulary;
        if (!isPlainObject(vocab)) {
          addFault(`${path}/$vocabulary`, '$vocabulary', '$vocabulary must be an object', { invalid: true });
        } else {
          for (const [vk, vv] of Object.entries(vocab)) {
            if (typeof vv !== 'boolean') {
              addFault(`${path}/$vocabulary/${encodePointerSegment(vk)}`, '$vocabulary', `$vocabulary["${vk}"] must be a boolean`, { invalid: true });
            }
          }
        }
      }
      for (const metaKey of STRING_META_KEYWORDS) {
        if (Object.hasOwn(node, metaKey) && typeof node[metaKey] !== 'string') {
          addFault(`${path}/${metaKey}`, metaKey, `${metaKey} must be a string`, { invalid: true });
        }
      }
      for (const boolKey of BOOLEAN_META_KEYWORDS) {
        if (Object.hasOwn(node, boolKey) && typeof node[boolKey] !== 'boolean') {
          addFault(`${path}/${boolKey}`, boolKey, `${boolKey} must be a boolean`, { invalid: true });
        }
      }
      if (Object.hasOwn(node, 'examples') && !Array.isArray(node.examples)) {
        addFault(`${path}/examples`, 'examples', 'examples must be an array', { invalid: true });
      }
      if (Object.hasOwn(node, 'type') && !isValidTypeValue(node.type)) {
        addFault(`${path}/type`, 'type', `invalid type ${JSON.stringify(node.type)}`, { invalid: true });
      }
      if (Object.hasOwn(node, 'nullable')) {
        if (typeof node.nullable !== 'boolean') {
          addFault(`${path}/nullable`, 'nullable', 'nullable must be a boolean', { invalid: true });
        } else if (!Object.hasOwn(node, 'type')) {
          addFault(`${path}/nullable`, 'nullable', '"nullable" cannot be used without "type"', { invalid: true });
        } else if (node.nullable === false) {
          const ts = Array.isArray(node.type) ? node.type : [node.type];
          if (ts.includes('null')) {
            addFault(`${path}/nullable`, 'nullable', 'type: null contradicts nullable: false', { invalid: true });
          }
        }
      }
      if (Object.hasOwn(node, 'enum') && (!Array.isArray(node.enum) || node.enum.length === 0)) {
        addFault(`${path}/enum`, 'enum', 'enum must be a non-empty array', { invalid: true });
      }
      for (const numKey of ['maximum', 'minimum', 'exclusiveMaximum', 'exclusiveMinimum']) {
        if (Object.hasOwn(node, numKey) && (typeof node[numKey] !== 'number' || !Number.isFinite(node[numKey]))) {
          addFault(`${path}/${numKey}`, numKey, `${numKey} must be a finite number`, { invalid: true });
        }
      }
      if (Object.hasOwn(node, 'multipleOf')) {
        if (typeof node.multipleOf !== 'number' || !Number.isFinite(node.multipleOf) || node.multipleOf <= 0) {
          addFault(`${path}/multipleOf`, 'multipleOf', 'multipleOf must be a finite positive number', { invalid: true });
        }
      }
      if (Object.hasOwn(node, 'format') && typeof node.format !== 'string') {
        addFault(`${path}/format`, 'format', 'format must be a string', { invalid: true });
      }
      for (const intKey of ['minLength', 'maxLength', 'minItems', 'maxItems', 'minProperties', 'maxProperties', 'minContains', 'maxContains']) {
        if (Object.hasOwn(node, intKey)) {
          const v = node[intKey];
          if (typeof v !== 'number' || !Number.isInteger(v) || v < 0) {
            addFault(`${path}/${intKey}`, intKey, `${intKey} must be a non-negative integer`, { invalid: true });
          }
        }
      }
      if (Object.hasOwn(node, 'uniqueItems') && typeof node.uniqueItems !== 'boolean') {
        addFault(`${path}/uniqueItems`, 'uniqueItems', 'uniqueItems must be a boolean', { invalid: true });
      }
      if (Object.hasOwn(node, 'pattern')) {
        validatePatternShape(node.pattern, 'pattern', `${path}/pattern`, 'pattern', addFault);
      }
      if (Object.hasOwn(node, 'required') && !isUniqueStringArray(node.required)) {
        addFault(`${path}/required`, 'required', 'required must be an array of unique strings', { invalid: true });
      }
      if (Object.hasOwn(node, 'dependentRequired')) {
        if (!isPlainObject(node.dependentRequired)) {
          addFault(`${path}/dependentRequired`, 'dependentRequired', 'dependentRequired must be an object', { invalid: true });
        } else {
          for (const [k, deps] of Object.entries(node.dependentRequired)) {
            if (!isUniqueStringArray(deps)) {
              addFault(`${path}/dependentRequired/${encodePointerSegment(k)}`, 'dependentRequired', `dependentRequired["${k}"] must be an array of unique strings`, { invalid: true });
            }
          }
        }
      }
    }

    if (doReachable) {
      if (!isRoot && Object.hasOwn(node, '$id') && typeof node.$id === 'string' && ID_FRAGMENT_RE.test(node.$id)) {
        addFault(`${path}/$id`, '$id', 'subschema $id is not supported', { label: 'subschema $id' });
      }
      for (const key of Object.keys(node)) {
        if (UNCOVERED_KEYWORDS.has(key)) {
          if (key === 'id') {
            addFault(`${path}/id`, 'id', `uncovered keyword "id"`, { invalid: true });
          } else {
            addFault(`${path}/${encodePointerSegment(key)}`, key, `uncovered keyword "${key}"`, { label: `"${key}"` });
          }
        }
      }
      if (Object.hasOwn(node, 'pattern')) {
        validatePatternReachable(node.pattern, 'pattern', `${path}/pattern`, 'pattern', addFault);
      }
      if (Object.hasOwn(node, '$ref')) {
        const res = resolveLocalRef(root, node.$ref);
        if (!res.ok) {
          const isExternal = res.reason.startsWith('external or unsupported');
          addFault(`${path}/$ref`, '$ref', res.reason, isExternal ? { label: `external $ref "${node.$ref}"` } : { invalid: true });
        } else {
          // Always inspect the resolved target as reachable (even outside $defs/properties).
          walk(res.target, false, resolveRefTargetPath(res.canonicalRef, anchorInfo), true);
        }
      }
    }

    if (Object.hasOwn(node, 'contentSchema')) {
      walk(node.contentSchema, false, `${path}/contentSchema`, false);
    }
    if (Object.hasOwn(node, 'contains')) {
      walk(node.contains, false, `${path}/contains`, reachable);
    }

    for (const mapKey of ['$defs', 'definitions', 'properties', 'patternProperties']) {
      if (Object.hasOwn(node, mapKey)) {
        const map = node[mapKey];
        const isDefMap = mapKey === '$defs' || mapKey === 'definitions';
        if (!isPlainObject(map)) {
          if (doShape) {
            addFault(`${path}/${mapKey}`, mapKey, `${mapKey} must be an object`, { invalid: true });
          }
          continue;
        }
        for (const [k, sub] of Object.entries(map)) {
          const entryPath = `${path}/${mapKey}/${encodePointerSegment(k)}`;
          if (mapKey === 'patternProperties' && doReachable) {
            validatePatternReachable(k, `patternProperties["${k}"]`, entryPath, 'patternProperties', addFault);
          }
          walk(sub, false, entryPath, isDefMap ? false : reachable);
        }
      }
    }

    if (Object.hasOwn(node, 'dependentSchemas')) {
      if (!isPlainObject(node.dependentSchemas)) {
        if (doShape) {
          addFault(`${path}/dependentSchemas`, 'dependentSchemas', 'dependentSchemas must be an object', { invalid: true });
        }
      } else {
        for (const [k, sub] of Object.entries(node.dependentSchemas)) {
          walk(sub, false, `${path}/dependentSchemas/${encodePointerSegment(k)}`, reachable);
        }
      }
    }

    if (Object.hasOwn(node, 'dependencies')) {
      if (!isPlainObject(node.dependencies)) {
        if (doShape) {
          addFault(`${path}/dependencies`, 'dependencies', 'dependencies must be an object', { invalid: true });
        }
      } else {
        for (const [k, val] of Object.entries(node.dependencies)) {
          const depPath = `${path}/dependencies/${encodePointerSegment(k)}`;
          if (Array.isArray(val)) {
            if (doShape && !isUniqueStringArray(val)) {
              addFault(depPath, 'dependencies', `dependencies["${k}"] must be an array of unique strings`, { invalid: true });
            }
          } else {
            walk(val, false, depPath, reachable);
          }
        }
      }
    }

    if (Object.hasOwn(node, 'items')) {
      if (Array.isArray(node.items)) {
        if (doShape) {
          addFault(`${path}/items`, 'items', 'array-form items (draft-07 tuple syntax) is not supported', { invalid: true });
        }
      } else {
        walk(node.items, false, `${path}/items`, reachable);
      }
    }

    for (const arrKey of ['prefixItems', 'allOf', 'anyOf', 'oneOf']) {
      if (Object.hasOwn(node, arrKey)) {
        if (!Array.isArray(node[arrKey]) || node[arrKey].length === 0) {
          if (doShape) {
            addFault(`${path}/${arrKey}`, arrKey, `${arrKey} must be a non-empty array`, { invalid: true });
          }
        } else {
          for (let i = 0; i < node[arrKey].length; i++) {
            walk(node[arrKey][i], false, `${path}/${arrKey}/${i}`, reachable);
          }
        }
      }
    }

    for (const singleKey of ['additionalProperties', 'propertyNames', 'not', 'if', 'then', 'else']) {
      if (Object.hasOwn(node, singleKey)) {
        walk(node[singleKey], false, `${path}/${singleKey}`, reachable);
      }
    }
  };

  walk(root, true, '', true);
  return { ok: reasons.length === 0, reasons, uncoveredLabels, invalid, faults };
}
