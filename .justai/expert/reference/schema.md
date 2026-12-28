---
tags:
  - schema
  - flownet
  - validation
  - flags
  - lines
  - reference

summary: |
  How `@fnet/schema` checks values against JSON Schema 2020-12 in a flow (`call: npm:@fnet/schema`)
  or via its named exports (`inspectSchema`, `buildSchemaModel`, `check`, `extractFlags`,
  `readCliArgs`, `formatFaultLines`).

queries:
  - "How do I call @fnet/schema in a Flownet flow?"
  - "What does @fnet/schema return?"
  - "What named exports does @fnet/schema provide?"
  - "What are the known limits of @fnet/schema?"
  - "Which JSON Schema keywords does Flownet not support?"
---

# `@fnet/schema` reference (0.1.0)

## In a flow

```yaml
# src/index.yml
main:
  params: [user]
  steps:
    - check:
        call: npm:@fnet/schema
        args:
          schema:
            type: object
            required: [name]
            properties:
              name: { type: string }
              age: { type: integer, minimum: 0, default: 18 }
          value: v::user
        result: checked
    - done:
        return: v::checked
```

`fnet cli --user.name Ada` returns

```js
{ valid: true, value: { name: "Ada", age: 18 }, faults: [], lines: [] }
```

and `fnet cli --user.age x` returns `valid: false` with one line per fault in `lines`:

```js
[ "name: is required", "age: must be an integer" ]
```

`valid` is the answer, `value` is a copy of the input with the defaults of the schema filled in,
`faults` are the structured errors (`instancePath`, `keyword`, `params`, `message`, plus
`forbidden` as a list beside `params` on a `not` fault whose subschema holds only `enum` or `const`),
and `lines` are the same faults for people. A `not` fault with `forbidden` reads
`must not be <value>` (one value) or `must not be one of: <v1>, <v2>` (more, formatted like
`enum`), while `params` (`{}`) and `message` (`"must NOT be valid"`) stay unchanged. Any other `not`
prints `must not match the forbidden form`. A line never repeats the value that was given: it may
be a secret.

## In JavaScript

```js
import validateSchema from '@fnet/schema';

const result = validateSchema({
  schema: {
    type: 'object',
    required: ['name'],
    properties: {
      name: { type: 'string' },
      count: { type: 'integer', default: 1 },
    },
  },
  value: { name: 'Ada' },
  // mode: 'pipeline' (default) | 'flags'
});
// -> { valid: true, value: { name: 'Ada', count: 1 }, faults: [], lines: [] }
```

- The caller's `value` is cloned and never mutated; schema defaults are filled in the returned `value`.
- When invalid or uncovered keywords are found in `schema`, the default call throws an `Error` with `schema: ...` lines naming the keyword and JSON Pointer path.
- `lines` uses `mode: 'pipeline'` by default (no `--` prefix), or `mode: 'flags'` when requested.

## Named exports

- `inspectSchema` — collects meta-schema faults and uncovered keywords in one pass.
- `buildSchemaModel` — builds the flat, language-neutral validation model.
- `check` — checks a value against a model without dynamic code evaluation.
- `checkFormat` — checks known format names.
- `resolveLocalRef` — resolves local `#/` and `$anchor` references.
- `extractFlags` — builds the CLI flag graph from a schema.
- `readCliArgs` — reads argv against a flag graph.
- `InputError` — error class thrown by `readCliArgs`.
- `formatFaultLines` — turns faults into terminal-safe single lines without echoing values.

## Known limits

- A schema that uses one of these keywords is refused with `schema: keyword "…" is not supported (…)`
  instead of being checked halfway: `unevaluatedProperties`, `unevaluatedItems`, `$dynamicRef`,
  `$dynamicAnchor`, `$recursiveRef`, `$recursiveAnchor`, `discriminator`, `$async`, `formatMinimum`,
  `formatMaximum`, `formatExclusiveMinimum`, `formatExclusiveMaximum`, `id`. References are local
  (`#/…`, `$anchor`); a `$ref` to another document is refused too.
- Values nested deeper than about 3,600 levels throw a `RangeError` (stack limit) in `check()` (for comparison, Ajv reaches about 25,000 levels).
