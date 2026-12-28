/**
 * Strip `forbidden` (added beside `params` on simple `not` faults for human-readable lines)
 * before comparing faults strictly against Ajv / generated validators.
 *
 * @param {Array<object>} faults
 * @returns {Array<object>}
 */
export function stripForbiddenForAjv(faults) {
  return faults.map((f) => {
    if (!Object.hasOwn(f, 'forbidden')) return f;
    const { forbidden, ...rest } = f;
    return rest;
  });
}
