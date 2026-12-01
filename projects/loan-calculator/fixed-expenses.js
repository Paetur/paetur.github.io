import { monthlyInsuranceCost } from './loan.js';

const LEGACY_SUBSCRIPTION_NAMES = {
  fixedServices: 'Phone, internet & subscriptions',
  fixedOther: 'Other fixed expenses',
};
const LEGACY_BILL_KEYS = [...Object.keys(LEGACY_SUBSCRIPTION_NAMES), 'fixedPower', 'fixedHeating', 'fixedVehiclePayments'];
const LEGACY_FIXED_KEYS = [...LEGACY_BILL_KEYS, 'annualInsurance', 'insuranceDiscount', 'semiannualVehicleFee'];
const MONTHS_PER_PAYMENT = { monthly: 1, quarterly: 3, 'half-yearly': 6, yearly: 12 };
const VEHICLE_PAYMENT_NAME = 'Vehicle payments';
const VEHICLE_FEE_NAME = 'Vehicle fee';
export const legacyLivingExpenseGroups = {
  monthlyExpenses: {
    groceries: 'Groceries',
    transport: 'Transport',
    clothing: 'Clothing',
    entertainment: 'Entertainment',
    teenager: 'Teenager and activities',
  },
  reserves: {
    holidaySavings: 'Holiday savings',
    maintenanceReserve: 'Maintenance reserve',
    unexpected: 'Unexpected expenses',
  },
};

const isRecord = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const isAmount = value => Number.isFinite(value) && value >= 0;
const isPeriod = value => typeof value === 'string' && Object.hasOwn(MONTHS_PER_PAYMENT, value);
const cents = value => Math.round(value * 100);

export function newFixedBill(currency = 'DKK', period = 'monthly') {
  return { amount: 0, currency, period };
}

export function newVehiclePayment(currency = 'DKK') {
  return {label: VEHICLE_PAYMENT_NAME, ...newFixedBill(currency)};
}

export function newVehicleFee(currency = 'DKK') {
  return {label: VEHICLE_FEE_NAME, ...newFixedBill(currency, 'half-yearly')};
}

export function newVehicle(currency = 'DKK') {
  return {
    payment: newVehiclePayment(currency),
    fee: newVehicleFee(currency),
  };
}

export function newHomeBill(currency = 'DKK', label = '') {
  return {label, ...newFixedBill(currency)};
}

export function newSubscription(currency = 'DKK', label = '') {
  return {label, ...newFixedBill(currency)};
}

export function newInsurancePolicy(currency = 'DKK') {
  return { label: '', ...newFixedBill(currency, 'yearly') };
}

function normalizeBill(value) {
  if (!isRecord(value)) return null;
  const {amount, currency, period} = value;
  if (!isAmount(amount) || !['DKK', 'EUR'].includes(currency) || !isPeriod(period)) return null;
  return {amount, currency, period};
}

export function normalizeLivingExpenses(input, schemaVersion) {
  const groups = {};
  const hasRows = schemaVersion >= 11 || (schemaVersion === null &&
    Object.keys(legacyLivingExpenseGroups).some(key => Object.hasOwn(input, key)));
  if (hasRows) {
    for (const key of Object.keys(legacyLivingExpenseGroups)) {
      const entries = input[key];
      if (!Array.isArray(entries) || !entries.every(row => isRecord(row) &&
          typeof row.label === 'string' && isAmount(row.amount) && isPeriod(row.period))) return null;
      groups[key] = entries.map(({label, amount, period}) => ({label, amount, period}));
    }
    return groups;
  }

  const {expensePeriods = {}, expenseNames = {}} = input;
  if (!isRecord(expensePeriods) || !isRecord(expenseNames)) return null;
  for (const [group, defaults] of Object.entries(legacyLivingExpenseGroups)) {
    groups[group] = [];
    for (const [key, defaultName] of Object.entries(defaults)) {
      const amount = input[key];
      const period = Object.hasOwn(expensePeriods, key) || schemaVersion >= 9 ? expensePeriods[key] : 'monthly';
      const label = Object.hasOwn(expenseNames, key) || schemaVersion >= 10 ? expenseNames[key] : defaultName;
      if (!isAmount(amount) || !isPeriod(period) || typeof label !== 'string') return null;
      groups[group].push({label, amount, period});
    }
  }
  return groups;
}

function normalizeNamedBill(value) {
  const bill = normalizeBill(value);
  return bill && typeof value.label === 'string' ? {label: value.label, ...bill} : null;
}

function normalizeNamedBills(values) {
  if (!Array.isArray(values)) return null;
  const bills = [];
  for (const value of values) {
    const bill = normalizeNamedBill(value);
    if (!bill) return null;
    bills.push(bill);
  }
  return bills;
}

function legacySubscriptions(bills) {
  if (!isRecord(bills)) return null;
  const entries = [];
  for (const [key, label] of Object.entries(LEGACY_SUBSCRIPTION_NAMES)) {
    const bill = normalizeBill(bills[key]);
    if (!bill) return null;
    entries.push({label, ...bill});
  }
  return entries;
}

function legacyVehicle(payment, fee) {
  return {payment: {label: VEHICLE_PAYMENT_NAME, ...payment}, fee: {label: VEHICLE_FEE_NAME, ...fee}};
}

function normalizeCurrent(input, version) {
  if (!Array.isArray(input.vehicles)) return null;
  const named = version >= 10;
  const homeBills = normalizeNamedBills(input.homeBills);
  const insurancePolicies = normalizeNamedBills(input.insurancePolicies);
  const subscriptions = named ? normalizeNamedBills(input.subscriptions) : legacySubscriptions(input.fixedBills);
  if (!homeBills || !insurancePolicies || !subscriptions) return null;
  const normalizeVehicleBill = named ? normalizeNamedBill : normalizeBill;
  const vehicles = [];
  for (const vehicle of input.vehicles) {
    if (!isRecord(vehicle)) return null;
    const payment = normalizeVehicleBill(vehicle.payment);
    const fee = normalizeVehicleBill(vehicle.fee);
    if (!payment && !(named && vehicle.payment === null)) return null;
    if (!fee && !(version >= 11 && vehicle.fee === null)) return null;
    vehicles.push(named ? {payment, fee} : legacyVehicle(payment, fee));
  }
  return {subscriptions, homeBills, vehicles, insurancePolicies};
}

function decimalParts(value) {
  const [number, exponent = '0'] = value.toString().split('e');
  const [whole, fraction = ''] = number.split('.');
  const scale = fraction.length - Number(exponent);
  const digits = BigInt(whole + fraction);
  return scale < 0 ? [digits * 10n ** BigInt(-scale), 0] : [digits, scale];
}

function monthlyCents(bill, rate, expenseType = 'fixed') {
  const [amount, amountScale] = decimalParts(bill.amount);
  const [fx, fxScale] = bill.currency === 'EUR' ? rate : [1n, 0];
  const divisor = BigInt(MONTHS_PER_PAYMENT[bill.period]) * 10n ** BigInt(amountScale + fxScale);
  const result = Number((amount * fx * 100n + divisor / 2n) / divisor);
  if (!Number.isSafeInteger(result)) throw new RangeError(`The monthly ${expenseType} expenses are too large.`);
  return result;
}

export function monthlyLivingExpenseTotals(entries) {
  let total = 0;
  const amounts = entries.map(({amount, period}) => {
    const value = monthlyCents({amount, period, currency: 'DKK'}, [1n, 0], 'living');
    total += value;
    return value / 100;
  });
  if (!Number.isSafeInteger(total)) throw new RangeError('The monthly living expenses are too large.');
  return {amounts, total: total / 100};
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
      subscriptions: legacySubscriptions({fixedServices: newFixedBill(), fixedOther: other}),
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
  return {subscriptions: legacySubscriptions(fixedBills), homeBills, vehicles: [legacyVehicle(payment, fee)], insurancePolicies: [policy]};
}

export function normalizeFixedExpenses(input, schemaVersion = null) {
  if (!isRecord(input)) return null;
  let version = schemaVersion;
  if (version === null) {
    if (Object.hasOwn(input, 'subscriptions')) version = 11;
    else if (['fixedBills', 'homeBills', 'vehicles', 'insurancePolicies'].some(key => Object.hasOwn(input, key))) version = 5;
    else if (LEGACY_BILL_KEYS.some(key => Object.hasOwn(input, key + 'Annual') || Object.hasOwn(input, key + 'Period'))) version = 4;
    else if (LEGACY_FIXED_KEYS.some(key => Object.hasOwn(input, key))) version = 3;
    else version = 1;
  }
  if ([5, 6, 7, 8, 9, 10, 11, 12].includes(version)) return normalizeCurrent(input, version);
  if (![1, 2, 3, 4].includes(version)) return null;
  return normalizeLegacy(input, version);
}

export function fixedExpenseTotals(plan) {
  const fixed = isRecord(plan) && normalizeCurrent(plan, Object.hasOwn(plan, 'subscriptions') ? 11 : 5);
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
  const subscriptions = fixed.subscriptions.map(monthlyAmount);
  const homeBills = fixed.homeBills.map(monthlyAmount);
  const vehicles = fixed.vehicles.map(({payment, fee}) => ({
    payment: payment ? monthlyAmount(payment) : null,
    fee: fee ? monthlyAmount(fee) : null,
  }));
  const insurancePolicies = fixed.insurancePolicies.map(monthlyAmount);
  if (!Number.isSafeInteger(total)) throw new RangeError('The monthly fixed expenses are too large.');
  return {staticExpenses: total / 100, subscriptions, homeBills, vehicles, insurancePolicies};
}

export function legacyFixedSnapshot(plan, totals = fixedExpenseTotals(plan)) {
  const vehiclePayment = totals.vehicles.reduce((total, vehicle) => total + cents(vehicle.payment ?? 0), 0);
  const vehicleFee = totals.vehicles.reduce((total, vehicle) => total + cents(vehicle.fee ?? 0), 0);
  const insurance = totals.insurancePolicies.reduce((total, policy) => total + cents(policy), 0);
  const snapshot = {
    staticExpenses: totals.staticExpenses,
    annualInsurance: insurance * 12 / 100,
    insuranceDiscount: 0,
    semiannualVehicleFee: vehicleFee * 6 / 100,
  };
  const [fixedPower = 0, ...additionalHomeBills] = totals.homeBills;
  const heating = additionalHomeBills.reduce((total, bill) => total + cents(bill), 0);
  const [fixedServices = 0, ...otherSubscriptions] = totals.subscriptions;
  const fixedOther = otherSubscriptions.reduce((total, amount) => total + cents(amount), 0) / 100;
  const bills = {fixedServices, fixedOther, fixedPower, fixedHeating: heating / 100, fixedVehiclePayments: vehiclePayment / 100};
  for (const [key, amount] of Object.entries(bills)) {
    snapshot[key] = amount;
    snapshot[key + 'Annual'] = cents(amount) * 12 / 100;
    snapshot[key + 'Period'] = 'monthly';
  }
  return snapshot;
}
