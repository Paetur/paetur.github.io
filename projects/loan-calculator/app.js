import { calculateBudget, projectLoan } from './loan.js';
import { createIncomeCalculator, parseIncomeCalculatorSnapshot } from './income-panel.js';
import {
  fixedExpenseTotals, legacyFixedSnapshot, newFixedBill, newHomeBill, newInsurancePolicy, newVehicle,
  normalizeFixedExpenses,
} from './fixed-expenses.js';

const $ = id => document.getElementById(id);
const sharedMoneyFields = [
  'purchasePrice', 'savingsOne', 'savingsTwo', 'monthlyPayment', 'incomeOne', 'incomeTwo',
  'annualBonus', 'staticExpenses', 'groceries', 'transport', 'clothing', 'entertainment',
  'teenager', 'holidaySavings', 'maintenanceReserve', 'unexpected', 'annualExtra',
];
const planOptions = ['annualRate', 'exchangeRate', 'startMonth', 'incomeOnePeriod', 'incomeTwoPeriod'];
const legacyPlanFields = [...sharedMoneyFields, 'initialSavings', ...planOptions];
const moneyFields = [...sharedMoneyFields.filter(key => key !== 'staticExpenses'), 'existingSavingsOne', 'existingSavingsTwo'];
const planFields = [...moneyFields, ...planOptions];
const numericFields = new Set([...moneyFields, 'annualRate', 'exchangeRate']);
const storageKey = 'local-loan-calculator.v1';
const themeStorageKey = 'local-loan-calculator.theme';
const legacyProjectionColumnsKey = 'local-loan-calculator.projection-columns';
const projectionColumnsKey = legacyProjectionColumnsKey + '.v2';
const appearanceModes = ['system', 'light', 'dark'];
const resultsSections = new Set(['#budget', '#annual', '#mortgage', '#projection']);
const monthNames = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const percentages = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 4 });
const equityPercent = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 2 });
const inputFields = new Map(planFields.filter(key => !moneyFields.includes(key)).map(key => [key, $(key)]));
const moneyInputs = new Map(moneyFields.map(key => [key, { DKK: $(key), EUR: $(key + '-eur') }]));
const conversions = new Map(moneyFields.map(key => [key, document.querySelector('[data-converted-for="' + key + '"]')]));
const currencySelect = $('currency');
const exchangeErrors = [$('exchange-error'), $('settings-rate-error')];
const settingsButton = $('open-settings');
const settingsDialog = $('calculator-settings');
const themeSelect = $('theme');
const useMayBonus = $('use-may-bonus');
const mayPaymentStatus = $('may-payment-status');
const columnMenu = $('projection-column-picker');
const columnPicker = $('projection-columns');
const columnInputs = new Map([...columnPicker.querySelectorAll('input[data-column]')].map(input => [input.dataset.column, input]));
const columnHeaders = [...document.querySelectorAll('#projection thead th[data-column]')];
const visibleColumns = restoreColumns();
const issues = new Map();
const billForms = new Map();
const recurringBillTitles = { fixedServices: 'Phone, internet & subscriptions', fixedOther: 'Other fixed expenses' };
const fixedGroups = [
  { key: 'homeBills', list: $('fixed-home-bills'), add: $('add-home-bill'), create: newHomeBill,
    template: 'fixed-named-bill-template', titleSelector: '[data-named-bill-title]', label: 'Bill' },
  { key: 'insurancePolicies', list: $('fixed-insurance-policies'), add: $('add-insurance-policy'), create: newInsurancePolicy,
    template: 'fixed-named-bill-template', titleSelector: '[data-named-bill-title]', label: 'Policy' },
  { key: 'vehicles', list: $('fixed-vehicles'), add: $('add-fixed-vehicle'), create: newVehicle,
    template: 'fixed-vehicle-template', titleSelector: '[data-vehicle-title]', label: 'Vehicle' },
];
const savingsPools = [
  { balance: 'existingSavingsOne', contribution: 'savingsOne', slider: $('savingsOne-share'), percent: $('savingsOne-percent') },
  { balance: 'existingSavingsTwo', contribution: 'savingsTwo', slider: $('savingsTwo-share'), percent: $('savingsTwo-percent') },
];
const cents = amount => Math.round(amount * 100);
const roundMoney = amount => cents(amount) / 100;
const tabs = [
  { button: $('tab-plan'), panel: $('plan-panel'), hash: '#your-plan' },
  { button: $('tab-results'), panel: $('results-panel'), hash: '#results' },
  { button: $('tab-income'), panel: $('income-panel'), hash: '#income-calculator' },
];

function example() {
  return {
    purchasePrice: 2800000, savingsOne: 700000, savingsTwo: 450000, annualRate: 4.2,
    monthlyPayment: 9500, incomeOne: 222000, incomeTwo: 150000, annualBonus: 28000,
    fixedBills: { fixedServices: newFixedBill(), fixedOther: {...newFixedBill(), amount: 4200} },
    homeBills: [newHomeBill('DKK', 'Electricity'), newHomeBill('DKK', 'Heating')],
    insurancePolicies: [newInsurancePolicy()], vehicles: [newVehicle()],
    groceries: 5200, transport: 2100, clothing: 700,
    entertainment: 850, teenager: 600, holidaySavings: 1000, maintenanceReserve: 1700,
    unexpected: 750, annualExtra: 25000, exchangeRate: 7.46,
    existingSavingsOne: 787500, existingSavingsTwo: 537500,
    startMonth: String(new Date().getFullYear() + 1) + '-01',
    incomeOnePeriod: 'monthly', incomeTwoPeriod: 'monthly',
  };
}

function validField(key, value) {
  if (key === 'startMonth') return typeof value === 'string' && /^(19|20|21)\d{2}-(0[1-9]|1[0-2])$/.test(value);
  if (key.endsWith('Period')) return value === 'monthly' || value === 'yearly';
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return false;
  if (key === 'exchangeRate' || key === 'purchasePrice') return value > 0;
  return true;
}

function cleanPlan(input, schemaVersion = null) {
  if (!input || typeof input !== 'object') return null;
  const fixedExpenses = normalizeFixedExpenses(input, schemaVersion);
  if (!fixedExpenses) return null;
  let fields = input;
  if ((schemaVersion === null || schemaVersion === 1) &&
      savingsPools.every(({balance}) => !Object.hasOwn(input, balance)) &&
      ['initialSavings', 'savingsOne', 'savingsTwo'].every(key => validField(key, input[key]))) {
    // Older plans track one retained total. Divide it in cents and keep both contributions.
    const retained = cents(input.initialSavings);
    const first = Math.floor(retained / 2);
    fields = {
      ...input,
      existingSavingsOne: (cents(input.savingsOne) + first) / 100,
      existingSavingsTwo: (cents(input.savingsTwo) + retained - first) / 100,
    };
  }
  if (!planFields.every(key => validField(key, fields[key]))) return null;
  const cleaned = Object.fromEntries(planFields.map(key => [key, fields[key]]));
  for (const {balance, contribution} of savingsPools) {
    cleaned[balance] = roundMoney(cleaned[balance]);
    cleaned[contribution] = roundMoney(cleaned[contribution]);
    if (cleaned[contribution] > cleaned[balance]) return null;
  }
  return {...cleaned, ...fixedExpenses};
}

function restore() {
  try {
    return JSON.parse(localStorage.getItem(storageKey) || 'null');
  } catch {
    return null;
  }
}

function consumePlan() {
  if (!location.hash.startsWith('#plan=')) return null;
  try {
    const fragment = location.hash.slice(6).replace(/-/g, '+').replace(/_/g, '/');
    const values = JSON.parse(atob(fragment));
    if (!Array.isArray(values) || values.length !== legacyPlanFields.length + 1 || values[0] !== 1) return null;
    return cleanPlan(Object.fromEntries(legacyPlanFields.map((key, index) => [key, values[index + 1]])), 1);
  } catch {
    return null;
  } finally {
    history.replaceState(null, '', location.pathname + location.search);
  }
}

function save({initialSavings, fixedExpenses}) {
  try {
    // Keep a monthly summary for earlier calculator versions.
    const storedPlan = {...plan, ...legacyFixedSnapshot(plan, fixedExpenses), initialSavings};
    localStorage.setItem(storageKey, JSON.stringify({plan: storedPlan, currency, examplePlan}));
    return true;
  } catch {
    return false;
  }
}

const saved = restore();
const imported = consumePlan();
let plan = imported || cleanPlan(saved?.plan) || example();
let currency = saved?.currency === 'EUR' ? 'EUR' : 'DKK';
let examplePlan = imported ? false : (saved?.examplePlan ?? !saved?.plan);
let currentChart = null;
let projectionYears = [];
let fileRequest = 0;

const moneyFormats = Object.fromEntries(['DKK', 'EUR'].map(unit => [unit,
  new Intl.NumberFormat('en-GB', { style: 'currency', currency: unit, minimumFractionDigits: 0, maximumFractionDigits: 0 }),
]));
const conversionFormats = Object.fromEntries(['DKK', 'EUR'].map(unit => [unit,
  new Intl.NumberFormat('en-GB', { style: 'currency', currency: unit, minimumFractionDigits: 0, maximumFractionDigits: 2 }),
]));
const deductionFormats = {
  DKK: new Intl.NumberFormat('en-GB', {minimumFractionDigits: 2, maximumFractionDigits: 2}),
  EUR: new Intl.NumberFormat('en-GB', {style: 'currency', currency: 'EUR'}),
};

function displayedValue(value, unit = currency) {
  return unit === 'EUR' ? value / plan.exchangeRate : value;
}

function money(value, unit = currency) {
  return moneyFormats[unit].format(displayedValue(value, unit));
}

function preciseMoney(value, unit = currency) {
  return conversionFormats[unit].format(displayedValue(value, unit));
}

function moneyPair(value, format = money) {
  const other = currency === 'DKK' ? 'EUR' : 'DKK';
  return `<span class="money-pair"><span class="money-primary">${format(value, currency)}</span><span class="money-secondary">${format(value, other)}</span></span>`;
}

function metric(label, value, detail = '', tone = '') {
  return `<div class="metric ${tone}"><span class="metric-label">${label}</span><strong class="metric-value">${value}</strong>${detail ? `<span class="metric-detail">${detail}</span>` : ''}</div>`;
}

function detailList(items, format = money) {
  return '<dl class="detail-list">' + items.map(([label, value, total]) =>
    `<div${total ? ' class="table-total"' : ''}><dt>${label}</dt><dd>${moneyPair(value, format)}</dd></div>`
  ).join('') + '</dl>';
}

function planBar(parts) {
  const total = parts.reduce((sum, part) => sum + Math.max(part.value, 0), 0);
  if (!total) return '';
  const chart = parts.map(({value, kind}) => value > 0
    ? `<span class="budget-segment is-${kind}" style="width:${100 * value / total}%"></span>` : '').join('');
  const legend = parts.map(({label, value, kind}) =>
    `<span class="is-${kind}"><span>${label}</span><strong>${money(value)}</strong></span>`
  ).join('');
  return `<div class="budget-bar" aria-hidden="true">${chart}</div><div class="budget-legend">${legend}</div>`;
}

function updateMoneyField(key, source) {
  const output = conversions.get(key);
  if (issues.has(key)) {
    output.textContent = '—';
    return;
  }
  const scale = plan[key + 'Period'] === 'monthly' ? 12 : 1;
  for (const [unit, input] of Object.entries(moneyInputs.get(key))) {
    if (input === source) continue;
    const value = displayedValue(plan[key] / scale, unit);
    input.value = String(Math.round(value * 100) / 100);
  }
  const other = currency === 'DKK' ? 'EUR' : 'DKK';
  output.textContent = conversionFormats[other].format(displayedValue(plan[key] / scale, other));
}

function syncCurrency() {
  currencySelect.value = currency;
  for (const [key, pair] of moneyInputs) {
    for (const [unit, input] of Object.entries(pair)) {
      input.closest('[data-currency-input]').hidden = unit !== currency;
    }
    const invalidInput = issues.get(key);
    const activeInput = pair[currency];
    if (invalidInput && invalidInput !== activeInput) {
      invalidInput.removeAttribute('aria-invalid');
      activeInput.value = '';
      activeInput.setAttribute('aria-invalid', 'true');
      issues.set(key, activeInput);
    }
    updateMoneyField(key);
  }
}

function syncInputs() {
  for (const [key, input] of inputFields) {
    input.value = plan[key];
    input.removeAttribute('aria-invalid');
  }
  for (const pair of moneyInputs.values()) {
    for (const input of Object.values(pair)) input.removeAttribute('aria-invalid');
  }
  syncCurrency();
}

function mountFixedBill(slot, key, title, bill) {
  const row = $('fixed-bill-template').content.firstElementChild.cloneNode(true);
  const heading = row.querySelector('[data-bill-title]');
  heading.id = key + '-label';
  heading.textContent = title;
  heading.hidden = !title;
  const controls = {};
  for (const [property, suffix] of Object.entries({amount:'', currency:'Currency', period:'Period'})) {
    const input = row.querySelector('[data-bill-input="' + property + '"]');
    const label = row.querySelector('[data-bill-label="' + property + '"]');
    const text = label.querySelector('span');
    input.id = key + suffix;
    input.name = input.id;
    label.htmlFor = input.id;
    text.id = input.id + '-control-label';
    input.setAttribute('aria-labelledby', title ? heading.id + ' ' + text.id : text.id);
    input.value = property === 'amount' ? String(roundMoney(bill.amount)) : bill[property];
    controls[property] = input;
  }
  const monthly = row.querySelector('[data-bill-monthly]');
  monthly.id = key === 'semiannualVehicleFee' ? 'vehicle-fee-monthly-total' : key + 'Monthly';
  monthly.setAttribute('for', [controls.amount.id, controls.currency.id, controls.period.id].join(' '));
  const monthlyLabel = row.querySelector('[data-bill-label="monthly"] > span');
  monthlyLabel.id = monthly.id + '-label';
  monthly.setAttribute('aria-labelledby', monthlyLabel.id);
  monthly.setAttribute('aria-live', 'off');
  billForms.set(bill, {amount: controls.amount, monthly});
  row.addEventListener('input', event => {
    const input = event.target;
    const property = input.dataset.billInput;
    if (!property) return;
    if (property === 'amount') {
      const amount = input.valueAsNumber;
      if (!Number.isFinite(amount) || amount < 0) {
        issues.set(key, input);
        input.setAttribute('aria-invalid', 'true');
        render();
        return;
      }
      issues.delete(key);
      input.removeAttribute('aria-invalid');
      bill.amount = amount;
    } else {
      if (!issues.has(key)) bill.amount = controls.amount.valueAsNumber;
      bill[property] = input.value;
    }
    examplePlan = false;
    render();
  });
  slot.replaceChildren(row);
  return controls.amount;
}

function mountVehicleBills(row, vehicle, number) {
  const payment = number === 1 ? 'fixedVehiclePayments' : 'vehicle' + number + 'Payment';
  const fee = number === 1 ? 'semiannualVehicleFee' : 'vehicle' + number + 'Fee';
  const focus = mountFixedBill(row.querySelector('[data-vehicle-bill="payment"]'), payment, 'Vehicle payments', vehicle.payment);
  mountFixedBill(row.querySelector('[data-vehicle-bill="fee"]'), fee, 'Vehicle fee', vehicle.fee);
  return {bills: [vehicle.payment, vehicle.fee], focus};
}

function mountNamedBill(row, bill, group, number) {
  const insurance = group.key === 'insurancePolicies';
  const key = insurance ? 'insurance' + number :
    ['fixedPower', 'fixedHeating'][number - 1] || 'homeBill' + number;
  row.dataset[insurance ? 'insurancePolicy' : 'homeBill'] = '';
  const name = row.querySelector('[data-fixed-bill-name]');
  name.dataset[insurance ? 'insuranceName' : 'homeBillName'] = '';
  name.id = key + 'Name';
  name.value = bill.label;
  const nameLabel = row.querySelector('[data-named-bill-name-label]');
  if (insurance) nameLabel.textContent = 'Policy name';
  name.addEventListener('input', () => {
    bill.label = name.value;
    examplePlan = false;
    render();
  });
  mountFixedBill(row.querySelector('[data-named-bill-slot]'), key, '', bill);
  return {bills: [bill], focus: name};
}

function updateFixedEntryTitles(group) {
  [...group.list.children].forEach((row, index) => {
    const title = group.label + ' ' + (index + 1);
    row.querySelector(group.titleSelector).textContent = title;
    row.querySelector('[data-remove-entry]').setAttribute('aria-label', 'Remove ' + title.toLowerCase());
  });
}

function mountFixedEntry(group, entry) {
  const row = $(group.template).content.firstElementChild.cloneNode(true);
  const number = ++group.serial;
  const vehicle = group.key === 'vehicles';
  const {bills, focus} = vehicle ? mountVehicleBills(row, entry, number) : mountNamedBill(row, entry, group, number);
  const remove = row.querySelector(vehicle ? '[data-remove-vehicle]' : '[data-remove-named-bill]');
  if (group.key === 'insurancePolicies') remove.dataset.removeInsurance = '';
  if (group.key === 'homeBills') remove.dataset.removeHomeBill = '';
  remove.dataset.removeEntry = '';
  remove.textContent = 'Remove ' + group.label.toLowerCase();
  remove.hidden = false;
  remove.addEventListener('click', () => {
    const entries = plan[group.key];
    entries.splice(entries.indexOf(entry), 1);
    for (const bill of bills) {
      issues.delete(billForms.get(bill).amount.id);
      billForms.delete(bill);
    }
    row.remove();
    updateFixedEntryTitles(group);
    examplePlan = false;
    render();
    group.add.focus();
  });
  group.list.append(row);
  updateFixedEntryTitles(group);
  return focus;
}

function syncFixedExpenseInputs() {
  billForms.clear();
  for (const [key, title] of Object.entries(recurringBillTitles)) {
    const slot = document.querySelector('[data-fixed-bill-slot="' + key + '"]');
    mountFixedBill(slot, key, title, plan.fixedBills[key]);
  }
  for (const group of fixedGroups) {
    group.serial = 0;
    group.list.replaceChildren();
    for (const entry of plan[group.key]) mountFixedEntry(group, entry);
  }
}

function renderFixedExpenses(totals) {
  const show = (bill, monthlyCost) => {
    const {amount, monthly} = billForms.get(bill);
    monthly.textContent = issues.has(amount.id) ? '—' : preciseMoney(monthlyCost, bill.currency);
  };
  for (const key of Object.keys(recurringBillTitles)) show(plan.fixedBills[key], totals.bills[key]);
  plan.homeBills.forEach((bill, index) => show(bill, totals.homeBills[index]));
  plan.insurancePolicies.forEach((bill, index) => show(bill, totals.insurancePolicies[index]));
  plan.vehicles.forEach(({payment, fee}, index) => {
    show(payment, totals.vehicles[index].payment);
    show(fee, totals.vehicles[index].fee);
  });
  const insuranceTotal = totals.insurancePolicies.reduce((total, amount) => total + cents(amount), 0) / 100;
  $('insurance-monthly-total').innerHTML = moneyPair(insuranceTotal, preciseMoney);
  $('fixed-total').innerHTML = moneyPair(totals.staticExpenses, preciseMoney);
}

function dateLabel(item) {
  const date = new Date(Date.UTC(item.year, item.month - 1, 1));
  const month = monthNames.format(date);
  if (item.viaCash) return '31 ' + month;
  return item.viaExtra ? '1 ' + month : month;
}

function termLabel(months) {
  const years = Math.floor(months / 12);
  const remaining = months % 12;
  return [years ? years + (years === 1 ? ' year' : ' years') : '', remaining ? remaining + (remaining === 1 ? ' month' : ' months') : ''].filter(Boolean).join(' ');
}

function renderBudget(finance, budget) {
  const regular = budget.loan > 0 ? finance.monthlyPayment : 0;
  const netLabel = budget.monthlySurplus < 0 ? 'Monthly shortfall' : 'Monthly cash left';
  const bar = [
    { label: 'Living costs', value: budget.livingExpenses, kind: 'living' },
    { label: 'Mortgage', value: regular, kind: 'payment' },
    { label: netLabel, value: budget.monthlySurplus, kind: 'remaining' },
  ];
  $('monthly-budget').innerHTML = planBar(bar) + detailList([
    ['Income after tax', finance.monthlyIncome],
    ['Mortgage repayment', regular],
    ['Fixed expenses', finance.staticExpenses],
    ['Monthly expenses', budget.variableExpenses],
    ['Holiday and reserves', finance.monthlyReserves],
    ['Total monthly expenses', budget.expenses, true],
    [netLabel, budget.monthlySurplus, true],
  ]);
}

function renderAnnual(finance, budget, projection) {
  const annualExtra = budget.loan > 0 ? finance.annualExtra : 0;
  const bar = [
    { label: 'Regular expenses', value: budget.expenses * 12, kind: 'living' },
    { label: 'Extra repayment', value: annualExtra, kind: 'payment' },
    { label: budget.annualRetained < 0 ? 'Cash shortfall' : 'Cash retained', value: budget.annualRetained, kind: 'remaining' },
  ];
  const firstYear = projection.years[0];
  $('annual-overview').innerHTML = planBar(bar) + detailList([
    ['Annual salary after tax', budget.annualSalary],
    ['May bonus after tax', finance.annualBonus],
    ['Total annual income', budget.annualIncome, true],
    ['Average monthly income incl. bonus', budget.averageMonthlyIncome],
    ['Regular annual savings excl. bonus', budget.annualSalary - budget.expenses * 12],
    ['Available before extra repayment', budget.annualSurplus],
    ['Planned extra repayment', annualExtra],
    ['Typical annual cash retained', budget.annualRetained, true],
    ['Projected cash change in ' + firstYear.year, firstYear.cashChange],
  ]);
}

function restoreColumns() {
  try {
    let saved = JSON.parse(localStorage.getItem(projectionColumnsKey) || 'null');
    if (!Array.isArray(saved)) {
      saved = JSON.parse(localStorage.getItem(legacyProjectionColumnsKey) || 'null');
      if (Array.isArray(saved) && saved.includes('closingCash')) saved.push('cashWithPayoff');
    }
    if (Array.isArray(saved)) {
      const valid = saved.filter(key => columnInputs.has(key));
      if (valid.length || !saved.length) return new Set(valid);
    }
  } catch {
    // Use the default columns when browser storage is unavailable.
  }
  return new Set([...columnInputs].filter(([,input]) => input.defaultChecked).map(([key]) => key));
}

function renderProjectionRows() {
  const columns = [];
  for (const header of columnHeaders) {
    const key = header.dataset.column;
    header.hidden = !visibleColumns.has(key);
    if (!header.hidden) columns.push(key);
  }
  for (const [key, input] of columnInputs) input.checked = visibleColumns.has(key);
  $('projection-table').innerHTML = projectionYears.map(year => {
    const suffix = year.months < 12 ? `<span class="money-secondary">${year.months} months</span>` : '';
    const cashPayoff = year.cashPayoff ? `<span class="cash-payoff-label">Paid from cash · ${preciseMoney(year.cashPayoff)}</span>` : '';
    const cells = columns.map(key => {
      const value = year[key];
      return `<td${value < 0 ? ' class="is-negative"' : ''}>${value == null ? '—' : moneyPair(value)}</td>`;
    }).join('');
    return `<tr${cashPayoff ? ' data-cash-payoff' : ''}><th scope="row">${year.year}${suffix}${cashPayoff}</th>${cells}</tr>`;
  }).join('');
}

function renderProjection({projection, scheduled, baseline}, loan, openingCash) {
  const {payoff, cashPayoff} = projection;
  const estimatedDate = payoff ? dateLabel(payoff) : loan === 0 ? 'No loan' : 'Beyond projection';
  const payoffMethod = cashPayoff ? 'Projected payoff from cash after ' : 'Projected payoff after ';
  const payoffLabel = payoff ? payoffMethod + termLabel(payoff.months) : loan === 0 ? 'Purchase fully covered' : 'Loan open after 60 years';
  const compareLabel = baseline?.payoff ? 'With regular repayments only, ' + dateLabel(baseline.payoff) : baseline ? 'With regular repayments only, loan still open after 60 years' : '';
  $('loan-summary').innerHTML = [
    metric('Payoff', estimatedDate, payoffLabel),
    metric(payoff || loan === 0 ? 'Total interest' : 'Interest over 60 years', moneyPair(projection.totalInterest)),
    metric('Extra principal paid', moneyPair(projection.totalExtra),
      projection.firstOverpaymentYear ? 'First extra payment in May ' + projection.firstOverpaymentYear : ''),
  ].join('');
  const scheduledPayoff = scheduled.payoff;
  const visibleYears = scheduledPayoff ? projection.years.filter((year, index) => index < 10 || year.year <= scheduledPayoff.year + 1) :
    loan === 0 ? projection.years.slice(0,10) : projection.years;
  const visibleMonths = visibleYears.reduce((total, year) => total + year.months, 0);
  const chartMonths = Math.max(visibleMonths, baseline?.payoff?.months ?? baseline?.months.length ?? 0);
  const finalMonth = projection.months[chartMonths - 1];
  const scheduledEnd = scheduled.months[Math.min(chartMonths, scheduled.months.length) - 1];
  $('payoff-chart-legend').innerHTML = [
    loan > 0 ? '<span>Loan with scheduled payments</span>' : '',
    baseline ? '<span class="baseline">Loan with regular repayments only</span>' : '',
    '<span class="savings">Cash with scheduled payments</span>',
    cashPayoff ? '<span class="cash-payoff-marker">Year-end payoff from cash</span>' : '',
    cashPayoff ? '<span class="cash-with-payoff">Cash with payoff</span>' : '',
  ].join('');
  const cashPayoffNote = $('cash-payoff-note');
  cashPayoffNote.hidden = !cashPayoff;
  cashPayoffNote.textContent = cashPayoff ? `${dateLabel(payoff)}. Paid ${preciseMoney(cashPayoff.amount)} from cash. ${preciseMoney(cashPayoff.cashAfter)} cash remaining.` : '';
  const savingsLabel = 'Cash savings start at ' + money(openingCash) + ' and end at ' +
    money(scheduledEnd.cash) + ' in ' + dateLabel(scheduledEnd) + ' with scheduled payments';
  const payoffCashLabel = cashPayoff ? 'Cash with payoff ends at ' + money(finalMonth.cash) + ' in ' + dateLabel(finalMonth) : '';
  const limitLabel = scheduled.limited ? 'The scheduled comparison stops at the balance limit' : '';
  $('payoff-chart-note').textContent = [payoffLabel, compareLabel, savingsLabel, payoffCashLabel, limitLabel].filter(Boolean).join(' · ');
  $('projection-caption').textContent = 'Calendar years · cash balance starts with ' +
    money(openingCash) + ' · through ' + visibleYears.at(-1).year +
    ' · Year-end loan and Cash balance follow scheduled payments.';
  projectionYears = visibleYears.map((year, index) => {
    const comparison = scheduled.years[index];
    const scheduledYear = comparison?.months === year.months ? comparison : null;
    return {
      ...year,
      closingBalance: scheduledYear?.closingBalance,
      closingCash: scheduledYear?.closingCash,
      cashWithPayoff: year.closingCash,
    };
  });
  renderProjectionRows();
  currentChart = { projection, scheduled, baseline, loan, chartMonths, openingCash };
  drawChart();
}

function drawChart() {
  if (!currentChart) return;
  const canvas = $('payoff-chart');
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (!width || !height) return;
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.scale(ratio, ratio);
  const {projection, scheduled, baseline, loan, chartMonths, openingCash} = currentChart;
  const style = getComputedStyle(canvas);
  const textColor = style.getPropertyValue('--muted').trim() || '#526474';
  const gridColor = style.getPropertyValue('--line').trim() || '#d8e2e8';
  const accent = style.getPropertyValue('--accent').trim() || '#116d64';
  const savingsColor = style.getPropertyValue('--chart-savings').trim();
  const payoffColor = style.getPropertyValue('--chart-payoff').trim();
  const cashPayoff = projection.cashPayoff;
  ctx.font = '12px system-ui, sans-serif';
  ctx.fillStyle = textColor;
  const curves = [];
  if (loan > 0) {
    const values = [loan, ...scheduled.months.slice(0, chartMonths).map(item => item.balance)];
    curves.push({values, color: accent, width: 2.5, dash: []});
  }
  if (baseline) {
    const values = [loan, ...baseline.months.slice(0, chartMonths).map(item => item.balance)];
    curves.push({values, color: textColor, width: 1.6, dash: [5, 5]});
  }
  const cashValues = [openingCash, ...scheduled.months.slice(0, chartMonths).map(item => item.cash)];
  curves.push({values: cashValues, color: savingsColor, width: 2.5, dash: [2, 3]});
  if (cashPayoff) {
    const values = projection.months.slice(cashPayoff.months - 1, chartMonths).map(item => item.cash);
    curves.push({values, color: payoffColor, width: 2.5, dash: [],
      start: cashPayoff.months, beforePayoff: cashPayoff.cashBefore});
  }
  const chartValues = curves.flatMap(({values, beforePayoff}) => [...values, beforePayoff ?? 0]);
  const min = Math.min(...chartValues, 0);
  const max = Math.max(...chartValues, 1);
  const compact = new Intl.NumberFormat('en-GB', { notation: 'compact', maximumFractionDigits: 1 });
  const axisLabel = value => compact.format(displayedValue(value));
  const labelWidth = Math.max(ctx.measureText(axisLabel(min)).width, ctx.measureText(axisLabel(max)).width);
  const margin = { left: Math.max(42, labelWidth + 16), right: 17, top: 28, bottom: 30 };
  const plotWidth = width - margin.left - margin.right;
  const plotHeight = height - margin.top - margin.bottom;
  const x = index => margin.left + index / chartMonths * plotWidth;
  const y = value => margin.top + (max - value) / (max - min) * plotHeight;
  ctx.textAlign = 'right';
  ctx.fillText(currency, margin.left - 8, 14);
  for (let step = 0; step <= 4; step++) {
    const value = min + (max - min) * step / 4;
    const row = y(value);
    ctx.beginPath();
    ctx.strokeStyle = gridColor;
    ctx.moveTo(margin.left, row);
    ctx.lineTo(width - margin.right, row);
    ctx.stroke();
    ctx.fillText(axisLabel(value), margin.left - 8, row + 4);
  }
  if (min < 0) {
    ctx.beginPath();
    ctx.strokeStyle = textColor;
    ctx.moveTo(margin.left, y(0));
    ctx.lineTo(width - margin.right, y(0));
    ctx.stroke();
  }
  ctx.textAlign = 'center';
  const markerCount = width < 420 ? 3 : 5;
  for (let step = 0; step <= markerCount; step++) {
    const index = Math.round(chartMonths * step / markerCount);
    const point = projection.months[Math.max(index - 1,0)];
    ctx.fillText(String(point.year), x(index), height - 9);
  }
  if (cashPayoff) {
    const column = x(cashPayoff.months);
    ctx.beginPath();
    ctx.strokeStyle = payoffColor;
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 4]);
    ctx.moveTo(column, margin.top);
    ctx.lineTo(column, margin.top + plotHeight);
    ctx.stroke();
  }
  for (const {values, color, width: strokeWidth, dash, start = 0, beforePayoff} of curves) {
    ctx.beginPath();
    ctx.strokeStyle = color;
    ctx.lineWidth = strokeWidth;
    ctx.setLineDash(dash);
    ctx.moveTo(x(start), y(beforePayoff ?? values[0]));
    if (beforePayoff !== undefined) ctx.lineTo(x(start), y(values[0]));
    for (let index = 1; index < values.length; index++) {
      ctx.lineTo(x(start + index), y(values[index]));
    }
    ctx.stroke();
  }
}

function financesFor(value) {
  const contributionCents = cents(value.savingsOne) + cents(value.savingsTwo);
  const downPayment = contributionCents / 100;
  const initialSavings = (cents(value.existingSavingsOne) + cents(value.existingSavingsTwo) - contributionCents) / 100;
  const annualSalary = value.incomeOne + value.incomeTwo;
  const monthlyReserves = value.holidaySavings + value.maintenanceReserve + value.unexpected;
  const fixedExpenses = fixedExpenseTotals(value);
  return { ...value, downPayment, initialSavings, annualSalary, monthlyIncome: annualSalary / 12,
    monthlyReserves, fixedExpenses, staticExpenses: fixedExpenses.staticExpenses };
}

function resultsFor(finance, budget = calculateBudget(finance)) {
  const projection = projectLoan(finance);
  const scheduled = projection.cashPayoff ? projectLoan(finance, {cashSweep: false, stopAtBalanceLimit: true}) : projection;
  let baseline = null;
  if (finance.annualExtra && budget.loan) {
    try {
      baseline = projectLoan({...finance, annualExtra: 0}, {cashSweep: false});
    } catch (error) {
      // The regular-only balance can exceed the model limit even when the main projection is valid.
      if (!(error instanceof RangeError) || !projection.cashPayoff) throw error;
    }
  }
  return {budget, projection, scheduled, baseline};
}

function showErrors(message) {
  $('errors').textContent = message;
  $('results-error').textContent = message;
  $('save-plan').disabled = Boolean(message);
}

function syncSavingsSliders() {
  for (const {balance, contribution, slider, percent} of savingsPools) {
    const share = plan[balance] > 0 ? plan[contribution] / plan[balance] * 100 : 0;
    slider.value = String(share);
    slider.disabled = plan[balance] === 0;
    percent.textContent = percentages.format(share) + '%';
    slider.setAttribute('aria-valuetext', percent.textContent + ' of existing savings');
  }
}

function render(checkedResults) {
  const rateError = issues.has('exchangeRate') ? 'Enter an exchange rate greater than zero.' : '';
  for (const notice of exchangeErrors) {
    if (notice.textContent !== rateError) notice.textContent = rateError;
  }
  incomeCalculator.render();
  useMayBonus.disabled = issues.has('annualBonus');
  mayPaymentStatus.textContent = '';
  try {
    const finance = financesFor(plan);
    $('plan-purchase-summary').textContent = money(finance.purchasePrice);
    $('plan-down-payment-summary').textContent = money(finance.downPayment);
    $('plan-savings-summary').textContent = money(finance.initialSavings);
    $('plan-income-summary').textContent = money(finance.monthlyIncome);
    $('plan-may-summary').textContent = money(finance.annualBonus);
    $('plan-reserves-summary').textContent = money(finance.monthlyReserves);
    $('down-payment-total').innerHTML = moneyPair(finance.downPayment);
    $('initial-savings-total').innerHTML = moneyPair(finance.initialSavings);
    $('income-total').innerHTML = moneyPair(finance.monthlyIncome);
    renderFixedExpenses(finance.fixedExpenses);
    syncSavingsSliders();
    if (issues.size) {
      const contributionIssue = savingsPools.some(({contribution}) => issues.has(contribution));
      showErrors(contributionIssue ?
        'Each contribution must be between zero and that person’s existing savings. Results show the last valid plan.' :
        'Check the highlighted input. Results show the last valid plan.');
      return;
    }
    const budget = checkedResults?.budget ?? calculateBudget(finance);
    $('variable-total').innerHTML = moneyPair(budget.variableExpenses);
    $('plan-living-summary').textContent = money(budget.livingExpenses);
    const results = checkedResults || resultsFor(finance, budget);
    const {projection} = results;
    showErrors('');
    $('summary-stats').innerHTML = [
      metric('Bank loan', moneyPair(budget.loan), equityPercent.format(budget.equityRate) + '% initial equity'),
      metric('Monthly cash left', moneyPair(budget.monthlySurplus), 'Before the May bonus', budget.monthlySurplus < 0 ? 'is-negative' : ''),
      metric('Annual cash retained', moneyPair(budget.annualRetained), 'Typical year with the planned extra repayment', budget.annualRetained < 0 ? 'is-negative' : ''),
      metric('Quarterly interest', percentages.format(budget.quarterlyRate) + '%', 'On the opening loan balance'),
    ].join('');
    renderBudget(finance, budget);
    renderAnnual(finance, budget, projection);
    renderProjection(results, budget.loan, finance.initialSavings);
    const stored = save(finance);
    $('plan-notice').textContent = examplePlan ? 'Example plan' : stored ? 'Plan saved in this browser' : 'Plan open for this session';
  } catch (error) {
    showErrors(error.message + ' Results show the last valid plan.');
  }
}

function onInput(key, input, unit) {
  let value = numericFields.has(key) ? input.valueAsNumber : input.value;
  if (unit) {
    for (const peer of Object.values(moneyInputs.get(key))) peer.removeAttribute('aria-invalid');
    if (Number.isFinite(value) && value >= 0) {
      const scale = plan[key + 'Period'] === 'monthly' ? 12 : 1;
      const amount = value * (unit === 'EUR' ? plan.exchangeRate : 1);
      value = roundMoney(amount * scale);
    }
  }
  const sourcePool = savingsPools.find(({contribution}) => contribution === key);
  if (!validField(key, value) || (sourcePool && value > plan[sourcePool.balance])) {
    issues.set(key, input);
    input.setAttribute('aria-invalid', 'true');
    if (unit) updateMoneyField(key);
  } else {
    issues.delete(key);
    input.removeAttribute('aria-invalid');
    plan[key] = value;
    const changedPool = savingsPools.find(({balance}) => balance === key);
    if (changedPool && plan[changedPool.contribution] > value) {
      setMoneyAmount(changedPool.contribution, value);
    }
    if (unit) updateMoneyField(key, input);
    if (key.endsWith('Period')) updateMoneyField(key.slice(0, -6));
    if (key === 'exchangeRate') moneyFields.forEach(field => updateMoneyField(field));
    examplePlan = false;
  }
  render();
}

function setMoneyAmount(key, value) {
  plan[key] = value;
  issues.delete(key);
  for (const input of Object.values(moneyInputs.get(key))) input.removeAttribute('aria-invalid');
  updateMoneyField(key);
}

function applyCalculatedIncome(key, annualNet) {
  if ([...issues.keys()].some(field => field !== key)) {
    throw new Error('Check the highlighted fields in Your plan before applying this income.');
  }
  const checked = resultsFor(financesFor({...plan, [key]: annualNet}));
  setMoneyAmount(key, annualNet);
  examplePlan = false;
  render(checked);
}

function setPlan(next, nextCurrency = currency) {
  plan = next;
  currency = nextCurrency;
  examplePlan = false;
  issues.clear();
  syncInputs();
  syncFixedExpenseInputs();
}

function downloadPlan() {
  let incomeDrafts;
  try {
    incomeDrafts = incomeCalculator.snapshot();
  } catch (error) {
    $('file-notice').textContent = error.message;
    return;
  }
  const {incomeOne, incomeTwo, ...fields} = plan;
  const snapshot = {
    schemaVersion: 6,
    currency,
    plan: {...fields, incomeOneAnnual: incomeOne, incomeTwoAnnual: incomeTwo},
    incomeCalculator: incomeDrafts,
  };
  const content = new Blob([JSON.stringify(snapshot, null, 2) + '\n'], {type: 'application/json'});
  const url = URL.createObjectURL(content);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'loan-plan.json';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  $('file-notice').textContent = 'Download started for loan-plan.json.';
}

async function loadPlanFile(file) {
  const request = ++fileRequest;
  try {
    const snapshot = JSON.parse(await file.text());
    if (![1, 2, 3, 4, 5, 6].includes(snapshot?.schemaVersion) || !['DKK', 'EUR'].includes(snapshot.currency) ||
        !snapshot.plan || typeof snapshot.plan !== 'object') {
      throw new Error('Choose a JSON plan saved by this calculator.');
    }
    // Version 6 adds the income tax drafts alongside the version 5 plan body.
    const hasIncomeDrafts = snapshot.schemaVersion === 6;
    const planVersion = hasIncomeDrafts ? 5 : snapshot.schemaVersion;
    const incomeDrafts = hasIncomeDrafts ? parseIncomeCalculatorSnapshot(snapshot.incomeCalculator) : null;
    if (hasIncomeDrafts && !incomeDrafts) throw new Error('Check both Income Tax drafts in the JSON file.');
    const next = cleanPlan({...snapshot.plan, incomeOne: snapshot.plan.incomeOneAnnual, incomeTwo: snapshot.plan.incomeTwoAnnual},
      planVersion);
    if (!next) throw new Error('Check the saved dates, amounts, currencies and frequencies.');
    const checked = resultsFor(financesFor(next));
    if (request !== fileRequest) return;
    setPlan(next, snapshot.currency);
    if (incomeDrafts) incomeCalculator.loadSnapshot(incomeDrafts);
    render(checked);
    $('file-notice').textContent = hasIncomeDrafts ? 'Plan and Income Tax drafts loaded from JSON.' : 'Plan loaded from JSON.';
  } catch (error) {
    if (request !== fileRequest) return;
    $('file-notice').textContent = error instanceof SyntaxError ? 'Could not read the JSON plan.' : error.message;
  }
}

function selectTab(index, {updateURL = false, focus = false} = {}) {
  tabs.forEach(({button, panel}, position) => {
    const active = position === index;
    button.setAttribute('aria-selected', String(active));
    button.tabIndex = active ? 0 : -1;
    panel.hidden = !active;
  });
  if (updateURL) history.replaceState(null, '', location.pathname + location.search + tabs[index].hash);
  if (focus) tabs[index].button.focus();
  if (tabs[index].hash === '#results') drawChart();
}

function showLocationTab() {
  const section = resultsSections.has(location.hash);
  const hash = section ? '#results' : location.hash;
  selectTab(Math.max(0, tabs.findIndex(tab => tab.hash === hash)));
  if (section) requestAnimationFrame(() => $(location.hash.slice(1))?.scrollIntoView());
}

function applyTheme(mode) {
  const selected = appearanceModes.includes(mode) ? mode : 'system';
  document.documentElement.dataset.theme = selected;
  themeSelect.value = selected;
  drawChart();
}

$('plan').addEventListener('submit', event => event.preventDefault());
$('plan').addEventListener('invalid', ({target}) => {
  for (let section = target.closest('details'); section; section = section.parentElement.closest('details')) {
    section.open = true;
  }
}, true);
for (const [key, input] of inputFields) {
  input.addEventListener(input.tagName === 'SELECT' ? 'change' : 'input', () => onInput(key, input));
}
for (const [key, pair] of moneyInputs) {
  for (const [unit, input] of Object.entries(pair)) input.addEventListener('input', () => onInput(key, input, unit));
}
for (const {balance, contribution, slider} of savingsPools) {
  slider.addEventListener('input', () => {
    const fraction = slider.valueAsNumber / 100;
    setMoneyAmount(contribution, roundMoney(plan[balance] * fraction));
    examplePlan = false;
    render();
  });
}
useMayBonus.addEventListener('click', () => {
  if (useMayBonus.disabled) return;
  setMoneyAmount('annualExtra', plan.annualBonus);
  examplePlan = false;
  render();
  mayPaymentStatus.textContent = 'Extra mortgage payment set to ' + preciseMoney(plan.annualExtra) + '.';
});
currencySelect.addEventListener('change', () => {
  currency = currencySelect.value;
  syncCurrency();
  render();
});
for (const group of fixedGroups) {
  group.add.addEventListener('click', () => {
    const entry = group.create(currency);
    plan[group.key].push(entry);
    const focus = mountFixedEntry(group, entry);
    examplePlan = false;
    render();
    focus.focus();
  });
}
columnPicker.addEventListener('change', event => {
  const input = event.target;
  const key = input.dataset.column;
  if (columnInputs.get(key) !== input) return;
  if (input.checked) visibleColumns.add(key);
  else visibleColumns.delete(key);
  try {
    localStorage.setItem(projectionColumnsKey, JSON.stringify([...visibleColumns]));
  } catch {
    // Keep the selected columns for this session.
  }
  renderProjectionRows();
});
columnMenu.addEventListener('focusout', event => {
  if (event.relatedTarget && !columnMenu.contains(event.relatedTarget)) columnMenu.open = false;
});
document.addEventListener('click', event => {
  if (columnMenu.open && !columnMenu.contains(event.target)) columnMenu.open = false;
});
document.addEventListener('keydown', event => {
  if (!columnMenu.open || event.key !== 'Escape') return;
  event.preventDefault();
  columnMenu.open = false;
  columnMenu.querySelector('summary').focus();
});
$('reset-plan').addEventListener('click', () => {
  fileRequest++;
  setPlan(example());
  examplePlan = true;
  $('file-notice').textContent = '';
  render();
});
$('save-plan').addEventListener('click', downloadPlan);
$('load-plan').addEventListener('click', () => $('plan-file').click());
$('plan-file').addEventListener('change', event => {
  const file = event.target.files[0];
  event.target.value = '';
  if (file) loadPlanFile(file);
});
tabs.forEach(({button}, index) => {
  button.addEventListener('click', () => selectTab(index, {updateURL:true}));
  button.addEventListener('keydown', event => {
    const targets = {
      ArrowLeft: (index - 1 + tabs.length) % tabs.length,
      ArrowRight: (index + 1) % tabs.length,
      Home: 0,
      End: tabs.length - 1,
    };
    if (!Object.hasOwn(targets, event.key)) return;
    event.preventDefault();
    selectTab(targets[event.key], {updateURL:true, focus:true});
  });
});
window.addEventListener('hashchange', () => {
  const next = consumePlan();
  if (next) {
    fileRequest++;
    setPlan(next);
    render();
  }
  showLocationTab();
});
settingsButton.addEventListener('click', () => {
  settingsButton.focus({preventScroll: true});
  settingsDialog.showModal();
});
themeSelect.addEventListener('change', () => {
  applyTheme(themeSelect.value);
  try {
    localStorage.setItem(themeStorageKey, themeSelect.value);
  } catch {
    // The selected appearance remains active for this session.
  }
});
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
  if (themeSelect.value === 'system') drawChart();
});
try {
  applyTheme(localStorage.getItem(themeStorageKey));
} catch {
  applyTheme('system');
}
if (typeof ResizeObserver === 'function') new ResizeObserver(drawChart).observe($('payoff-chart'));
else window.addEventListener('resize', drawChart);
const incomeCalculator = createIncomeCalculator({
  moneyPair, preciseMoney, detailList, applyIncome: applyCalculatedIncome,
  getCurrency: () => currency,
  deductionMoney: (amount, unit) => deductionFormats[unit].format(displayedValue(amount, unit)),
});
syncInputs();
syncFixedExpenseInputs();
render();
showLocationTab();
