/**
 * Standalone @fnet/schema test suite — requires NO external CLI checkout or env vars.
 * Verifies recorded parity fixture, static no-eval guard, runtime-neutral read.js,
 * flags subpath, and human-readable lines formatting across every fault kind.
 */
import { describe, test, expect } from 'bun:test';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { Glob } from 'bun';
import validateSchema, * as schemaPkg from '../.workspace/bun/dist/default/esm/index.js';
import * as readMod from '../src/read.js';
import { hasUnguardedSameValueCycle } from '../src/read.js';
import { formatFaultLine } from '../src/lines.js';
import { stripForbiddenForAjv } from './ajv-parity-helper.js';
import {
  inspectSchema,
  buildSchemaModel,
  check,
  checkFormat,
  extractFlags,
  readCliArgs,
  InputError,
  formatFaultLines,
} from '../.workspace/bun/dist/default/esm/index.js';

const PKG_ROOT = path.resolve(import.meta.dir, '..');
const BUILT_PKG = path.join(PKG_ROOT, '.workspace/bun/package.json');
const BUILT_CJS = path.join(PKG_ROOT, '.workspace/bun/dist/default/cjs/index.cjs');
const FIXTURE = JSON.parse(fs.readFileSync(path.join(import.meta.dir, 'corpus-fixture.json'), 'utf8'));

describe('@fnet/schema standalone guards', () => {
  test('src/ contains zero eval( or new Function calls', async () => {
    const srcDir = path.join(PKG_ROOT, 'src');
    const files = [];
    for await (const f of new Glob('**/*.js').scan({ cwd: srcDir, absolute: true })) {
      files.push(f);
      const text = fs.readFileSync(f, 'utf8');
      // Strip comments so prose notes do not trip the static dynamic-eval guard.
      const code = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
      expect(/\beval\s*\(/.test(code), `eval( in ${f}`).toBe(false);
      expect(/\bnew\s+Function\b/.test(code), `new Function in ${f}`).toBe(false);
    }
    expect(files.length).toBeGreaterThanOrEqual(16);
  });

  test('built package exports both ESM & CJS, and default export checks values without mutating input', () => {
    const pkg = JSON.parse(fs.readFileSync(BUILT_PKG, 'utf8'));
    expect(pkg.exports?.['.']?.import).toBe('./dist/default/esm/index.js');
    expect(pkg.exports?.['.']?.require).toBe('./dist/default/cjs/index.cjs');
    // Only the minimal public surface is exported.
    expect(Object.keys(schemaPkg).sort()).toEqual([
      'InputError',
      'buildSchemaModel',
      'check',
      'checkFormat',
      'default',
      'extractFlags',
      'formatFaultLines',
      'inspectSchema',
      'readCliArgs',
      'resolveLocalRef',
    ]);
    // ISC notice must survive into the built outputs.
    const builtEsm = fs.readFileSync(path.join(PKG_ROOT, '.workspace/bun/dist/default/esm/index.js'), 'utf8');
    const builtCjs = fs.readFileSync(BUILT_CJS, 'utf8');
    expect(builtEsm).toContain('Copyright (c) 2016, Contributors');
    expect(builtCjs).toContain('Copyright (c) 2016, Contributors');

    const schema = {
      type: 'object',
      required: ['name'],
      properties: {
        name: { type: 'string' },
        count: { type: 'integer', default: 1 },
      },
    };
    const input = { name: 'Ada' };
    const okRes = validateSchema({ schema, value: input });
    expect(okRes).toEqual({ valid: true, value: { name: 'Ada', count: 1 }, faults: [], lines: [] });
    // Caller's object is untouched.
    expect(input).toEqual({ name: 'Ada' });

    const badRes = validateSchema({ schema, value: { count: 'nope' } });
    expect(badRes.valid).toBe(false);
    expect(badRes.lines).toEqual(['name: is required', 'count: must be an integer']);

    const flagsRes = validateSchema({ schema, value: { count: 'nope' }, mode: 'flags' });
    expect(flagsRes.lines).toEqual(['--name: is required', '--count: must be an integer']);

    expect(() => validateSchema({
      schema: { type: 'object', properties: { a: { type: 'object', unevaluatedProperties: false } } },
      value: {},
    })).toThrow('schema: keyword "unevaluatedProperties" is not supported (#/properties/a/unevaluatedProperties)');

    expect(() => validateSchema({ schema: { minLength: 2.5 }, value: 'x' })).toThrow(/^schema: minLength must be a non-negative integer \(#\/minLength\)$/);

    const cjsRes = spawnSync(process.execPath, ['-e', `
      const pkg = require(${JSON.stringify(BUILT_CJS)});
      const out = pkg.default({ schema: { type: 'object', properties: { a: { type: 'integer', default: 2 } } }, value: {} });
      console.log(JSON.stringify(out));
    `], { encoding: 'utf8' });
    expect(cjsRes.status).toBe(0);
    expect(JSON.parse(cjsRes.stdout)).toEqual({ valid: true, value: { a: 2 }, faults: [], lines: [] });
  });

  test('read.js omits Rust-specific helpers while keeping runtime-neutral cycle check', () => {
    expect('parseRustMultipleOfDivisor' in readMod).toBe(false);
    expect('hasUnsupportedRustRegex' in readMod).toBe(false);
    expect('parseRustMultipleOfDivisor' in schemaPkg).toBe(false);
    expect('hasUnsupportedRustRegex' in schemaPkg).toBe(false);
    expect(hasUnguardedSameValueCycle({ not: { anyOf: [{ $ref: '#' }] } })).toBe(true);
    expect(hasUnguardedSameValueCycle({ properties: { child: { $ref: '#' } } })).toBe(false);
  });

  test('inspectSchema catches invalid meta-schemas and uncovered keywords', () => {
    const invalidCases = [
      [{ minLength: 2.5 }, '/minLength', 'minLength'],
      [{ dependencies: { a: 123 } }, '/dependencies/a', 'schema'],
      [{ contentSchema: 123 }, '/contentSchema', 'schema'],
      [{ type: 'bogus' }, '/type', 'type'],
      [{ required: ['a', 'a'] }, '/required', 'required'],
      [{ pattern: '[' }, '/pattern', 'pattern'],
      [{ items: [{ type: 'string' }] }, '/items', 'items'],
      [{ anyOf: [] }, '/anyOf', 'anyOf'],
    ];
    for (const [s, expectedPath, expectedKeyword] of invalidCases) {
      const res = inspectSchema(s);
      expect(res.ok, JSON.stringify(s)).toBe(false);
      expect(res.invalid, JSON.stringify(s)).toBe(true);
      expect(res.faults.some((f) => f.path === expectedPath && f.keyword === expectedKeyword)).toBe(true);
    }
    const uncovered = inspectSchema({ type: 'object', unevaluatedProperties: false });
    expect(uncovered.ok).toBe(false);
    expect(uncovered.invalid).toBe(false);
    expect(uncovered.uncoveredLabels).toContain('"unevaluatedProperties"');
    expect(inspectSchema({ type: 'string', 'x-custom': 123 }).ok).toBe(true);
  });

  test('check fails closed on unknown rule kind and handles 1M-item error cap', () => {
    const fakeModel = {
      schema: {},
      rootPlaceId: 0,
      places: [{ id: 0, memo: false, groups: [{ guardType: null, elseTypeError: null, rules: [{ kind: 'nonExistent' }] }] }],
      helpers: { memo: false },
      formats: [],
      needsRegex: false,
    };
    expect(() => check(fakeModel, {})).toThrow(/Unhandled schema model rule kind "nonExistent"/);

    const huge = new Array(1_000_000).fill(1);
    for (const key of ['anyOf', 'oneOf']) {
      const s = { [key]: [{ type: 'array', items: { type: 'string' } }] };
      const errs = check(buildSchemaModel(s), huge);
      expect(errs.length).toBe(1_001);
      expect(errs[1_000].keyword).toBe(key);
    }
    expect(checkFormat('unknown-format', 'anything')).toBe(true);
  });

  test('flags subpath works standalone without importing read/model/check', () => {
    const schema = {
      type: 'object',
      properties: {
        name: { type: 'string' },
        dryRun: { type: 'boolean' },
      },
    };
    const graph = extractFlags(schema);
    const res = readCliArgs(['--name', 'Ada', '--dry-run'], { graph });
    expect(res.input).toEqual({ name: 'Ada', dryRun: true });
    expect(readCliArgs(['--json'], { graph }).input).toEqual({ json: true });
    expect(readCliArgs(['--cli-mode', 'call'], { graph }).input).toEqual({ 'cli-mode': 'call', cliMode: 'call' });
    expect(readCliArgs(['-h'], { graph }).help).toBe('text');
    expect(readCliArgs(['-h', 'localhost'], { graph }).input).toEqual({ h: 'localhost' });
    expect(readCliArgs(['--cli-mode', 'call'], { graph, reservedValueOpts: ['cli-mode'] }).own).toEqual({ 'cli-mode': 'call' });
    expect(() => readCliArgs(['--dry-run', 'yes'], { graph })).toThrow('--dry-run: must be true or false');
    expect(() => readCliArgs(['--name'], { graph })).toThrow('--name: needs a value');
    expect(() => readCliArgs(['--no-dry-run=false'], { graph })).toThrow('--no-dry-run: takes no value');
    expect(() => readCliArgs(['--__proto__.x', '1'], { graph })).toThrow('--__proto__.x: is not allowed as a name');
    expect(() => readCliArgs(['--=1'], { graph })).toThrow('"": is not allowed as a name');
    expect(() => readCliArgs(['--dry-run', 'yes'], { graph })).toThrow(InputError);
  });
});

describe('@fnet/schema recorded corpus fixture parity', () => {
  test('matches all recorded generated-Bun cases identically (verdict, faults, defaults)', () => {
    expect(FIXTURE.cases.length).toBeGreaterThan(700);
    for (const c of FIXTURE.cases) {
      const model = buildSchemaModel(c.schema, { useDefaults: c.useDefaults });
      const d = structuredClone(c.value);
      const faults = check(model, d);
      expect(faults.length === 0, `verdict ${c.label}`).toBe(c.ok);
      expect(JSON.stringify(stripForbiddenForAjv(faults)), `faults ${c.label}`).toBe(JSON.stringify(c.faults));
      expect(JSON.stringify(d), `defaults ${c.label}`).toBe(JSON.stringify(c.after));
    }
  });

  test('100-deep cyclic memoized $ref and __proto__ defaults match expectations', () => {
    const branch = (op, extra = {}) => ({
      type: 'object',
      required: ['op'],
      properties: { op: { const: op }, arg: { $ref: '#/$defs/e' }, ...extra },
    });
    const s = {
      $defs: {
        b1: branch('not', { tag: { type: 'string', default: 'x' } }),
        b2: branch('neg'),
        e: { oneOf: [{ $ref: '#/$defs/b1' }, { $ref: '#/$defs/b2' }] },
      },
      $ref: '#/$defs/e',
    };
    let okVal = { op: 'neg' };
    let badVal = { op: 'bad' };
    for (let i = 0; i < 100; i++) {
      okVal = { op: 'neg', arg: okVal };
      badVal = { op: 'neg', arg: badVal };
    }
    const model = buildSchemaModel(s);
    const t0 = performance.now();
    expect(check(model, okVal)).toEqual([]);
    expect(check(model, badVal).length).toBeGreaterThan(0);
    expect(performance.now() - t0).toBeLessThan(2000);

    const protoSchema = JSON.parse('{"type":"object","properties":{"__proto__":{"type":"string","default":"safe"}}}');
    const protoObj = JSON.parse('{}');
    expect(check(buildSchemaModel(protoSchema), protoObj)).toEqual([]);
    expect(Object.hasOwn(protoObj, '__proto__')).toBe(true);
    expect(protoObj['__proto__']).toBe('safe');
  });
});

describe('@fnet/schema lines formatting', () => {
  test('matches shared lines-fixture.json in both flags and pipeline modes', () => {
    const fixture = JSON.parse(fs.readFileSync(path.join(import.meta.dir, 'lines-fixture.json'), 'utf8'));
    for (const c of fixture.cases) {
      expect(formatFaultLines(c.faults, { mode: 'flags', value: c.value }), `${c.name} flags`).toEqual(c.flags);
      expect(formatFaultLines(c.faults, { mode: 'pipeline', value: c.value }), `${c.name} pipeline`).toEqual(c.pipeline);
    }

    // Cap at 20 unique lines + "… and 12 more" (deduplicated BEFORE capping)
    const many = Array.from({ length: 32 }, (_, i) => ({
      instancePath: `/f${i}`,
      schemaPath: `#/properties/f${i}/type`,
      keyword: 'type',
      params: { type: 'integer' },
      message: 'must be integer',
    }));
    many.push(many[0], many[1]);
    const capped = formatFaultLines(many, { mode: 'flags' });
    expect(capped.length).toBe(21);
    expect(capped[20]).toBe('… and 12 more');
    expect(formatFaultLine(many[0], { mode: 'flags' })).toBe('--f0: must be an integer');
  });

  test('every format hint example passes checkFormat', () => {
    const examples = [
      ['date', '2024-01-31'],
      ['time', '10:30:00Z'],
      ['date-time', '2024-01-31T10:30:00Z'],
      ['duration', 'PT1H30M'],
      ['uri', 'https://example.com'],
    ];
    for (const [fmt, sample] of examples) {
      expect(checkFormat(fmt, sample), `${fmt}: ${sample}`).toBe(true);
    }
  });

  test('not faults attach forbidden for simple enum/const without changing params or message', () => {
    const cases = [
      {
        label: 'not const',
        schema: { type: 'object', properties: { name: { not: { const: 'admin' } } } },
        value: { name: 'admin' },
        forbidden: ['admin'],
        flags: ['--name: must not be "admin"'],
        pipeline: ['name: must not be "admin"'],
      },
      {
        label: 'not single-item enum',
        schema: { type: 'object', properties: { name: { not: { enum: ['admin'] } } } },
        value: { name: 'admin' },
        forbidden: ['admin'],
        flags: ['--name: must not be "admin"'],
        pipeline: ['name: must not be "admin"'],
      },
      {
        label: 'not multi-item enum',
        schema: { type: 'object', properties: { name: { not: { enum: ['admin', 'root'] } } } },
        value: { name: 'root' },
        forbidden: ['admin', 'root'],
        flags: ['--name: must not be one of: "admin", "root"'],
        pipeline: ['name: must not be one of: "admin", "root"'],
      },
      {
        label: 'not enum with annotation ignored',
        schema: { type: 'object', properties: { name: { not: { enum: ['admin', 'root'], description: 'reserved' } } } },
        value: { name: 'admin' },
        forbidden: ['admin', 'root'],
        flags: ['--name: must not be one of: "admin", "root"'],
        pipeline: ['name: must not be one of: "admin", "root"'],
      },
      {
        label: 'not const with control characters escaped',
        schema: { type: 'object', properties: { name: { not: { const: 'a\n\u001b[1mb' } } } },
        value: { name: 'a\n\u001b[1mb' },
        forbidden: ['a\n\u001b[1mb'],
        flags: ['--name: must not be "a\\n\\u001b[1mb"'],
        pipeline: ['name: must not be "a\\n\\u001b[1mb"'],
      },
      {
        label: 'not enum capped at 8',
        schema: { type: 'object', properties: { name: { not: { enum: ['v0', 'v1', 'v2', 'v3', 'v4', 'v5', 'v6', 'v7', 'v8', 'v9'] } } } },
        value: { name: 'v0' },
        forbidden: ['v0', 'v1', 'v2', 'v3', 'v4', 'v5', 'v6', 'v7', 'v8', 'v9'],
        flags: ['--name: must not be one of: "v0", "v1", "v2", "v3", "v4", "v5", "v6", "v7", … (+2 more)'],
        pipeline: ['name: must not be one of: "v0", "v1", "v2", "v3", "v4", "v5", "v6", "v7", … (+2 more)'],
      },
    ];

    for (const c of cases) {
      const resFlags = validateSchema({ schema: c.schema, value: c.value, mode: 'flags' });
      expect(resFlags.valid, c.label).toBe(false);
      expect(resFlags.faults.length, c.label).toBe(1);
      expect(resFlags.faults[0].params, `${c.label} params`).toEqual({});
      expect(resFlags.faults[0].message, `${c.label} message`).toBe('must NOT be valid');
      expect(resFlags.faults[0].forbidden, `${c.label} forbidden`).toEqual(c.forbidden);
      expect(resFlags.lines, `${c.label} flags`).toEqual(c.flags);
      expect(validateSchema({ schema: c.schema, value: c.value, mode: 'pipeline' }).lines, `${c.label} pipeline`).toEqual(c.pipeline);
      expect(Object.hasOwn(stripForbiddenForAjv(resFlags.faults)[0], 'forbidden'), `${c.label} stripped`).toBe(false);
    }

    const fallbackCases = [
      { label: 'not enum plus minLength', schema: { type: 'object', properties: { name: { not: { enum: ['admin', 'root'], minLength: 5 } } } }, value: { name: 'admin' } },
      { label: 'not type', schema: { type: 'object', properties: { name: { not: { type: 'string' } } } }, value: { name: 'admin' } },
      { label: 'not empty schema', schema: { type: 'object', properties: { name: { not: {} } } }, value: { name: 'admin' } },
    ];
    for (const c of fallbackCases) {
      const res = validateSchema({ schema: c.schema, value: c.value, mode: 'flags' });
      expect(res.valid, c.label).toBe(false);
      expect(Object.hasOwn(res.faults[0], 'forbidden'), `${c.label} no forbidden`).toBe(false);
      expect(res.lines, `${c.label} fallback line`).toEqual(['--name: must not match the forbidden form']);
    }
  });
});
