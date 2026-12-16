import test from 'node:test';
import assert from 'node:assert/strict';
import { aggregateRecordSet, buildAggregates } from '../src/reports/aggregation.js';

const base = { monthlyWorkingDays: 26 };

test('aggregate totals use sums and maximum calendar working days', () => {
  const result = aggregateRecordSet([
    { ...base, target: 100, sales: 50, orders: 5, currentWorkingDays: 5 },
    { ...base, target: 300, sales: 150, orders: 15, currentWorkingDays: 6 }
  ]);
  assert.equal(result.target, 400);
  assert.equal(result.sales, 200);
  assert.equal(result.orders, 20);
  assert.equal(result.passedWorkingDays, 6);
  assert.equal(result.achievementPercent, 50);
});

test('strict target coverage suppresses partial-denominator percentages', () => {
  const records = [
    { ...base, target: 100, sales: 50, orders: 5, currentWorkingDays: 5 },
    { ...base, target: null, sales: 25, orders: 2, currentWorkingDays: 5 }
  ];
  const strict = aggregateRecordSet(records, { strictTargetCoverage: true });
  assert.equal(strict.knownTarget, 100);
  assert.equal(strict.target, null);
  assert.equal(strict.achievementPercent, null);
  const permissive = aggregateRecordSet(records, { strictTargetCoverage: false });
  assert.equal(permissive.target, 100);
  assert.equal(permissive.achievementPercent, 75);
});

const entity = (key, name) => ({ id: null, key, name });
const record = ({ asm = null, tsm = null, trs = null, sales }) => ({
  ...base, asm, tsm, trs, target: 100, sales, orders: 1, currentWorkingDays: 5
});

test('records with a missing ASM still aggregate at TRS and TSM level', () => {
  const aggregates = buildAggregates([
    record({ asm: entity('asm-south', 'ASM South'), tsm: entity('tsm-south', 'TSM South'), trs: entity('trs-alpha', 'TRS Alpha'), sales: 50 }),
    record({ tsm: entity('tsm-orphan', 'TSM Orphan'), trs: entity('trs-beta', 'TRS Beta'), sales: 70 })
  ]);
  assert.equal(aggregates.trs.length, 2);
  assert.equal(aggregates.tsm.length, 2);
  // No ASM report is invented for the orphan, and its sales are not
  // attributed to the real ASM either.
  assert.equal(aggregates.asm.length, 1);
  assert.equal(aggregates.asm[0].metrics.sales, 50);
  const orphanTsm = aggregates.tsm.find((group) => group.entity.key === 'tsm-orphan');
  assert.equal(orphanTsm.asm, null);
  assert.equal(orphanTsm.metrics.sales, 70);
  const orphanTrs = aggregates.trs.find((group) => group.entity.key === 'trs-beta');
  assert.equal(orphanTrs.metrics.sales, 70);
});

test('a missing parent does not merge with the same entity under a real parent', () => {
  const aggregates = buildAggregates([
    record({ asm: entity('asm-south', 'ASM South'), tsm: entity('tsm-shared', 'TSM Shared'), trs: entity('trs-alpha', 'TRS Alpha'), sales: 50 }),
    record({ tsm: entity('tsm-shared', 'TSM Shared'), trs: entity('trs-alpha', 'TRS Alpha'), sales: 70 })
  ]);
  assert.equal(aggregates.tsm.length, 2);
  assert.deepEqual(aggregates.tsm.map((group) => group.metrics.sales).sort((a, b) => a - b), [50, 70]);
  assert.equal(aggregates.trs.length, 2);
});

test('only the level whose own entity is missing is skipped', () => {
  const aggregates = buildAggregates([
    // No TSM: still a TRS group, but no TSM or ASM group.
    record({ trs: entity('trs-alpha', 'TRS Alpha'), sales: 50 }),
    // No TRS: still counted in its TSM and ASM groups.
    record({ asm: entity('asm-south', 'ASM South'), tsm: entity('tsm-south', 'TSM South'), sales: 70 })
  ]);
  assert.equal(aggregates.trs.length, 1);
  assert.equal(aggregates.trs[0].metrics.sales, 50);
  assert.equal(aggregates.tsm.length, 1);
  assert.equal(aggregates.tsm[0].metrics.sales, 70);
  assert.equal(aggregates.asm.length, 1);
  assert.equal(aggregates.asm[0].metrics.sales, 70);
});

test('an entity actually named "Missing" is not treated as absent', () => {
  const aggregates = buildAggregates([
    record({ asm: entity('missing', 'Missing'), tsm: entity('tsm-south', 'TSM South'), trs: entity('trs-alpha', 'TRS Alpha'), sales: 50 }),
    record({ tsm: entity('tsm-south', 'TSM South'), trs: entity('trs-alpha', 'TRS Alpha'), sales: 70 })
  ]);
  assert.equal(aggregates.asm.length, 1);
  assert.equal(aggregates.asm[0].metrics.sales, 50);
  // The real "Missing" ASM group and the no-ASM group stay separate.
  assert.equal(aggregates.tsm.length, 2);
  assert.equal(aggregates.trs.length, 2);
});
