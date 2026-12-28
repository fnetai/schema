# @fnet/schema

Ask one question of any data, "does it fit this JSON Schema?", and get an answer people can read. A flow can ask it without a line of code; a program can ask it without `eval`, so it also works in an ahead-of-time compiled binary. No dependencies.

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
```

The caller's `value` is left untouched; defaults are filled in the returned copy. Invalid or unsupported schemas throw an `Error` with `schema: ...` lines naming the keyword and location.

## Named exports

- `inspectSchema` — collects meta-schema faults and uncovered keywords in one pass.
- `buildSchemaModel` — builds the flat, language-neutral validation model.
- `check` — checks a value against a model without dynamic code evaluation. When a `not` schema holds only `enum` or `const` (ignoring annotations), the fault includes `forbidden` (an array of the refused values) beside `params`, while `params` (`{}`) and `message` (`"must NOT be valid"`) stay unchanged.
- `checkFormat` — checks known format names.
- `resolveLocalRef` — resolves local `#/` and `$anchor` references.
- `extractFlags` — builds the CLI flag graph from a schema.
- `readCliArgs` — reads argv against a flag graph.
- `InputError` — error class thrown by `readCliArgs`.
- `formatFaultLines` — turns faults into terminal-safe single lines without echoing values. For a `not` fault with `forbidden`, one value prints `must not be <value>` and more print `must not be one of: <v1>, <v2>` (formatted like `enum`, capped at 8).

## Known limits

- Values nested deeper than about 3,600 levels throw a `RangeError` (stack limit) in `check()` (for comparison, Ajv reaches about 25,000 levels).

## License and notices

MIT License — see [LICENSE](LICENSE).

Portions of the undeclared-flag helpers (`camelCaseYargs` and `parseUndeclaredShort` in `src/args-yargs.js`) are ported from `yargs-parser` 22.0.1 under the ISC license:

> Copyright (c) 2016, Contributors
>
> Permission to use, copy, modify, and/or distribute this software for any purpose with or without fee is hereby granted, provided that the above copyright notice and this permission notice appear in all copies.
>
> THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.

## Build and test

```bash
fnode build
bun test test
```

Differential parity against a Flownet CLI checkout:

```bash
FLOWNET_CLI_DIR=/path/to/flownet/cli bun test ./parity/check-corpus.js
```
