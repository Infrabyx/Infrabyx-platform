// Package-internal (not in the package's exports): marks the one callback `StaffElevation.open` hands
// the kernel before the grant is opened, the ledger entry in the tenant about to be touched (PR-EQ-028).
// Under it the kernel runs nothing but the ledger append.
const records = new WeakSet<object>();

export function elevationRecord<F extends object>(fn: F): F {
  records.add(fn);
  return fn;
}

export const isElevationRecord = (fn: object): boolean => records.has(fn);
