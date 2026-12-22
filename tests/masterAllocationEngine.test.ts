import assert from 'node:assert/strict';
import { calculateMasterAllocation } from '../server/masterAllocationEngine.ts';

const base = {
  emiAmount: '1000.00',
  principalOutstanding: '5000.00',
  approximateForeclosureAmount: '4000.00',
  dac: '400.00',
  ecs: '300.00',
  special: '300.00',
  newTotal: '250.00',
};

const oneEmi = calculateMasterAllocation(base);
assert.equal(oneEmi.total, '1000.00');
assert.equal(oneEmi.shortIn1, '0.00');
assert.equal(oneEmi.shortIn2, null);
assert.equal(oneEmi.teamPaidCount, 1);
assert.equal(oneEmi.mainPaidCount, 1);
assert.equal(oneEmi.paidUnpaid, 'Paid');
assert.equal(oneEmi.remaining, '750.00');
assert.equal(oneEmi.posCleared, '4000.00');
assert.equal(oneEmi.foreclosureCleared, '3000.00');
assert.equal(oneEmi.totalByEmi, '1.00');
assert.equal(oneEmi.totalTarget, '3005.00');
assert.equal(oneEmi.milestone, '3275.00');

const betweenOneAndTwo = calculateMasterAllocation({
  ...base,
  dac: '200.00',
  ecs: '500.00',
  special: '500.00',
});
assert.equal(betweenOneAndTwo.total, '1200.00');
assert.equal(betweenOneAndTwo.shortIn2, '800.00');
assert.equal(betweenOneAndTwo.ecsCount, 1);
assert.equal(betweenOneAndTwo.ecsPos, '5000.00');
assert.equal(betweenOneAndTwo.totalByEmi, '1.20');
assert.equal(betweenOneAndTwo.rollbackConditionTwoEmi, '800.00');
assert.equal(betweenOneAndTwo.rollbackPos, null);

const exactlyTwoEmi = calculateMasterAllocation({
  ...base,
  dac: '2000.00',
  ecs: '0.00',
  special: '0.00',
});
assert.equal(exactlyTwoEmi.shortIn2, '0.00');
assert.equal(exactlyTwoEmi.teamRollbackPos, '5000.00');
assert.equal(exactlyTwoEmi.rollbackPos, '5000.00');

const foreclosureCleared = calculateMasterAllocation({
  ...base,
  dac: '100.00',
  ecs: '0.00',
  special: '0.00',
  approximateForeclosureAmount: '100.00',
});
assert.equal(foreclosureCleared.total, '100.00');
assert.equal(foreclosureCleared.mainPaidCount, 1);
assert.equal(foreclosureCleared.paidUnpaid, 'Paid');

const unpaid = calculateMasterAllocation({
  ...base,
  dac: '100.00',
  ecs: '0.00',
  special: '0.00',
});
assert.equal(unpaid.mainPaidCount, null);
assert.equal(unpaid.unpaid, 1);
assert.equal(unpaid.paidUnpaid, 'Unpaid');
assert.equal(unpaid.mainUnpaidPos, '5000.00');

const zeroEmi = calculateMasterAllocation({
  ...base,
  emiAmount: '0.00',
});
assert.equal(zeroEmi.totalByEmi, null);
assert.equal(zeroEmi.ecsCount, null);

console.log('Master Allocation calculation tests: 6 scenarios passed.');
