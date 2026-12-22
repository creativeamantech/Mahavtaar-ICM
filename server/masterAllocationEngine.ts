/**
 * December 2026 Master Allocation calculation parity engine.
 *
 * Blank spreadsheet results are represented as null. Currency is integer paise
 * internally; no IEEE-754 arithmetic is used for financial values.
 */

export interface MasterAllocationInputs {
  emiAmount: string;
  principalOutstanding: string;
  approximateForeclosureAmount: string;
  dac: string;
  ecs: string;
  special: string;
  newTotal?: string;
}

export interface MasterAllocationMetrics {
  shortIn1: string | null;
  shortIn2: string | null;
  emi1: string;
  emi2: string;
  emi3: string;
  emi4: string;
  ecsCount: 1 | null;
  ecsPos: string | null;
  total: string;
  newTotal: string;
  remaining: string | null;
  totalByEmi: string | null;
  teamUnpaid: 1 | null;
  teamPaidCount: 1 | null;
  teamPaidPos: string | null;
  teamRollbackPos: string | null;
  unpaid: 0 | 1;
  mainUnpaidPos: string | null;
  paidUnpaid: 'Paid' | 'Unpaid';
  mainPaidCount: 1 | null;
  mainPaidPos: string | null;
  rollbackConditionTwoEmi: string;
  rollbackPos: string | null;
  posCleared: string;
  foreclosureCleared: string;
  totalTarget: string;
  milestone: string;
}

function toPaise(value: string | number | null | undefined): bigint {
  const raw = String(value ?? '0').trim().replace(/,/g, '');
  if (!/^-?\d+(\.\d{1,2})?$/.test(raw)) {
    throw new Error(`Invalid currency value: ${raw}`);
  }
  const negative = raw.startsWith('-');
  const unsigned = negative ? raw.slice(1) : raw;
  const [whole, fraction = ''] = unsigned.split('.');
  const amount = BigInt(whole) * 100n + BigInt((fraction + '00').slice(0, 2));
  return negative ? -amount : amount;
}

function money(value: bigint): string {
  const negative = value < 0n;
  const absolute = negative ? -value : value;
  return `${negative ? '-' : ''}${absolute / 100n}.${String(absolute % 100n).padStart(2, '0')}`;
}

function ratio(value: bigint, numerator: bigint, denominator: bigint): string {
  if (denominator === 0n) return '0.00';
  // Round to nearest paise, half up.
  const scaled = value * numerator;
  const abs = scaled < 0n ? -scaled : scaled;
  const den = denominator < 0n ? -denominator : denominator;
  const rounded = (abs + den / 2n) / den;
  return money((scaled < 0n) !== (denominator < 0n) ? -rounded : rounded);
}

export function calculateMasterAllocation(input: MasterAllocationInputs): MasterAllocationMetrics {
  const emi = toPaise(input.emiAmount);
  const pos = toPaise(input.principalOutstanding);
  const foreclosure = toPaise(input.approximateForeclosureAmount);
  const dac = toPaise(input.dac);
  const ecs = toPaise(input.ecs);
  const special = toPaise(input.special);
  const newTotal = input.newTotal === undefined ? null : toPaise(input.newTotal);
  const total = dac + ecs + special;

  const shortIn1 = foreclosure === 0n || total === 0n ? null : total < emi ? money(emi - total) : '0.00';
  const shortIn2 =
    foreclosure === 0n || total === 0n || total <= emi
      ? null
      : total < 2n * emi
        ? money(2n * emi - total)
        : '0.00';

  const ecsEligible = emi > 0n && dac < emi && ecs + special >= emi;
  const posCleared = pos - total;
  const foreclosureCleared = foreclosure - total;
  const teamPaidCount: 1 | null = total >= emi || foreclosureCleared <= 0n ? 1 : null;
  const mainPaidCount: 1 | null =
    total >= emi || posCleared <= 0n || foreclosureCleared <= 0n ? 1 : null;
  const rollbackCondition = 2n * emi - total;

  return {
    shortIn1,
    shortIn2,
    emi1: money(emi),
    emi2: money(2n * emi),
    emi3: money(3n * emi),
    emi4: money(4n * emi),
    ecsCount: ecsEligible ? 1 : null,
    ecsPos: ecsEligible ? money(pos) : null,
    total: money(total),
    newTotal: newTotal === null ? '0.00' : money(newTotal),
    remaining: newTotal === null ? null : money(total - newTotal),
    totalByEmi: emi === 0n ? null : ratio(total, 10000n, emi),
    teamUnpaid: teamPaidCount === 1 ? null : 1,
    teamPaidCount,
    teamPaidPos: teamPaidCount === 1 ? money(pos) : null,
    teamRollbackPos: rollbackCondition <= 0n ? money(pos) : null,
    unpaid: mainPaidCount === null ? 1 : 0,
    mainUnpaidPos: mainPaidCount === null ? money(pos) : null,
    paidUnpaid: mainPaidCount === null ? 'Unpaid' : 'Paid',
    mainPaidCount,
    mainPaidPos: mainPaidCount === 1 ? money(pos) : null,
    rollbackConditionTwoEmi: money(rollbackCondition),
    rollbackPos: rollbackCondition <= 0n || posCleared <= 0n ? money(pos) : null,
    posCleared: money(posCleared),
    foreclosureCleared: money(foreclosureCleared),
    totalTarget: ratio(pos, 601n, 1000n),
    milestone: ratio(pos, 655n, 1000n),
  };
}
