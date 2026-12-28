import { inspectSchema } from './read.js';
import { resolveLocalRef } from './refs.js';
import { buildSchemaModel } from './model.js';
import { check } from './check.js';
import { checkFormat } from './format-check.js';
import { extractFlags } from './flags.js';
import { InputError, readCliArgs } from './args-reader.js';
import { formatFaultLines } from './lines.js';

function formatInspectionError(faults) {
  const lines = [];
  const seen = new Set();
  for (const f of faults) {
    const ptr = `#${f.path || ''}`;
    const line = f.invalid
      ? `schema: ${f.message} (${ptr})`
      : `schema: keyword "${f.keyword}" is not supported (${ptr})`;
    if (!seen.has(line)) {
      seen.add(line);
      lines.push(line);
    }
  }
  return lines.join('\n');
}

/**
 * Validate `value` against a JSON Schema Draft 2020-12 `schema`.
 *
 * The caller's `value` is never mutated; defaults are filled in the returned `value`.
 * Throws an `Error` with `schema: ...` lines when `schema` is invalid or uses uncovered keywords.
 *
 * @param {{ schema: object|boolean, value?: unknown, mode?: 'pipeline'|'flags' }} [options]
 * @returns {{ valid: boolean, value: unknown, faults: Array<object>, lines: string[] }}
 */
export default function validateSchema({ schema, value, mode = 'pipeline' } = {}) {
  const inspection = inspectSchema(schema);
  if (!inspection.ok) {
    throw new Error(formatInspectionError(inspection.faults));
  }
  const cloned = value === undefined ? undefined : structuredClone(value);
  const faults = check(buildSchemaModel(schema), cloned);
  const lines = formatFaultLines(faults, { mode, value: cloned });
  return { valid: faults.length === 0, value: cloned, faults, lines };
}

export {
  inspectSchema,
  buildSchemaModel,
  check,
  checkFormat,
  resolveLocalRef,
  extractFlags,
  readCliArgs,
  InputError,
  formatFaultLines,
};
