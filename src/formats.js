/**
 * Format metadata aligned with `ajv-formats` `fullFormats`.
 *
 * Unknown format names return `null` so they are ignored, matching Ajv `strict: false`.
 */
const FORMAT_INFO = /* @__PURE__ */ Object.freeze({
  date: /* @__PURE__ */ Object.freeze({ type: 'string', needsRegex: true, alwaysValid: false }),
  time: /* @__PURE__ */ Object.freeze({ type: 'string', needsRegex: true, alwaysValid: false }),
  'date-time': /* @__PURE__ */ Object.freeze({ type: 'string', needsRegex: true, alwaysValid: false }),
  'iso-time': /* @__PURE__ */ Object.freeze({ type: 'string', needsRegex: true, alwaysValid: false }),
  'iso-date-time': /* @__PURE__ */ Object.freeze({ type: 'string', needsRegex: true, alwaysValid: false }),
  duration: /* @__PURE__ */ Object.freeze({ type: 'string', needsRegex: true, alwaysValid: false }),
  uri: /* @__PURE__ */ Object.freeze({ type: 'string', needsRegex: true, alwaysValid: false }),
  'uri-reference': /* @__PURE__ */ Object.freeze({ type: 'string', needsRegex: true, alwaysValid: false }),
  'uri-template': /* @__PURE__ */ Object.freeze({ type: 'string', needsRegex: true, alwaysValid: false }),
  url: /* @__PURE__ */ Object.freeze({ type: 'string', needsRegex: true, alwaysValid: false }),
  email: /* @__PURE__ */ Object.freeze({ type: 'string', needsRegex: true, alwaysValid: false }),
  hostname: /* @__PURE__ */ Object.freeze({ type: 'string', needsRegex: true, alwaysValid: false }),
  ipv4: /* @__PURE__ */ Object.freeze({ type: 'string', needsRegex: true, alwaysValid: false }),
  ipv6: /* @__PURE__ */ Object.freeze({ type: 'string', needsRegex: true, alwaysValid: false }),
  regex: /* @__PURE__ */ Object.freeze({ type: 'string', needsRegex: true, alwaysValid: false }),
  uuid: /* @__PURE__ */ Object.freeze({ type: 'string', needsRegex: true, alwaysValid: false }),
  'json-pointer': /* @__PURE__ */ Object.freeze({ type: 'string', needsRegex: true, alwaysValid: false }),
  'json-pointer-uri-fragment': /* @__PURE__ */ Object.freeze({ type: 'string', needsRegex: true, alwaysValid: false }),
  'relative-json-pointer': /* @__PURE__ */ Object.freeze({ type: 'string', needsRegex: true, alwaysValid: false }),
  byte: /* @__PURE__ */ Object.freeze({ type: 'string', needsRegex: true, alwaysValid: false }),
  int32: /* @__PURE__ */ Object.freeze({ type: 'number', needsRegex: false, alwaysValid: false }),
  int64: /* @__PURE__ */ Object.freeze({ type: 'number', needsRegex: false, alwaysValid: false }),
  float: /* @__PURE__ */ Object.freeze({ type: 'number', needsRegex: false, alwaysValid: true }),
  double: /* @__PURE__ */ Object.freeze({ type: 'number', needsRegex: false, alwaysValid: true }),
  password: /* @__PURE__ */ Object.freeze({ type: 'string', needsRegex: false, alwaysValid: true }),
  binary: /* @__PURE__ */ Object.freeze({ type: 'string', needsRegex: false, alwaysValid: true }),
});

/**
 * Return metadata for a known format name, or `null` if unknown.
 * @param {unknown} name
 * @returns {{ type: 'string'|'number', needsRegex: boolean, alwaysValid: boolean } | null}
 */
export function getFormatInfo(name) {
  if (typeof name !== 'string' || !Object.hasOwn(FORMAT_INFO, name)) return null;
  return FORMAT_INFO[name];
}

export { FORMAT_INFO };
