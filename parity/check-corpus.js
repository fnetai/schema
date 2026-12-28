/**
 * Differential parity tests for @fnet/schema runtime check() against a Flownet CLI checkout.
 *
 * Set FLOWNET_CLI_DIR to the path of a Flownet CLI checkout (fails clearly when unset).
 * Optionally set FNET_DIR to also scan sibling @fnet/* repos' input/output/data schemas.
 */
import { describe, test, expect } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import { Glob, YAML } from 'bun';
import { inspectSchema, hasUnguardedSameValueCycle } from '../src/read.js';
import { FORMAT_INFO } from '../src/formats.js';
import { buildSchemaModel, check } from '../src/index.js';
import { stripForbiddenForAjv } from '../test/ajv-parity-helper.js';

const CLI_ROOT = process.env.FLOWNET_CLI_DIR;
if (!CLI_ROOT) {
  throw new Error('FLOWNET_CLI_DIR is required to run check-corpus.js (for standalone tests run: bun test test)');
}
const FNET_ROOT = process.env.FNET_DIR || null;
const BUN_TPL_DIR = path.join(CLI_ROOT, 'template', 'fnode', 'bun');

const { decide } = await import(path.join(CLI_ROOT, 'src/builder/schema/decide.js'));
const { buildBunSchemaView } = await import(path.join(CLI_ROOT, 'src/builder/runtimes/bun/schema-view.js'));
const { createPartialEnv, compilePartialFile, renderTemplate } = await import(
  path.join(CLI_ROOT, 'src/builder/common/render-template.js')
);

const sharedEnv = createPartialEnv([BUN_TPL_DIR]);
const sharedValidateTpl = compilePartialFile(path.join(BUN_TPL_DIR, 'src/default/validate_input.js.njk'), sharedEnv);

async function compileGeneratedBun(schema, useDefaults = true) {
  const decision = decide({ schema, runtime: 'bun' });
  const model = buildSchemaModel(schema, { useDefaults });
  const schemaView = buildBunSchemaView({ schema, decision, model });
  const code = await renderTemplate(sharedValidateTpl, { schemaView }, 'src/default/validate_input.js.njk');
  const js = code
    .replace(/^export const schema = /m, 'const schema = ')
    .replace(/^export default function validate/m, 'return function validate');
  return new Function(js)();
}

function assertExactParity(genFn, schema, val, label, useDefaults = true) {
  const model = buildSchemaModel(schema, { useDefaults });
  const d1 = structuredClone(val);
  const d2 = structuredClone(val);
  const genOk = genFn(d1);
  const genErrs = genFn.errors ?? [];
  const chkErrs = check(model, d2);
  const chkOk = chkErrs.length === 0;
  expect(chkOk, `verdict ${label} val=${JSON.stringify(val)}`).toBe(genOk);
  expect(JSON.stringify(stripForbiddenForAjv(chkErrs)), `faults ${label} val=${JSON.stringify(val)}`).toBe(JSON.stringify(genErrs));
  expect(JSON.stringify(d2), `defaults ${label} val=${JSON.stringify(val)}`).toBe(JSON.stringify(d1));
}

function makeFitFn(seedInit) {
  let seed = seedInit;
  const R = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  const pick = (a) => a[Math.floor(R() * a.length)];
  const junk = () => pick(['x', '', 1, 0, -3, 1.5, true, false, null, [], ['a', 'a'], [1], {}, { a: 1 }]);
  const fit = (s, d = 0) => {
    if (!s || typeof s !== 'object' || d > 5 || R() < 0.15) return junk();
    if (s.default !== undefined && R() < 0.3) return structuredClone(s.default);
    if ('const' in s) return s.const;
    if (s.enum) return pick(s.enum);
    const t = pick([].concat(s.type ?? (s.properties ? 'object' : ['string', 'number'])));
    if (t === 'string') return pick(['abc', 'https://a.b/c', 'a@b.co', '2024-01-01']);
    if (t === 'integer' || t === 'number') return pick([0, 1, 5, 8080, 3.5]);
    if (t === 'boolean') return R() < 0.5;
    if (t === 'null') return null;
    if (t === 'array') return Array.from({ length: Math.floor(R() * 3) }, () => fit(s.items, d + 1));
    const o = {};
    for (const [k, v] of Object.entries(s.properties || {})) {
      if (R() < (s.required?.includes(k) ? 0.9 : 0.5)) o[k] = fit(v, d + 1);
    }
    if (R() < 0.15) o.zz = junk();
    return o;
  };
  return fit;
}

describe('@fnet/schema differential parity against FLOWNET_CLI_DIR', () => {
  test('all 26 formats and compound edge cases match generated Bun validator', async () => {
    const formatSamples = {
      string: ['a@b.co', 'bad', '2024-02-29', '2023-02-29', '12:30:00Z', '12:30:00', '2024-02-29T12:30:00Z', 'P1Y2M', 'https://example.com/a', '/rel/path', '{+path}', 'http://127.0.0.1', 'example.com', '1.2.3.4', '::1', '^[a-z]+$', '550e8400-e29b-41d4-a716-446655440000', '/a~1b', '#/a/b', '0/a', 'YWJj', 'not-base64!', 'secret'],
      number: [0, 2147483647, 2147483648, 1.5, -1],
    };
    for (const [fmt, info] of Object.entries(FORMAT_INFO)) {
      const s = { type: info.type, format: fmt };
      const gen = await compileGeneratedBun(s);
      for (const sample of formatSamples[info.type]) {
        assertExactParity(gen, s, sample, `format:${fmt}`);
      }
    }
  });

  test('all fnet-reference/ schemas match generated Bun validator exactly', async () => {
    const refRoot = path.join(CLI_ROOT, 'fnet-reference');
    const fit = makeFitFn(7);
    let schemas = 0;
    let checks = 0;
    for await (const f of new Glob('**/{fnode,fnet,node,flow}.{yml,yaml}').scan({ cwd: refRoot, absolute: true })) {
      if (/node_modules|\.workspace|\.git\//.test(f)) continue;
      let doc = YAML.parse(fs.readFileSync(f, 'utf8'));
      if (Array.isArray(doc)) doc = doc[0];
      let input = doc?.input;
      if (typeof input === 'string' && input.startsWith('g::file://')) {
        input = YAML.parse(fs.readFileSync(path.resolve(path.dirname(f), input.slice(10)), 'utf8'));
      }
      if (!input || typeof input !== 'object') continue;
      if (!inspectSchema(input).ok) continue;
      schemas++;
      const gen = await compileGeneratedBun(input);
      const model = buildSchemaModel(input);
      for (let j = 0; j < 100; j++) {
        const v = fit(input);
        const d1 = structuredClone(v);
        const d2 = structuredClone(v);
        expect(check(model, d2).length === 0, `verdict ${f}`).toBe(gen(d1));
        expect(JSON.stringify(check(model, structuredClone(v))), `faults ${f}`).toBe(JSON.stringify(gen.errors ?? []));
        expect(JSON.stringify(d2), `defaults ${f}`).toBe(JSON.stringify(d1));
        checks++;
      }
    }
    expect(schemas).toBeGreaterThan(0);
    console.log(`[corpus] fnet-reference: ${schemas} schemas, ${checks} checks, 0 diffs`);
  });

  test.skipIf(!FNET_ROOT)('all FNET_DIR input/output and object-from-schema/data schemas match generated Bun validator', async () => {
    const fit = makeFitFn(42);
    let schemas = 0;
    let skipped = 0;
    let checks = 0;
    const patterns = ['*/fnet/input.yaml', '*/fnet/output.yaml', 'object-from-schema/data/*.json', 'object-from-schema/data/*.yaml'];
    const files = [];
    for (const pat of patterns) {
      for await (const f of new Glob(pat).scan({ cwd: FNET_ROOT, absolute: true })) {
        files.push(f);
      }
    }
    for (const f of files.sort()) {
      let s;
      try {
        const raw = fs.readFileSync(f, 'utf8');
        s = f.endsWith('.json') ? JSON.parse(raw) : YAML.parse(raw);
      } catch {
        skipped++;
        continue;
      }
      if (!s || typeof s !== 'object' || Array.isArray(s)) { skipped++; continue; }
      if (!inspectSchema(s).ok || hasUnguardedSameValueCycle(s)) { skipped++; continue; }
      schemas++;
      const gen = await compileGeneratedBun(s);
      const model = buildSchemaModel(s);
      for (let j = 0; j < 40; j++) {
        const v = fit(s);
        const d1 = structuredClone(v);
        const d2 = structuredClone(v);
        const genOk = gen(d1);
        const genErrs = gen.errors ?? [];
        const chkErrs = check(model, d2);
        expect(chkErrs.length === 0, `verdict ${f}`).toBe(genOk);
        expect(JSON.stringify(stripForbiddenForAjv(chkErrs)), `faults ${f}`).toBe(JSON.stringify(genErrs));
        expect(JSON.stringify(d2), `defaults ${f}`).toBe(JSON.stringify(d1));
        checks++;
      }
    }
    expect(schemas).toBeGreaterThan(0);
    console.log(`[corpus] FNET_DIR: ${schemas} schemas (${skipped} skipped), ${checks} checks, 0 diffs`);
  });

  test('5 seeds x 150 random nested schemas match generated Bun validator (verdict, faults, defaults)', async () => {
    const KEYS = ['a', 'b', 'c', 'x/y', 'z~ %'];
    const TYPES = ['string', 'number', 'integer', 'boolean', 'null', 'array', 'object'];
    let schemas = 0;
    let checks = 0;

    for (let seedInit = 1; seedInit <= 5; seedInit++) {
      let seed = seedInit * 10007;
      const R = () => {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        return seed / 2 ** 32;
      };
      const pick = (a) => a[Math.floor(R() * a.length)];
      const ch = (p) => R() < p;
      const val = (d) => {
        const r = R();
        if (r < 0.25) return pick(['', 'a', 'ab', 'abc', '👍', '2024-02-29', '2023-02-29', 'q@w.co', '1']);
        if (r < 0.5) return pick([0, 1, 2, 3, -1, 1.5, 0.3, 5]);
        if (r < 0.6) return ch(0.5);
        if (r < 0.66) return null;
        if (d <= 0) return 1;
        if (r < 0.8) return Array.from({ length: Math.floor(R() * 4) }, () => val(d - 1));
        const o = {};
        for (const k of KEYS) if (ch(0.4)) o[k] = val(d - 1);
        return o;
      };
      let hasDefs = false;
      const pickRef = () => (ch(0.65) ? { $ref: pick(['#/$defs/p', '#/$defs/q', '#']) } : sch(1));
      const sch = (d) => {
        if (ch(0.04)) return ch(0.5);
        const s = {};
        if (d > 0 && hasDefs && ch(0.18)) {
          s.$ref = pick(['#/$defs/p', '#/$defs/q', '#']);
          if (ch(0.6)) return s;
        }
        if (ch(0.75)) s.type = ch(0.8) ? pick(TYPES) : [...new Set([pick(TYPES), pick(TYPES)])];
        if (ch(0.08)) s.enum = [...new Map(Array.from({ length: 3 }, () => val(1)).map((v) => [JSON.stringify(v), v])).values()];
        if (ch(0.05)) s.const = val(1);
        if (ch(0.12)) s.maximum = pick([1, 2, 3]);
        if (ch(0.12)) s.minimum = pick([0, 1, 2]);
        if (ch(0.08)) s.multipleOf = pick([2, 0.5, 0.1]);
        if (ch(0.12)) s.maxLength = pick([1, 2]);
        if (ch(0.12)) s.minLength = pick([1, 2]);
        if (ch(0.08)) s.pattern = pick(['^a', 'b$', '\\d']);
        if (ch(0.1)) s.format = pick(['email', 'date', 'time', 'uri', 'ipv4', 'int32', 'uuid', 'byte', 'date-time']);
        if (ch(0.1)) s.maxItems = 2;
        if (ch(0.1)) s.minItems = 1;
        if (ch(0.1)) s.uniqueItems = ch(0.9);
        if (ch(0.1)) s.maxProperties = 2;
        if (ch(0.1)) s.minProperties = 1;
        if (ch(0.25)) s.required = KEYS.filter(() => ch(0.4));
        if (ch(0.06)) s.dependentRequired = { a: ['b', 'c'].filter(() => ch(0.7)), b: ['x/y'] };
        if (d > 0) {
          if (ch(0.45)) {
            s.properties = {};
            for (const q of KEYS) if (ch(0.5)) {
              let x = sch(d - 1);
              if (typeof x === 'object' && ch(0.35)) x = { ...x, default: val(1) };
              s.properties[q] = x;
            }
          }
          if (ch(0.15)) s.additionalProperties = ch(0.5) ? false : sch(d - 1);
          if (ch(0.08)) s.patternProperties = { '^[ab]': sch(d - 1), '[bc]$': sch(d - 1) };
          if (ch(0.2)) s.items = ch(0.1) ? false : sch(d - 1);
          if (ch(0.07)) s.prefixItems = Array.from({ length: 1 + Math.floor(R() * 2) }, () => sch(d - 1));
          if (ch(0.12)) s.anyOf = hasDefs && ch(0.5) ? [pickRef(), pickRef(), ...(ch(0.5) ? [pickRef()] : [])] : Array.from({ length: 1 + Math.floor(R() * 3) }, () => sch(d - 1));
          if (ch(0.12)) s.oneOf = hasDefs && ch(0.5) ? [pickRef(), pickRef(), ...(ch(0.5) ? [pickRef()] : [])] : Array.from({ length: 1 + Math.floor(R() * 3) }, () => sch(d - 1));
          if (ch(0.08)) s.allOf = Array.from({ length: 1 + Math.floor(R() * 3) }, () => sch(d - 1));
          if (ch(0.1)) s.not = hasDefs && ch(0.5) ? pickRef() : sch(d - 1);
          if (ch(0.12)) {
            s.if = hasDefs && ch(0.5) ? pickRef() : sch(d - 1);
            if (ch(0.7)) s.then = sch(d - 1);
            if (ch(0.5)) s.else = sch(d - 1);
          }
        }
        return s;
      };

      for (let i = 0; i < 150; i++) {
        hasDefs = ch(0.45);
        const s0 = sch(2);
        const s = hasDefs && typeof s0 === 'object'
          ? {
              ...s0,
              $defs: {
                leaf: { type: 'integer' },
                p: { type: 'object', properties: { x: { $ref: '#/$defs/leaf' }, port: { default: 80 } } },
                q: { type: 'object', properties: { x: { $ref: '#/$defs/leaf' }, p: { $ref: '#/$defs/p' }, b: { default: 'q' } } },
              },
            }
          : s0;
        if (!inspectSchema(s).ok || hasUnguardedSameValueCycle(s)) continue;
        schemas++;
        const gen = await compileGeneratedBun(s);
        const model = buildSchemaModel(s);
        for (let j = 0; j < 6; j++) {
          const v = val(2);
          const d1 = structuredClone(v);
          const d2 = structuredClone(v);
          const genOk = gen(d1);
          const genErrs = gen.errors ?? [];
          const chkErrs = check(model, d2);
          expect(chkErrs.length === 0, `seed=${seedInit} verdict schema=${JSON.stringify(s)} val=${JSON.stringify(v)}`).toBe(genOk);
          expect(JSON.stringify(stripForbiddenForAjv(chkErrs)), `seed=${seedInit} faults schema=${JSON.stringify(s)} val=${JSON.stringify(v)}`).toBe(JSON.stringify(genErrs));
          expect(JSON.stringify(d2), `seed=${seedInit} defaults schema=${JSON.stringify(s)} val=${JSON.stringify(v)}`).toBe(JSON.stringify(d1));
          checks++;
        }
      }
    }
    expect(schemas).toBeGreaterThan(500);
    console.log(`[corpus] seeded random: ${schemas} schemas, ${checks} checks, 0 diffs`);
  }, 30_000);
});
