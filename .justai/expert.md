---
tags:
  - schema
  - flownet
  - index
  - validation
  - flags

summary: |
  The index for `@fnet/schema` (repo `fnetai/schema`): one JSON Schema 2020-12 reader,
  model builder, runtime validator, CLI flag reader, and single-line fault formatter with
  zero runtime dependencies and no dynamic code evaluation.

queries:
  - "What is @fnet/schema?"
  - "Where is the documentation of @fnet/schema?"
  - "How do I validate data against a JSON Schema in a Flownet flow?"
  - "@fnet/schema"
---

# `@fnet/schema`

`@fnet/schema` is a Flownet node that reads, models, checks, parses CLI flags from, and
formats human-readable error lines for JSON Schema Draft 2020-12 schemas. It has zero runtime
dependencies, uses no dynamic code evaluation, and builds both ESM and CJS outputs on Bun
(`features.cjs: true`).

| Document | Holds |
| --- | --- |
| `expert/reference/schema.md` | default flow call (`call: npm:@fnet/schema`), named exports (`inspectSchema`, `buildSchemaModel`, `check`, `readCliArgs`, `extractFlags`, `formatFaultLines`), error behavior, and known nesting limit |
