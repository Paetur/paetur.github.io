import { monthlyInsuranceCost } from './loan.js';

const BILL_KEYS = ['fixedServices', 'fixedOther'];
const LEGACY_BILL_KEYS = [...BILL_KEYS, 'fixedPower', 'fixedHeating', 'fixedVehiclePayments'];
const LEGACY_FIXED_KEYS = [...LEGACY_BILL_KEYS, 'annualInsurance', 'insuranceDiscount', 'semiannualVehicleFee'];
const MONTHS_PER_PAYMENT = { monthly: 1, quarterly: 3, 'half-yearly': 6, yearly: 12 };

const isRecord = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const isAmount = value => Number.isFinite(value) && value >= 0;
const cents = value => Math.round(value * 100);

export function newFixedBill(currency = 'DKK', period = 'monthly') {
  return { amount: 0, currency, period };
}

export function newVehicle(currency = 'DKK') {
  return { payment: newFixedBill(currency), fee: newFixedBill(currency, 'half-yearly') };
}

export function newHomeBill(currency = 'DKK', label = '') {
  return {label, ...newFixedBill(currency)};
}

export function newInsurancePolicy(currency = 'DKK') {
  return { label: '', ...newFixedBill(currency, 'yearly') };
}

function normalizeBill(value) {
  if (!isRecord(value)) return null;
  const {amount, currency, period} = value;
  if (!isAmount(amount) || !['DKK', 'EUR'].includes(currency) ||
      typeof period !== 'string' || !Object.hasOwn(MONTHS_PER_PAYMENT, period)) return null;
  return {amount, currency, period};
}

function normalizeNamedBills(values) {
  if (!Array.isArray(values)) return null;
  const bills = [];
  for (const value of values) {
    const bill = normalizeBill(value);
    if (!bill || typeof value.label !== 'string') return null;
    bills.push({label: value.label, ...bill});
  }
  return bills;
}

function normalizeCurrent(input) {
  if (!isRecord(input) || !isRecord(input.fixedBills) || !Array.isArray(input.vehicles)) return null;
  const homeBills = normalizeNamedBills(input.homeBills);
  const insurancePolicies = normalizeNamedBills(input.insurancePolicies);
  if (!homeBills || !insurancePolicies) return null;
  const fixedBills = {};
  for (const key of BILL_KEYS) {
    const bill = normalizeBill(input.fixedBills[key]);
    if (!bill) return null;
    fixedBills[key] = bill;
  }
  const vehicles = [];
  for (const vehicle of input.vehicles) {
    if (!isRecord(vehicle)) return null;
    const payment = normalizeBill(vehicle.payment);
    const fee = normalizeBill(vehicle.fee);
    if (!payment || !fee) return null;
    vehicles.push({payment, fee});
  }
  return {fixedBills, homeBills, vehicles, insurancePolicies};
}

function decimalParts(value) {
  const [number, exponent = '0'] = value.toString().split('e');
  const [whole, fraction = ''] = number.split('.');
  const scale = fraction.length - Number(exponent);
  const digits = BigInt(whole + fraction);
  return scale < 0 ? [digits * 10n ** BigInt(-scale), 0] : [digits, scale];
}

function monthlyCents(bill, rate) {
  const [amount, amountScale] = decimalParts(bill.amount);
  const [fx, fxScale] = bill.currency === 'EUR' ? rate : [1n, 0];
  const divisor = BigInt(MONTHS_PER_PAYMENT[bill.period]) * 10n ** BigInt(amountScale + fxScale);
  const result = Number((amount * fx * 100n + divisor / 2n) / divisor);
  if (!Number.isSafeInteger(result)) throw new RangeError('The monthly fixed expenses are too large.');
  return result;
}

function annualPolicyFromLegacy(annualPremium, discount) {
  const targetMonthlyCents = cents(monthlyInsuranceCost(annualPremium, discount));
  const [premium, premiumScale] = decimalParts(annualPremium);
  const [percent, percentScale] = decimalParts(discount);
  const net = premium * (100n * 10n ** BigInt(percentScale) - percent);
  const amount = Number(net + 'e-' + (premiumScale + percentScale + 2));
  const policy = {...newInsurancePolicy(), amount};
  // Retain the old monthly total if converting an unusually precise net premium
  // back to Number would shift it to the other side of a half-cent.
  if (monthlyCents(policy, [1n, 0]) !== targetMonthlyCents) policy.amount = targetMonthlyCents * 12 / 100;
  return policy;
}

function legacyBill(amount, period, annual) {
  if (!isAmount(amount) || !Number.isSafeInteger(cents(amount))) return null;
  return {
    amount: cents(amount) / (annual ? 100 * (12 / MONTHS_PER_PAYMENT[period]) : 100),
    currency: 'DKK',
    period,
  };
}

function normalizeLegacy(input, version) {
  if (version < 3) {
    const other = legacyBill(input.staticExpenses, 'monthly', false);
    if (!other) return null;
    return {
      fixedBills: {fixedServices: newFixedBill(), fixedOther: other},
      homeBills: [newHomeBill('DKK', 'Electricity'), newHomeBill('DKK', 'Heating')],
      vehicles: [newVehicle()],
      insurancePolicies: [newInsurancePolicy()],
    };
  }

  const annual = version === 4;
  const bills = {};
  for (const key of LEGACY_BILL_KEYS) {
    const period = annual ? input[key + 'Period'] : 'monthly';
    if (!['monthly', 'quarterly', 'yearly'].includes(period)) return null;
    const bill = legacyBill(annual ? input[key + 'Annual'] : input[key], period, annual);
    if (!bill) return null;
    bills[key] = bill;
  }
  const fee = legacyBill(input.semiannualVehicleFee, 'half-yearly', false);
  if (!fee) return null;
  let policy;
  try {
    policy = annualPolicyFromLegacy(input.annualInsurance, input.insuranceDiscount);
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
  const {fixedPower, fixedHeating, fixedVehiclePayments: payment, ...fixedBills} = bills;
  const homeBills = [{label: 'Electricity', ...fixedPower}, {label: 'Heating', ...fixedHeating}];
  return {fixedBills, homeBills, vehicles: [{payment, fee}], insurancePolicies: [policy]};
}

export function normalizeFixedExpenses(input, schemaVersion = null) {
  if (!isRecord(input)) return null;
  let version = schemaVersion;
  if (version === null) {
    if (['fixedBills', 'homeBills', 'vehicles', 'insurancePolicies'].some(key => Object.hasOwn(input, key))) version = 5;
    else if (LEGACY_BILL_KEYS.some(key => Object.hasOwn(input, key + 'Annual') || Object.hasOwn(input, key + 'Period'))) version = 4;
    else if (LEGACY_FIXED_KEYS.some(key => Object.hasOwn(input, key))) version = 3;
    else version = 1;
  }
  if (version === 5) return normalizeCurrent(input);
  if (![1, 2, 3, 4].includes(version)) return null;
  return normalizeLegacy(input, version);
}

export function fixedExpenseTotals(plan) {
  const fixed = normalizeCurrent(plan);
  if (!fixed || !isAmount(plan.exchangeRate) || plan.exchangeRate === 0) {
    throw new RangeError('Check the fixed expense amounts, currencies, payment periods and exchange rate.');
  }
  const rate = decimalParts(plan.exchangeRate);
  let total = 0;
  function monthlyAmount(bill) {
    const value = monthlyCents(bill, rate);
    total += value;
    return value / 100;
  }
  const bills = Object.fromEntries(Object.entries(fixed.fixedBills).map(([key, bill]) => [key, monthlyAmount(bill)]));
  const homeBills = fixed.homeBills.map(monthlyAmount);
  const vehicles = fixed.vehicles.map(({payment, fee}) => ({payment: monthlyAmount(payment), fee: monthlyAmount(fee)}));
  const insurancePolicies = fixed.insurancePolicies.map(monthlyAmount);
  if (!Number.isSafeInteger(total)) throw new RangeError('The monthly fixed expenses are too large.');
  return {staticExpenses: total / 100, bills, homeBills, vehicles, insurancePolicies};
}

export function legacyFixedSnapshot(plan, totals = fixedExpenseTotals(plan)) {
  const vehiclePayment = totals.vehicles.reduce((total, vehicle) => total + cents(vehicle.payment), 0);
  const vehicleFee = totals.vehicles.reduce((total, vehicle) => total + cents(vehicle.fee), 0);
  const insurance = totals.insurancePolicies.reduce((total, policy) => total + cents(policy), 0);
  const snapshot = {
    staticExpenses: totals.staticExpenses,
    annualInsurance: insurance * 12 / 100,
    insuranceDiscount: 0,
    semiannualVehicleFee: vehicleFee * 6 / 100,
  };
  const [fixedPower = 0, ...additionalHomeBills] = totals.homeBills;
  const heating = additionalHomeBills.reduce((total, bill) => total + cents(bill), 0);
  const bills = {...totals.bills, fixedPower, fixedHeating: heating / 100, fixedVehiclePayments: vehiclePayment / 100};
  for (const [key, amount] of Object.entries(bills)) {
    snapshot[key] = amount;
    snapshot[key + 'Annual'] = cents(amount) * 12 / 100;
    snapshot[key + 'Period'] = 'monthly';
  }
  return snapshot;
}
