import { calculateBudget, projectLoan } from './loan.js';
import { createIncomeCalculator, parseIncomeCalculatorSnapshot } from './income-panel.js';
import { createPurchaseCostsEditor, defaultPurchaseCosts, normalizePurchaseCosts, purchaseCostsTotal } from './purchase-costs.js';
import {
  fixedExpenseTotals, legacyFixedSnapshot, newHomeBill, newInsurancePolicy, newSubscription, newVehicle, newVehiclePayment, newVehicleFee,
  legacyLivingExpenseGroups, monthlyLivingExpenseTotals, normalizeFixedExpenses, normalizeLivingExpenses,
} from './fixed-expenses.js';

const $ = id => document.getElementById(id);
const legacyMoneyFields = [
  'purchasePrice', 'savingsOne', 'savingsTwo', 'monthlyPayment', 'incomeOne', 'incomeTwo',
  'annualBonus', 'staticExpenses', 'groceries', 'transport', 'clothing', 'entertainment',
  'teenager', 'holidaySavings', 'maintenanceReserve', 'unexpected', 'annualExtra',
];
const legacyIncomeKeys = ['incomeOne', 'incomeTwo'];
const legacySavings = [
  {balance: 'existingSavingsOne', contribution: 'savingsOne'},
  {balance: 'existingSavingsTwo', contribution: 'savingsTwo'},
];
const incomePeriods = ['monthly', 'yearly'];
const planOptions = ['annualRate', 'exchangeRate', 'startMonth'];
const legacyPlanFields = [...legacyMoneyFields, 'initialSavings', ...planOptions, 'incomeOnePeriod', 'incomeTwoPeriod'];
const legacyDynamicFields = new Set([
  ...legacyIncomeKeys, ...legacySavings.flatMap(Object.values), ...Object.values(legacyLivingExpenseGroups).flatMap(Object.keys),
]);
const moneyFields = legacyMoneyFields.filter(key => key !== 'staticExpenses' && !legacyDynamicFields.has(key));
const planFields = [...moneyFields, ...planOptions];
const comparisonRateFields = ['oilMortgageRate', 'greenMortgageRate'];
const mortgageDefaults = {
  oilMortgageRate: 4.65,
  greenMortgageRate: 4.45,
  interestSubsidyEnabled: false,
  mortgageBank: '',
  greenMortgage: false,
};
const mortgageBankPresets = new Map([
  ['betri', {
    name: 'Betri Banki', rates: [4.65, 4.45], effective: '1 November 2026',
    source: 'https://www.betri.fo/banki/snarvegir/rentur',
  }],
  ['foroya', {
    name: 'Føroya Banki', rates: [4.65, 4.45], effective: '27 November 2026',
    source: 'https://www.bankin.fo/-/media/banknordik/files/priser-og-vilkaar/fo/rentuyvirlit/rentuyvirlit_fo.pdf#page=7',
  }],
  ['nordoya', {
    name: 'Norðoya Sparikassi', rates: [4.65, 4.45], effective: '3 November 2026',
    source: 'https://www.ns.fo/fo/privat/um-okkum/rentuyvirlit',
  }],
  ['suduroyar', {
    name: 'Suðuroyar Sparikassi', rates: [5, 4.6], effective: '26 October 2026',
    source: 'https://netbanki.ss.fo/-/media/suduroyarsparikassi/rentutalvur/rentutalva-ssfo-pr-26-oktober-2026.pdf?rev=28ae0cf96add4958a3c10f58304c3917#page=2',
  }],
]);
const numericFields = new Set([...moneyFields, ...comparisonRateFields, 'annualRate', 'exchangeRate']);
const positiveFields = new Set(['purchasePrice', 'exchangeRate']);
const planSchemaVersion = 12;
const storageKey = 'local-loan-calculator.v1';
const themeStorageKey = 'local-loan-calculator.theme';
const mobileCurrencyKey = 'local-loan-calculator.mobile-currency';
const currencyColumnsKey = 'local-loan-calculator.currency-columns';
const currencyUnits = ['DKK', 'EUR'];
const wideCurrencyMedia = matchMedia('(min-width: 60rem)');
const systemDarkMedia = matchMedia('(prefers-color-scheme: dark)');
const legacyProjectionColumnsKey = 'local-loan-calculator.projection-columns';
const projectionColumnsKey = legacyProjectionColumnsKey + '.v2';
const appearanceModes = ['system', 'light', 'dark'];
const resultsSections = new Set(['#budget', '#annual', '#mortgage', '#mortgage-interest', '#projection']);
const monthNames = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const percentages = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 4 });
const mortgageRates = new Intl.NumberFormat('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
const equityPercent = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 2 });
const inputFields = new Map([...planOptions, ...comparisonRateFields].map(key => [key, $(key)]));
const subsidyToggle = $('interestSubsidyEnabled');
const mortgageBank = $('mortgageBank');
const greenMortgage = $('greenMortgage');
const bankRate = $('mortgage-bank-rate');
const rateSource = $('mortgage-rate-source');
const moneyInputs = new Map(moneyFields.map(key => [key, { DKK: $(key), EUR: $(key + '-eur') }]));
const conversions = new Map(moneyFields.map(key => [key, document.querySelector('[data-converted-for="' + key + '"]')]));
const livingExpenseControls = new Map();
const livingExpenseGroups = [
  {key: 'monthlyExpenses', list: $('monthly-expense-rows'), add: $('add-monthly-expense'), total: $('variable-total'), name: 'Expense'},
  {key: 'reserves', list: $('reserve-rows'), add: $('add-reserve'), total: $('plan-reserves-summary'), name: 'Reserve'},
];
const incomeRows = new Map();
const savingsRows = new Map();
const savingsAmounts = new Map();
const savingsCards = $('existing-savings-rows');
const savingsPoolTemplate = $('savings-pool-template');
const addSavings = $('add-savings');
let savingsSerial = 0;
const planIncomeRows = $('plan-income-rows');
const planIncomeTemplate = $('plan-income-template');
const incomeTotal = $('income-total');
const currencySelect = $('currency');
const currencyChecks = { DKK: $('show-dkk'), EUR: $('show-eur') };
const exchangeErrors = [$('exchange-error'), $('settings-rate-error')];
const settingsButton = $('open-settings');
const settingsDialog = $('calculator-settings');
const themeSelect = $('theme');
const themeToggle = $('toggle-theme');
const useMayBonus = $('use-may-bonus');
const mayPaymentStatus = $('may-payment-status');
const fileNotice = $('file-notice');
const fileMenu = $('file-menu');
const columnMenu = $('projection-column-picker');
const menus = [fileMenu, columnMenu];
const columnPicker = $('projection-columns');
const columnInputs = new Map([...columnPicker.querySelectorAll('input[data-column]')].map(input => [input.dataset.column, input]));
const columnHeaders = [...document.querySelectorAll('#projection thead th[data-column]')];
const visibleColumns = restoreColumns();
const issues = new Map();
const clearedMoneyInputs = new WeakSet();
const billForms = new Map();
const noticeTimers = new WeakMap();
const fixedGroups = [
  { key: 'homeBills', list: $('fixed-home-bills'), add: $('add-home-bill'), create: newHomeBill,
    template: 'fixed-named-bill-template', titleSelector: '[data-named-bill-title]', label: 'Bill' },
  { key: 'insurancePolicies', list: $('fixed-insurance-policies'), add: $('add-insurance-policy'), create: newInsurancePolicy,
    template: 'fixed-named-bill-template', titleSelector: '[data-named-bill-title]', label: 'Policy' },
  { key: 'vehicles', list: $('fixed-vehicles'), add: $('add-fixed-vehicle'), create: newVehicle,
    template: 'fixed-vehicle-template', titleSelector: '[data-vehicle-title]', label: 'Vehicle' },
  { key: 'subscriptions', list: $('fixed-subscriptions'), add: $('add-subscription'), create: newSubscription,
    template: 'fixed-named-bill-template', titleSelector: '[data-named-bill-title]', label: 'Subscription' },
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
    purchasePrice: 2800000, annualRate: 4.2, monthlyPayment: 9500, annualBonus: 28000,
    incomes: [{id: 'incomeOne', annualAmount: 222000, period: 'monthly'}],
    savingsPools: [{balance: 787500, contribution: 700000}, {balance: 537500, contribution: 450000}],
    subscriptions: [newSubscription('DKK', 'Phone, internet & subscriptions'),
      {...newSubscription('DKK', 'Other fixed expenses'), amount: 4200}],
    homeBills: [newHomeBill('DKK', 'Electricity'), newHomeBill('DKK', 'Heating')],
    insurancePolicies: [newInsurancePolicy()], vehicles: [newVehicle()],
    ...normalizeLivingExpenses({
      groceries: 5200, transport: 2100, clothing: 700, entertainment: 850, teenager: 600,
      holidaySavings: 1000, maintenanceReserve: 1700, unexpected: 750,
    }, 1),
    annualExtra: 25000, exchangeRate: 7.46,
    ...mortgageDefaults,
    purchaseCosts: defaultPurchaseCosts(),
    startMonth: String(new Date().getFullYear() + 1) + '-01',
  };
}

function validField(key, value) {
  if (key === 'startMonth') return typeof value === 'string' && /^(19|20|21)\d{2}-(0[1-9]|1[0-2])$/.test(value);
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return false;
  if (comparisonRateFields.includes(key)) return value <= 30;
  if (positiveFields.has(key)) return value > 0;
  return true;
}

function cleanIncomes(input, schemaVersion) {
  let incomes = input.incomes;
  if (!Object.hasOwn(input, 'incomes') && (schemaVersion ?? 0) < 8) {
    incomes = legacyIncomeKeys.map(key => ({
      annualAmount: Object.hasOwn(input, key + 'Annual') ? input[key + 'Annual'] : input[key],
      period: input[key + 'Period'],
    }));
  }
  if (!Array.isArray(incomes) || (!incomes.length && schemaVersion !== null && schemaVersion < 10)) return null;
  if (!incomes.every(income => income && typeof income === 'object' && !Array.isArray(income) &&
      validField('annualAmount', income.annualAmount) && incomePeriods.includes(income.period))) return null;
  const cleaned = incomes.map(({id, annualAmount, period}, index) => ({
    id: id === undefined && (schemaVersion ?? 0) < 10 ? incomeKey(index) : id, annualAmount, period,
  }));
  if (!cleaned.every(({id}) => typeof id === 'string' && /^income(?:One|Two|\d+|-[0-9a-f]{32})$/.test(id)) ||
      new Set(getIncomeIds({incomes: cleaned})).size !== cleaned.length) return null;
  return cleaned;
}

function cleanSavingsPools(input, schemaVersion) {
  let pools = input.savingsPools;
  if (!Object.hasOwn(input, 'savingsPools') && (schemaVersion ?? 0) < 10) {
    pools = legacySavings.map(({balance, contribution}) => ({balance: input[balance], contribution: input[contribution]}));
    if ((schemaVersion === null || schemaVersion === 1) &&
        legacySavings.every(({balance}) => !Object.hasOwn(input, balance)) &&
        validField('initialSavings', input.initialSavings) &&
        pools.every(({contribution}) => validField('contribution', contribution))) {
      // The original format only tracked retained savings as one amount.
      const retained = cents(input.initialSavings);
      const first = Math.floor(retained / 2);
      pools[0].balance = (cents(pools[0].contribution) + first) / 100;
      pools[1].balance = (cents(pools[1].contribution) + retained - first) / 100;
    }
  }
  if (!Array.isArray(pools) || !pools.every(pool => pool && validField('balance', pool.balance) &&
      validField('contribution', pool.contribution) && cents(pool.contribution) <= cents(pool.balance))) return null;
  return pools.map(({balance, contribution}) => ({balance: roundMoney(balance), contribution: roundMoney(contribution)}));
}

function cleanMortgageOptions(input, schemaVersion) {
  const options = Object.fromEntries(Object.entries(mortgageDefaults).map(([key, defaultValue]) => [
    key, schemaVersion >= 12 || Object.hasOwn(input, key) ? input[key] : defaultValue,
  ]));
  const {mortgageBank: bank, greenMortgage: usesGreen, interestSubsidyEnabled} = options;
  if ((bank !== '' && !mortgageBankPresets.has(bank)) ||
      typeof usesGreen !== 'boolean' || typeof interestSubsidyEnabled !== 'boolean' ||
      !comparisonRateFields.every(key => validField(key, options[key]))) return null;
  return options;
}

function cleanPlan(input, schemaVersion = null) {
  if (!input || typeof input !== 'object') return null;
  const fixedExpenses = normalizeFixedExpenses(input, schemaVersion);
  const purchaseCosts = normalizePurchaseCosts(input.purchaseCosts);
  const incomes = cleanIncomes(input, schemaVersion);
  const savingsPools = cleanSavingsPools(input, schemaVersion);
  const livingExpenses = normalizeLivingExpenses(input, schemaVersion);
  const mortgageOptions = cleanMortgageOptions(input, schemaVersion);
  if (!fixedExpenses || !purchaseCosts || !incomes || !savingsPools || !livingExpenses || !mortgageOptions) return null;
  if (!planFields.every(key => validField(key, input[key]))) return null;
  const cleaned = Object.fromEntries(planFields.map(key => [key, input[key]]));
  return {...cleaned, ...fixedExpenses, ...livingExpenses, ...mortgageOptions, purchaseCosts, incomes, savingsPools};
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
let currency = restoreMobileCurrency(saved?.currency);
let wideCurrencies = restoreCurrencyColumns();
let examplePlan = imported ? false : (saved?.examplePlan ?? !saved?.plan);
let currentChart = null;
let projectionYears = [];
let fileRequest = 0;

function incomeKey(index) { return legacyIncomeKeys[index] ?? 'income' + (index + 1); }
function getIncomeIds(value = plan) { return value.incomes.map(({id}) => id); }

const moneyFormats = Object.fromEntries(currencyUnits.map(unit => [unit,
  new Intl.NumberFormat('en-GB', { style: 'currency', currency: unit, minimumFractionDigits: 0, maximumFractionDigits: 0 }),
]));
const conversionFormats = Object.fromEntries(currencyUnits.map(unit => [unit,
  new Intl.NumberFormat('en-GB', { style: 'currency', currency: unit, minimumFractionDigits: 0, maximumFractionDigits: 2 }),
]));
const deductionFormats = {
  DKK: new Intl.NumberFormat('en-GB', {minimumFractionDigits: 2, maximumFractionDigits: 2}),
  EUR: new Intl.NumberFormat('en-GB', {style: 'currency', currency: 'EUR'}),
};

function restoreMobileCurrency(savedCurrency) {
  if (currencyUnits.includes(savedCurrency)) return savedCurrency;
  try {
    return localStorage.getItem(mobileCurrencyKey) === 'EUR' ? 'EUR' : 'DKK';
  } catch {
    return 'DKK';
  }
}

function rememberMobileCurrency() {
  try {
    localStorage.setItem(mobileCurrencyKey, currency);
  } catch {
    // The selected currency remains active for this session.
  }
}

function restoreCurrencyColumns() {
  try {
    const savedColumns = JSON.parse(localStorage.getItem(currencyColumnsKey));
    if (Array.isArray(savedColumns)) {
      const validColumns = currencyUnits.filter(unit => savedColumns.includes(unit));
      if (validColumns.length) return validColumns;
    }
  } catch {
    // The default view shows both currencies.
  }
  return currencyUnits;
}

function inputCurrencies() {
  return wideCurrencyMedia.matches ? wideCurrencies : [currency];
}

function primaryCurrency() {
  return wideCurrencyMedia.matches ? wideCurrencies[0] : currency;
}

function otherCurrency(unit) { return unit === 'DKK' ? 'EUR' : 'DKK'; }

function outputCurrencies() {
  return wideCurrencyMedia.matches ? wideCurrencies : [currency, otherCurrency(currency)];
}

function displayedValue(value, unit = primaryCurrency()) {
  return unit === 'EUR' ? value / plan.exchangeRate : value;
}

function money(value, unit = primaryCurrency()) {
  return moneyFormats[unit].format(displayedValue(value, unit));
}

function preciseMoney(value, unit = primaryCurrency()) {
  return conversionFormats[unit].format(displayedValue(value, unit));
}

function moneyPair(value, format = money) {
  const primary = primaryCurrency();
  const other = otherCurrency(primary);
  return `<span class="money-pair"><span class="money-primary" data-output-currency="${primary}">${format(value, primary)}</span><span class="money-secondary" data-output-currency="${other}">${format(value, other)}</span></span>`;
}

function summaryMoney(value) {
  return wideCurrencyMedia.matches ? moneyPair(value) : money(value);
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
  const income = incomeRows.get(key);
  const scale = income?.period === 'monthly' ? 12 : 1;
  const savings = savingsAmounts.get(key);
  const expense = livingExpenseControls.get(key)?.expense;
  const amount = (income?.annualAmount ?? expense?.amount ?? (savings ? savings.pool[savings.property] : plan[key])) / scale;
  for (const [unit, input] of Object.entries(moneyInputs.get(key))) {
    if (input === source) continue;
    const value = displayedValue(amount, unit);
    input.value = String(Math.round(value * 100) / 100);
  }
  const other = otherCurrency(primaryCurrency());
  output.textContent = conversionFormats[other].format(displayedValue(amount, other));
}

function syncCurrency() {
  currencySelect.value = currency;
  const visible = inputCurrencies();
  const showConvertedAmount = !wideCurrencyMedia.matches;
  for (const unit of currencyUnits) {
    const check = currencyChecks[unit];
    check.checked = wideCurrencies.includes(unit);
    check.disabled = check.checked && wideCurrencies.length === 1;
  }
  if (wideCurrencyMedia.matches && visible.length === 1) {
    document.documentElement.dataset.singleCurrency = visible[0];
  } else {
    delete document.documentElement.dataset.singleCurrency;
  }
  for (const [key, pair] of moneyInputs) {
    const output = conversions.get(key);
    for (const [unit, input] of Object.entries(pair)) {
      input.closest('[data-currency-input]').hidden = !visible.includes(unit);
      if (showConvertedAmount) input.setAttribute('aria-describedby', output.id);
      else input.removeAttribute('aria-describedby');
    }
    output.hidden = !showConvertedAmount;
    const invalidInput = issues.get(key);
    if (invalidInput && !visible.some(unit => pair[unit] === invalidInput)) {
      invalidInput.removeAttribute('aria-invalid');
      clearedMoneyInputs.delete(invalidInput);
      const activeInput = pair[visible[0]];
      activeInput.value = '';
      activeInput.setAttribute('aria-invalid', 'true');
      issues.set(key, activeInput);
    }
    updateMoneyField(key);
  }
}

function syncInputs() {
  subsidyToggle.checked = plan.interestSubsidyEnabled;
  mortgageBank.value = plan.mortgageBank;
  greenMortgage.checked = plan.greenMortgage;
  for (const [key, input] of inputFields) {
    input.value = plan[key];
    input.removeAttribute('aria-invalid');
  }
  for (const pair of moneyInputs.values()) {
    for (const input of Object.values(pair)) {
      input.removeAttribute('aria-invalid');
      clearedMoneyInputs.delete(input);
    }
  }
  syncCurrency();
}

function mountLivingExpense(group, expense) {
  const serial = ++group.serial;
  const legacy = legacyLivingExpenseGroups[group.key];
  const key = Object.keys(legacy)[serial - 1] ?? group.key + serial;
  const row = $('living-expense-template').content.firstElementChild.cloneNode(true);
  const label = row.querySelector('[data-living-expense-label]');
  const period = row.querySelector('[data-living-expense-period]');
  const monthly = row.querySelector('.living-expense-monthly');
  const periodLabel = row.querySelector('[data-living-expense-period-label]');
  const name = row.querySelector('[data-living-expense-name]');
  const remove = row.querySelector('[data-remove-living-expense]');
  const placeholder = group.name + ' name';
  name.id = key + 'Name';
  name.name = name.id;
  name.dataset.livingExpenseName = key;
  name.placeholder = placeholder;
  name.value = expense.label;
  period.id = key + 'Period';
  period.name = period.id;
  period.dataset.livingExpensePeriod = key;
  period.value = expense.period;
  periodLabel.closest('label').htmlFor = period.id;
  monthly.id = key + 'Monthly';
  monthly.setAttribute('for', [key, key + '-eur', period.id, 'exchangeRate'].join(' '));

  function updateLabel() {
    const title = expense.label.trim() || group.name.toLowerCase();
    label.textContent = title;
    name.title = expense.label.trim() || placeholder;
    name.setAttribute('aria-label', expense.label.trim() ? title + ' item name' : placeholder);
    periodLabel.textContent = title + ' frequency';
    remove.title = 'Remove ' + title;
    remove.setAttribute('aria-label', remove.title);
  }

  name.addEventListener('input', () => {
    expense.label = name.value;
    updateLabel();
    examplePlan = false;
    render();
  });
  period.addEventListener('change', () => {
    expense.period = period.value;
    examplePlan = false;
    render();
  });
  remove.addEventListener('click', () => {
    const nextFocus = (row.nextElementSibling ?? row.previousElementSibling)?.querySelector('.living-expense-name');
    const entries = plan[group.key];
    entries.splice(entries.indexOf(expense), 1);
    livingExpenseControls.delete(key);
    removeMoneyInputs(key);
    row.remove();
    updateLivingExpenseTotalInputs(group);
    examplePlan = false;
    render();
    (nextFocus ?? group.add).focus();
  });
  updateLabel();
  mountRowMoneyInputs(row, key, label);
  livingExpenseControls.set(key, {expense, monthly});
  group.list.append(row);
  return name;
}

function updateLivingExpenseTotalInputs(group) {
  group.total.setAttribute('for', [...group.list.querySelectorAll('input[type="number"], select')]
    .map(({id}) => id).join(' '));
}

function syncLivingExpenseInputs() {
  for (const key of livingExpenseControls.keys()) removeMoneyInputs(key);
  livingExpenseControls.clear();
  for (const group of livingExpenseGroups) {
    group.serial = 0;
    group.list.replaceChildren();
    plan[group.key].forEach(expense => mountLivingExpense(group, expense));
    updateLivingExpenseTotalInputs(group);
  }
}

function bindMoneyInputs(key, pair) {
  for (const [unit, input] of Object.entries(pair)) {
    input.addEventListener('input', () => {
      if (moneyInputs.get(key) === pair) onInput(key, input, unit);
    });
    input.addEventListener('blur', () => {
      if (moneyInputs.get(key) === pair) finishPlanNumber(key, input, unit);
    });
  }
}

function removeMoneyInputs(key) {
  issues.delete(key);
  moneyInputs.delete(key);
  conversions.delete(key);
}

function updateIncomeRows() {
  [...planIncomeRows.children].forEach((row, index) => {
    const title = 'Income ' + (index + 1);
    row.querySelector('[data-plan-income-label]').textContent = title + ' after tax';
    row.querySelector('[data-plan-income-frequency-label]').textContent = title + ' frequency';
    const remove = row.querySelector('[data-remove-plan-income]');
    remove.title = 'Remove ' + title;
    remove.setAttribute('aria-label', remove.title);
  });
  incomeTotal.setAttribute('for', [...incomeRows.keys()].flatMap(key => [key, key + '-eur', key + 'Period']).join(' '));
}

function mountRowMoneyInputs(row, key, label) {
  label.id = key + '-label';
  const pair = {};
  for (const unit of currencyUnits) {
    const wrapper = row.querySelector('[data-currency-input="' + unit + '"]');
    const input = wrapper.querySelector('input');
    const unitLabel = wrapper.querySelector('.input-unit');
    input.id = unit === 'DKK' ? key : key + '-eur';
    input.name = input.id;
    unitLabel.id = key + '-' + unit.toLowerCase() + '-unit';
    input.setAttribute('aria-labelledby', label.id + ' ' + unitLabel.id);
    wrapper.htmlFor = input.id;
    pair[unit] = input;
  }
  const converted = row.querySelector('.converted-amount');
  converted.id = key + '-converted';
  converted.setAttribute('for', pair.DKK.id + ' ' + pair.EUR.id + ' exchangeRate');
  moneyInputs.set(key, pair);
  conversions.set(key, converted);
  bindMoneyInputs(key, pair);
}

function mountIncome(income) {
  const key = income.id;
  const row = planIncomeTemplate.content.firstElementChild.cloneNode(true);
  mountRowMoneyInputs(row, key, row.querySelector('[data-plan-income-label]'));
  const period = row.querySelector('[data-plan-income-period]');
  period.id = key + 'Period';
  period.name = period.id;
  period.value = income.period;
  const frequencyLabel = row.querySelector('[data-plan-income-frequency-label]');
  frequencyLabel.closest('label').htmlFor = period.id;
  period.addEventListener('change', () => {
    income.period = period.value;
    updateMoneyField(key);
    examplePlan = false;
    render();
  });

  incomeRows.set(key, income);
  row.querySelector('[data-remove-plan-income]').addEventListener('click', () => removePlanIncome(key));
  planIncomeRows.append(row);
}

function syncIncomeInputs() {
  for (const key of incomeRows.keys()) removeMoneyInputs(key);
  incomeRows.clear();
  planIncomeRows.replaceChildren();
  plan.incomes.forEach(mountIncome);
  updateIncomeRows();
}

function addPlanIncome(openInTax = false) {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const key = 'income-' + Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  const income = {id: key, annualAmount: 0, period: 'monthly'};
  plan.incomes.push(income);
  mountIncome(income);
  updateIncomeRows();
  syncCurrency();
  incomeCalculator.syncIncomes(openInTax ? {active: key, focus: true} : {});
  examplePlan = false;
  render();
  if (!openInTax) moneyInputs.get(key)[primaryCurrency()].focus();
}

function removePlanIncome(key, fromTax = false) {
  const index = plan.incomes.findIndex(({id}) => id === key);
  if (index < 0) return;
  plan.incomes.splice(index, 1);
  planIncomeRows.children[index].remove();
  incomeRows.delete(key);
  removeMoneyInputs(key);
  updateIncomeRows();
  const next = plan.incomes[index]?.id ?? plan.incomes[index - 1]?.id;
  incomeCalculator.syncIncomes({removed: key, ...(fromTax ? {active: next, focus: true} : {})});
  examplePlan = false;
  render();
  if (!fromTax) (moneyInputs.get(next)?.[primaryCurrency()] ?? $('add-plan-income')).focus();
}

function mountSavings(pool) {
  const serial = ++savingsSerial;
  const {balance, contribution: contributionKey} = legacySavings[serial - 1] ??
    {balance: 'existingSavings' + serial, contribution: 'savings' + serial};
  const card = savingsPoolTemplate.content.firstElementChild.cloneNode(true);
  const title = card.querySelector('h3');
  title.id = balance + '-title';
  card.setAttribute('aria-labelledby', title.id);
  for (const [property, key] of [['balance', balance], ['contribution', contributionKey]]) {
    const row = card.querySelector('[data-savings-amount="' + property + '"]');
    mountRowMoneyInputs(row, key, row.querySelector('[data-savings-label]'));
    savingsAmounts.set(key, {pool, property, contributionKey});
  }
  const slider = card.querySelector('input[type="range"]');
  const percent = card.querySelector('.contribution-slider output');
  const remove = card.querySelector('[data-remove-savings]');
  slider.id = contributionKey + '-share';
  slider.name = slider.id;
  card.querySelector('.contribution-slider-label label').htmlFor = slider.id;
  percent.id = contributionKey + '-percent';
  percent.setAttribute('for', slider.id);
  slider.addEventListener('input', () => {
    setMoneyAmount(contributionKey, roundMoney(pool.balance * slider.valueAsNumber / 100));
    examplePlan = false;
    render();
  });
  remove.addEventListener('click', () => {
    const index = plan.savingsPools.indexOf(pool);
    plan.savingsPools.splice(index, 1);
    for (const key of [balance, contributionKey]) {
      savingsAmounts.delete(key);
      removeMoneyInputs(key);
    }
    savingsRows.delete(pool);
    card.remove();
    updateSavingsRows();
    examplePlan = false;
    render();
    const next = plan.savingsPools[index] ?? plan.savingsPools[index - 1];
    (moneyInputs.get(savingsRows.get(next)?.balance)?.[primaryCurrency()] ?? addSavings).focus();
  });
  savingsCards.append(card);
  savingsRows.set(pool, {balance, contributionKey, title, slider, percent, remove});
  return balance;
}

function updateSavingsRows() {
  const balanceKeys = [];
  const contributionKeys = [];
  plan.savingsPools.forEach((pool, index) => {
    const {balance, contributionKey, title, slider, remove} = savingsRows.get(pool);
    const number = index + 1;
    title.textContent = 'Savings ' + number;
    remove.title = 'Remove savings ' + number;
    remove.setAttribute('aria-label', remove.title);
    balanceKeys.push(balance, balance + '-eur');
    contributionKeys.push(contributionKey, contributionKey + '-eur', slider.id);
  });
  $('contribution-help').hidden = !contributionKeys.length;
  $('down-payment-total').setAttribute('for', contributionKeys.join(' '));
  $('initial-savings-total').setAttribute('for', [...balanceKeys, ...contributionKeys].join(' '));
}

function syncSavingsInputs() {
  for (const key of savingsAmounts.keys()) removeMoneyInputs(key);
  savingsAmounts.clear();
  savingsRows.clear();
  savingsCards.replaceChildren();
  savingsSerial = 0;
  plan.savingsPools.forEach(mountSavings);
  updateSavingsRows();
}

function addSavingsPool() {
  const pool = {balance: 0, contribution: 0};
  plan.savingsPools.push(pool);
  const balance = mountSavings(pool);
  updateSavingsRows();
  syncCurrency();
  examplePlan = false;
  render();
  moneyInputs.get(balance)[primaryCurrency()].focus();
}

function mountFixedBill(slot, key, title, bill) {
  const row = $('fixed-bill-template').content.firstElementChild.cloneNode(true);
  const heading = row.querySelector('[data-bill-title]');
  heading.id = key + '-label';
  heading.textContent = title;
  heading.hidden = !title;
  const rowName = row.querySelector('[data-bill-row-name]');
  rowName.textContent = title;
  rowName.hidden = !title;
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
  controls.amount.addEventListener('blur', () => {
    if (billForms.has(bill)) zeroBlankNumber(controls.amount);
  });
  slot.replaceChildren(row);
  return controls.amount;
}

function mountVehicleBills(row, vehicle, number) {
  const paymentKey = number === 1 ? 'fixedVehiclePayments' : 'vehicle' + number + 'Payment';
  const feeKey = number === 1 ? 'semiannualVehicleFee' : 'vehicle' + number + 'Fee';
  const payment = mountVehicleCharge(row, vehicle, 'payment', paymentKey, 'Vehicle payments', newVehiclePayment);
  const fee = mountVehicleCharge(row, vehicle, 'fee', feeKey, 'Vehicle fee', newVehicleFee);
  return payment ?? fee ?? row.querySelector('[data-add-vehicle-payment]');
}

function mountVehicleCharge(row, vehicle, part, key, defaultName, create) {
  const slot = row.querySelector('[data-vehicle-bill="' + part + '"]');
  const remove = row.querySelector('[data-remove-vehicle-' + part + ']');
  const add = row.querySelector('[data-add-vehicle-' + part + ']');

  function showCharge() {
    const bill = vehicle[part];
    slot.hidden = !bill;
    add.hidden = Boolean(bill);
    if (!bill) {
      slot.replaceChildren();
      return null;
    }
    const focus = mountVehicleBill(slot, key, bill, defaultName);
    slot.querySelector('.fixed-bill-controls').append(remove);
    remove.hidden = false;
    return focus;
  }

  remove.addEventListener('click', () => {
    forgetFixedBill(vehicle[part]);
    vehicle[part] = null;
    showCharge();
    examplePlan = false;
    render();
    add.focus();
  });
  add.addEventListener('click', () => {
    vehicle[part] = create(primaryCurrency());
    const focus = showCharge();
    examplePlan = false;
    render();
    focus.focus();
  });
  return showCharge();
}

function mountVehicleBill(slot, key, bill, defaultName) {
  const focus = mountFixedBill(slot, key, bill.label.trim() || defaultName, bill);
  const nameLabel = $('fixed-named-bill-template').content.querySelector('[data-bill-label="name"]').cloneNode(true);
  const caption = nameLabel.querySelector('[data-named-bill-name-label]');
  const name = nameLabel.querySelector('[data-fixed-bill-name]');
  const heading = slot.querySelector('[data-bill-title]');
  caption.textContent = 'Item name';
  name.id = key + 'Name';
  name.name = name.id;
  name.value = bill.label;
  name.placeholder = defaultName;
  name.setAttribute('aria-label', defaultName + ' item name');
  nameLabel.htmlFor = name.id;
  slot.querySelector('.fixed-bill-controls').prepend(nameLabel);
  heading.classList.add('visually-hidden');
  slot.querySelector('[data-bill-row-name]').hidden = true;
  name.addEventListener('input', () => {
    bill.label = name.value;
    heading.textContent = name.value.trim() || defaultName;
    examplePlan = false;
    render();
  });
  return focus;
}

function mountNamedBill(row, bill, group, number) {
  const key = group.key === 'insurancePolicies' ? 'insurance' + number :
    group.key === 'subscriptions' ? ['fixedServices', 'fixedOther'][number - 1] || 'subscription' + number :
      ['fixedPower', 'fixedHeating'][number - 1] || 'homeBill' + number;
  const type = {insurancePolicies: 'insurancePolicy', subscriptions: 'subscription', homeBills: 'homeBill'}[group.key];
  row.dataset[type] = '';
  const name = row.querySelector('[data-fixed-bill-name]');
  name.dataset[type === 'insurancePolicy' ? 'insuranceName' : type + 'Name'] = '';
  name.id = key + 'Name';
  name.value = bill.label;
  const nameLabel = row.querySelector('[data-named-bill-name-label]');
  nameLabel.textContent = group.label + ' name';
  name.addEventListener('input', () => {
    bill.label = name.value;
    updateFixedEntryTitles(group);
    examplePlan = false;
    render();
  });
  mountFixedBill(row.querySelector('[data-named-bill-slot]'), key, '', bill);
  return name;
}

function updateFixedEntryTitles(group) {
  [...group.list.children].forEach((row, index) => {
    const title = group.label + ' ' + (index + 1);
    row.querySelector(group.titleSelector).textContent = title;
    const name = group.key === 'vehicles' ? '' : row.querySelector('[data-fixed-bill-name]').value.trim();
    const action = 'Remove ' + title.toLowerCase() + (name ? ' (' + name + ')' : '');
    const remove = row.querySelector('[data-remove-entry]');
    remove.setAttribute('aria-label', action);
    remove.title = action;
  });
}

function forgetFixedBill(bill) {
  if (!bill) return;
  issues.delete(billForms.get(bill).amount.id);
  billForms.delete(bill);
}

function mountFixedEntry(group, entry) {
  const row = $(group.template).content.firstElementChild.cloneNode(true);
  const number = ++group.serial;
  const vehicle = group.key === 'vehicles';
  const focus = vehicle ? mountVehicleBills(row, entry, number) : mountNamedBill(row, entry, group, number);
  const remove = row.querySelector(vehicle ? '[data-remove-vehicle]' : '[data-remove-named-bill]');
  if (group.key === 'insurancePolicies') remove.dataset.removeInsurance = '';
  if (group.key === 'homeBills') remove.dataset.removeHomeBill = '';
  if (group.key === 'subscriptions') remove.dataset.removeSubscription = '';
  remove.dataset.removeEntry = '';
  remove.hidden = false;
  if (!vehicle) {
    const controls = row.querySelector('[data-named-bill-slot] .fixed-bill-controls');
    controls.prepend(row.querySelector('[data-named-bill-name-label]').closest('label'));
    controls.append(remove);
  }
  remove.addEventListener('click', () => {
    const entries = plan[group.key];
    entries.splice(entries.indexOf(entry), 1);
    for (const bill of vehicle ? [entry.payment, entry.fee] : [entry]) forgetFixedBill(bill);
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
  for (const group of fixedGroups) {
    group.serial = 0;
    group.list.replaceChildren();
    for (const entry of plan[group.key]) mountFixedEntry(group, entry);
  }
}

function renderFixedExpenses(totals) {
  const show = (bill, monthlyCost) => {
    const {amount, monthly} = billForms.get(bill);
    if (issues.has(amount.id)) monthly.textContent = '—';
    else if (wideCurrencyMedia.matches) monthly.innerHTML = moneyPair(monthlyCost, preciseMoney);
    else monthly.textContent = preciseMoney(monthlyCost, bill.currency);
  };
  plan.subscriptions.forEach((bill, index) => show(bill, totals.subscriptions[index]));
  plan.homeBills.forEach((bill, index) => show(bill, totals.homeBills[index]));
  plan.insurancePolicies.forEach((bill, index) => show(bill, totals.insurancePolicies[index]));
  plan.vehicles.forEach(({payment, fee}, index) => {
    if (payment) show(payment, totals.vehicles[index].payment);
    if (fee) show(fee, totals.vehicles[index].fee);
  });
  const groupAmounts = [
    ['home-utilities-monthly-total', totals.homeBills],
    ['insurance-monthly-total', totals.insurancePolicies],
    ['transport-monthly-total', totals.vehicles.flatMap(({payment, fee}) => [payment ?? 0, fee ?? 0])],
    ['subscriptions-monthly-total', totals.subscriptions],
  ];
  for (const [id, amounts] of groupAmounts) {
    const subtotal = amounts.reduce((total, amount) => total + cents(amount), 0) / 100;
    $(id).innerHTML = moneyPair(subtotal, preciseMoney);
  }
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

function projectedPayoffDate(projection, loan) {
  if (!loan) return 'No loan';
  if (projection.payoff) return dateLabel(projection.payoff);
  return projection.limited ? 'Balance limit reached' : 'Beyond 60 years';
}

function projectedPayoffDetail(projection, loan) {
  if (!loan) return 'Purchase fully covered';
  if (projection.payoff) {
    const method = projection.cashPayoff ? 'Cash payoff after ' : 'Scheduled payoff after ';
    return method + termLabel(projection.payoff.months);
  }
  return projection.limited ? 'Projection stops at the balance limit' : 'Loan open after 60 years';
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
    ['Holiday pay in May', finance.annualBonus],
    ['Total annual income', budget.annualIncome, true],
    ['Average monthly income incl. holiday pay', budget.averageMonthlyIncome],
    ['Regular annual savings excl. holiday pay', budget.annualSalary - budget.expenses * 12],
    ['Available before extra repayment', budget.annualSurplus],
    ['Planned extra repayment', annualExtra],
    [finance.interestSubsidyEnabled ? 'Typical annual cash retained before subsidy' : 'Typical annual cash retained', budget.annualRetained, true],
    ['Gross interest in ' + firstYear.year, firstYear.interest],
    ['TAKS subsidy in ' + firstYear.year, firstYear.interestSubsidy],
    ['Net interest in ' + firstYear.year, firstYear.netInterest, true],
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
  const payoffLabel = projectedPayoffDetail(projection, loan);
  const compareLabel = baseline?.payoff ? 'With regular repayments only, ' + dateLabel(baseline.payoff) : baseline ? 'With regular repayments only, loan still open after 60 years' : '';
  $('loan-summary').innerHTML = [
    metric('Payoff with cash', projectedPayoffDate(projection, loan), payoffLabel, 'payoff-with-cash'),
    metric('Payoff without cash', projectedPayoffDate(scheduled, loan),
      projectedPayoffDetail(scheduled, loan), 'payoff-without-cash'),
    metric(payoff || loan === 0 ? 'Gross interest' : 'Gross interest over 60 years', moneyPair(projection.totalInterest)),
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
  ctx.fillText(primaryCurrency(), margin.left - 8, 14);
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
  const contributionCents = value.savingsPools.reduce((total, pool) => total + cents(pool.contribution), 0);
  const downPayment = contributionCents / 100;
  const savingsCents = value.savingsPools.reduce((total, pool) => total + cents(pool.balance), 0);
  const initialSavings = (savingsCents - contributionCents) / 100;
  const annualSalary = value.incomes.reduce((total, income) => total + income.annualAmount, 0);
  const monthlyExpenses = monthlyLivingExpenseTotals(value.monthlyExpenses);
  const reserves = monthlyLivingExpenseTotals(value.reserves);
  const livingExpenseAmounts = new Map([
    ...value.monthlyExpenses.map((expense, index) => [expense, monthlyExpenses.amounts[index]]),
    ...value.reserves.map((expense, index) => [expense, reserves.amounts[index]]),
  ]);
  const upfrontPurchaseCosts = purchaseCostsTotal(value.purchaseCosts);
  const fixedExpenses = fixedExpenseTotals(value);
  return { ...value, downPayment, initialSavings, upfrontPurchaseCosts, annualSalary, monthlyIncome: annualSalary / 12,
    monthlyVariableExpenses: monthlyExpenses.total, monthlyReserves: reserves.total, livingExpenseAmounts,
    fixedExpenses, staticExpenses: fixedExpenses.staticExpenses };
}

function projectPayoffModes(finance, {stopAtBalanceLimit = false} = {}) {
  const projection = projectLoan(finance, {stopAtBalanceLimit});
  const scheduled = projection.cashPayoff ? projectLoan(finance, {cashSweep: false, stopAtBalanceLimit: true}) : projection;
  return {projection, scheduled};
}

function resultsFor(finance, budget = calculateBudget(finance)) {
  const {projection, scheduled} = projectPayoffModes(finance);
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

function renderMortgageInterest(finance, projection, loan) {
  const status = finance.interestSubsidyEnabled ? 'Subsidy on' : 'Subsidy off';
  const term = !loan ? 'No mortgage balance' : projection.payoff ? 'Through ' + dateLabel(projection.payoff) : 'Over 60 years';
  $('mortgage-interest-period').textContent = status + ' · ' + term + ' · Your rate ' + mortgageRates.format(finance.annualRate) + '%';
  $('mortgage-interest-totals').innerHTML = [
    ['Gross interest', projection.totalInterest, 'gross'],
    ['TAKS subsidy', projection.totalInterestSubsidy, 'subsidy'],
    ['Net interest', projection.totalNetInterest, 'net'],
  ].map(([label, value, key]) =>
    `<div data-interest-total="${key}" data-amount="${value}">${metric(label, moneyPair(value))}</div>`
  ).join('');

  const rates = comparisonRateFields.map(key => finance[key]);
  const preset = mortgageBankPresets.get(finance.mortgageBank);
  $('mortgage-rate-comparison-title').textContent = preset ? preset.name + ' · oil vs green' : 'Oil and green rate scenarios';
  const scenarios = rates.map(annualRate => projectPayoffModes({...finance, annualRate}, {stopAtBalanceLimit: true}));
  const firstYears = scenarios.map(({projection}) => projection.years[0]);
  const horizon = firstYears[0].months === 12 ? String(firstYears[0].year) :
    firstYears[0].year + ' · ' + termLabel(firstYears[0].months);
  const table = [
    ['gross', 'Gross interest', firstYears.map(year => year.interest)],
    ['subsidy', 'TAKS subsidy', firstYears.map(year => year.interestSubsidy)],
    ['net', 'Net interest', firstYears.map(year => year.netInterest)],
  ].map(([key, label, amounts]) => `<tr data-interest-row="${key}"><th scope="row">${label}</th>${
    amounts.map(amount => `<td data-amount="${amount}">${moneyPair(amount)}</td>`).join('')}</tr>`).join('');
  const payoffs = [
    ['with-cash', 'Payoff with cash', 'projection'],
    ['without-cash', 'Payoff without cash', 'scheduled'],
  ].map(([mode, label, resultKey]) =>
    `<tr data-payoff-mode="${mode}"><th scope="row">${label}</th>${
      scenarios.map(scenario => `<td>${projectedPayoffDate(scenario[resultKey], loan)}</td>`).join('')
    }</tr>`
  ).join('');
  $('mortgage-rate-comparison').innerHTML =
    `<caption class="visually-hidden">Oil and green mortgage rates in ${firstYears[0].year}</caption>
      <thead><tr><th scope="col">${horizon}</th><th scope="col">Oil heating <small>${mortgageRates.format(rates[0])}%</small></th>
      <th scope="col">Green heating <small>${mortgageRates.format(rates[1])}%</small></th></tr></thead>
      <tbody>${table}${payoffs}</tbody>`;

  const difference = roundMoney(firstYears[0].netInterest - firstYears[1].netInterest);
  $('mortgage-rate-note').innerHTML = difference ? `${difference > 0 ? 'Green' : 'Oil'} costs
    <strong>${preciseMoney(Math.abs(difference))}</strong> less in net interest in ${firstYears[0].year}.` :
    'Both scenarios have the same net interest in ' + firstYears[0].year + '.';
}

function activeComparisonRate() {
  return plan.greenMortgage ? 'greenMortgageRate' : 'oilMortgageRate';
}

function applyMortgageRate(key, value) {
  plan[key] = value;
  const input = inputFields.get(key);
  input.value = value;
  input.removeAttribute('aria-invalid');
  issues.delete(key);
}

function renderMortgageBank() {
  const preset = mortgageBankPresets.get(plan.mortgageBank);
  const rate = mortgageRates.format(plan.annualRate) + '%';
  const rateType = preset && plan.annualRate === plan[activeComparisonRate()]
    ? (plan.greenMortgage ? 'Green' : 'Standard')
    : 'Custom';
  bankRate.textContent = rate + ' · ' + rateType;
  rateSource.hidden = !preset;
  if (preset) {
    rateSource.href = preset.source;
    rateSource.textContent = 'Bank rate sheet · ' + preset.effective;
  }
}

function showErrors(message) {
  $('errors').textContent = message;
  $('results-error').textContent = message;
  $('save-plan').disabled = Boolean(message);
}

function showEventNotice(element, message = '') {
  clearTimeout(noticeTimers.get(element));
  element.textContent = message;
  if (!message) {
    noticeTimers.delete(element);
    return;
  }
  noticeTimers.set(element, setTimeout(() => {
    element.textContent = '';
    noticeTimers.delete(element);
  }, 3000));
}

function syncSavingsSliders() {
  for (const [pool, {slider, percent}] of savingsRows) {
    const share = pool.balance > 0 ? pool.contribution / pool.balance * 100 : 0;
    slider.value = String(share);
    slider.disabled = pool.balance === 0;
    percent.textContent = percentages.format(Math.round(share * 10) / 10) + '%';
    slider.setAttribute('aria-valuetext', percent.textContent + ' of existing savings');
  }
}

function render(checkedResults) {
  renderMortgageBank();
  const rateError = issues.has('exchangeRate') ? 'Enter an exchange rate greater than zero.' : '';
  for (const notice of exchangeErrors) {
    if (notice.textContent !== rateError) notice.textContent = rateError;
  }
  incomeCalculator.render();
  useMayBonus.disabled = issues.has('annualBonus');
  showEventNotice(mayPaymentStatus);
  try {
    const finance = financesFor(plan);
    $('plan-purchase-summary').innerHTML = summaryMoney(finance.purchasePrice);
    $('plan-savings-summary').innerHTML = summaryMoney(finance.initialSavings);
    $('plan-income-summary').innerHTML = summaryMoney(finance.monthlyIncome);
    $('plan-may-summary').innerHTML = summaryMoney(finance.annualBonus);
    $('plan-reserves-summary').innerHTML = moneyPair(finance.monthlyReserves, preciseMoney);
    $('variable-total').innerHTML = moneyPair(finance.monthlyVariableExpenses, preciseMoney);
    $('down-payment-total').innerHTML = moneyPair(finance.downPayment, preciseMoney);
    $('purchase-costs-total').innerHTML = moneyPair(finance.upfrontPurchaseCosts, preciseMoney);
    $('initial-savings-total').innerHTML = moneyPair(finance.initialSavings);
    incomeTotal.innerHTML = moneyPair(finance.monthlyIncome);
    renderFixedExpenses(finance.fixedExpenses);
    for (const [key, {expense, monthly}] of livingExpenseControls) {
      monthly.hidden = expense.period === 'monthly';
      if (!monthly.hidden) {
        monthly.innerHTML = 'Per month ' + (issues.has(key) ? '—' : moneyPair(finance.livingExpenseAmounts.get(expense), preciseMoney));
      }
    }
    syncSavingsSliders();
    if (issues.size) {
      const contributionIssue = [...savingsRows.values()].some(({contributionKey}) => issues.has(contributionKey));
      showErrors(contributionIssue ?
        'Each contribution must be between zero and its savings balance. Results show the last valid plan.' :
        'Check the highlighted input. Results show the last valid plan.');
      return;
    }
    const budget = checkedResults?.budget ?? calculateBudget(finance);
    $('purchase-cash-after-costs').innerHTML = moneyPair(budget.openingCash, preciseMoney);
    $('plan-living-summary').innerHTML = summaryMoney(budget.livingExpenses);
    const results = checkedResults || resultsFor(finance, budget);
    const {projection} = results;
    showErrors('');
    $('summary-stats').innerHTML = [
      metric('Bank loan', moneyPair(budget.loan), equityPercent.format(budget.equityRate) + '% initial equity'),
      metric('Monthly cash left', moneyPair(budget.monthlySurplus), finance.interestSubsidyEnabled ? 'Before May holiday pay and subsidy' : 'Before May holiday pay', budget.monthlySurplus < 0 ? 'is-negative' : ''),
      metric('Annual cash retained', moneyPair(budget.annualRetained), finance.interestSubsidyEnabled ? 'Typical year before subsidy' : 'Typical year with the planned extra repayment', budget.annualRetained < 0 ? 'is-negative' : ''),
      metric('Quarterly interest', percentages.format(budget.quarterlyRate) + '%', 'On the opening loan balance'),
    ].join('');
    renderBudget(finance, budget);
    renderAnnual(finance, budget, projection);
    renderMortgageInterest(finance, projection, budget.loan);
    renderProjection(results, budget.loan, budget.openingCash);
    const stored = !examplePlan && save(finance);
    $('plan-notice').textContent = examplePlan ? 'Example plan' : stored ? 'Plan saved in this browser' : 'Plan open for this session';
  } catch (error) {
    showErrors(error.message + ' Results show the last valid plan.');
  }
}

function onInput(key, input, unit) {
  const income = incomeRows.get(key);
  const isNumeric = unit !== undefined || numericFields.has(key);
  let value = isNumeric ? input.valueAsNumber : input.value;
  if (unit) {
    for (const peer of Object.values(moneyInputs.get(key))) {
      peer.removeAttribute('aria-invalid');
      clearedMoneyInputs.delete(peer);
    }
    if (input.value === '' && !input.validity.badInput) clearedMoneyInputs.add(input);
    if (Number.isFinite(value) && value >= 0) {
      const scale = income?.period === 'monthly' ? 12 : 1;
      const amount = value * (unit === 'EUR' ? plan.exchangeRate : 1);
      value = roundMoney(amount * scale);
    }
  }
  const savings = savingsAmounts.get(key);
  if (!validField(key, value) || (savings?.property === 'contribution' && value > savings.pool.balance)) {
    issues.set(key, input);
    input.setAttribute('aria-invalid', 'true');
    if (unit) updateMoneyField(key);
  } else {
    issues.delete(key);
    input.removeAttribute('aria-invalid');
    if (income) income.annualAmount = value;
    else if (savings) savings.pool[savings.property] = value;
    else if (livingExpenseControls.has(key)) livingExpenseControls.get(key).expense.amount = value;
    else {
      if (plan.mortgageBank && key === activeComparisonRate() && plan.annualRate === plan[key]) {
        applyMortgageRate('annualRate', value);
      }
      plan[key] = value;
    }
    if (savings?.property === 'balance' && savings.pool.contribution > value) {
      setMoneyAmount(savings.contributionKey, value);
    }
    if (unit) updateMoneyField(key, input);
    if (key === 'exchangeRate') {
      for (const field of moneyInputs.keys()) updateMoneyField(field);
      purchaseCostsEditor.refresh();
    }
    examplePlan = false;
  }
  render();
}

function setMoneyAmount(key, value) {
  const income = incomeRows.get(key);
  const savings = savingsAmounts.get(key);
  if (income) income.annualAmount = value;
  else if (savings) savings.pool[savings.property] = value;
  else plan[key] = value;
  issues.delete(key);
  for (const input of Object.values(moneyInputs.get(key))) {
    input.removeAttribute('aria-invalid');
    clearedMoneyInputs.delete(input);
  }
  updateMoneyField(key);
}

function zeroBlankNumber(input) {
  if (input.value !== '' || input.validity.badInput) return;
  input.value = '0';
  input.dispatchEvent(new Event('input', {bubbles: true}));
}

function finishPlanNumber(key, input, unit) {
  if (input.value !== '' || input.validity.badInput || (unit && !clearedMoneyInputs.has(input))) return;
  if (!positiveFields.has(key)) {
    zeroBlankNumber(input);
    return;
  }
  issues.delete(key);
  clearedMoneyInputs.delete(input);
  input.removeAttribute('aria-invalid');
  if (unit) updateMoneyField(key);
  else input.value = String(plan[key]);
  render();
}

function applyCalculatedIncome(key, annualNet) {
  if ([...issues.keys()].some(field => field !== key)) {
    throw new Error('Check the highlighted fields in Your plan before applying this income.');
  }
  const income = incomeRows.get(key);
  if (!income) throw new Error('Choose an income in Your plan.');
  const incomes = plan.incomes.map(entry => entry === income ? {...entry, annualAmount: annualNet} : entry);
  const checked = resultsFor(financesFor({...plan, incomes}));
  setMoneyAmount(key, annualNet);
  examplePlan = false;
  render(checked);
}

function setPlan(next, nextCurrency = currency, taxSnapshot = null) {
  plan = next;
  currency = nextCurrency;
  examplePlan = false;
  issues.clear();
  syncIncomeInputs();
  syncSavingsInputs();
  syncLivingExpenseInputs();
  syncInputs();
  syncFixedExpenseInputs();
  purchaseCostsEditor.sync();
  if (taxSnapshot) incomeCalculator.loadSnapshot(taxSnapshot);
  else incomeCalculator.syncIncomes({persist: false});
}

function downloadPlan() {
  let incomeDrafts;
  try {
    incomeDrafts = incomeCalculator.snapshot();
  } catch (error) {
    showEventNotice(fileNotice, error.message);
    return;
  }
  const snapshot = {
    schemaVersion: planSchemaVersion,
    currency,
    plan,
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
  showEventNotice(fileNotice, 'Download started for loan-plan.json.');
}

async function loadPlanFile(file) {
  const request = ++fileRequest;
  showEventNotice(fileNotice);
  try {
    const snapshot = JSON.parse(await file.text());
    if (!Number.isInteger(snapshot?.schemaVersion) || snapshot.schemaVersion < 1 || snapshot.schemaVersion > planSchemaVersion ||
        !['DKK', 'EUR'].includes(snapshot.currency) ||
        !snapshot.plan || typeof snapshot.plan !== 'object') {
      throw new Error('Choose a JSON plan saved by this calculator.');
    }
    const next = cleanPlan(snapshot.plan, snapshot.schemaVersion);
    if (!next) throw new Error('Check the saved dates, amounts, incomes, currencies, frequencies and purchase costs.');
    const hasIncomeDrafts = snapshot.schemaVersion >= 6;
    const incomeDrafts = hasIncomeDrafts ? parseIncomeCalculatorSnapshot(snapshot.incomeCalculator, getIncomeIds(next)) : null;
    if (hasIncomeDrafts && !incomeDrafts) throw new Error('Check the Income Tax drafts in the JSON file.');
    const checked = resultsFor(financesFor(next));
    if (request !== fileRequest) return;
    setPlan(next, snapshot.currency, incomeDrafts);
    render(checked);
    showEventNotice(fileNotice, hasIncomeDrafts ? 'Plan and Income Tax drafts loaded from JSON.' : 'Plan loaded from JSON.');
  } catch (error) {
    if (request !== fileRequest) return;
    showEventNotice(fileNotice, error instanceof SyntaxError ? 'Could not read the JSON plan.' : error.message);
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
  updateThemeToggle();
  drawChart();
}

function isDarkTheme() {
  return themeSelect.value === 'dark' || (themeSelect.value === 'system' && systemDarkMedia.matches);
}

function updateThemeToggle() {
  const dark = isDarkTheme();
  const action = dark ? 'Switch to light mode' : 'Switch to dark mode';
  themeToggle.setAttribute('aria-label', action);
  themeToggle.title = action;
  $('theme-toggle-sun').hidden = !dark;
  $('theme-toggle-moon').hidden = dark;
}

function saveTheme(mode) {
  applyTheme(mode);
  try {
    localStorage.setItem(themeStorageKey, themeSelect.value);
  } catch {
    // The selected appearance remains active for this session.
  }
}

function refreshCurrencyView() {
  syncCurrency();
  purchaseCostsEditor.refresh();
  render();
}

$('plan').addEventListener('submit', event => event.preventDefault());
mortgageBank.append(...[...mortgageBankPresets].map(([key, preset]) => new Option(preset.name, key)));
mortgageBank.addEventListener('change', () => {
  plan.mortgageBank = mortgageBank.value;
  const preset = mortgageBankPresets.get(plan.mortgageBank);
  if (preset) {
    comparisonRateFields.forEach((key, index) => applyMortgageRate(key, preset.rates[index]));
    applyMortgageRate('annualRate', plan[activeComparisonRate()]);
  }
  examplePlan = false;
  render();
});
greenMortgage.addEventListener('change', () => {
  plan.greenMortgage = greenMortgage.checked;
  applyMortgageRate('annualRate', plan[activeComparisonRate()]);
  examplePlan = false;
  render();
});
subsidyToggle.addEventListener('change', () => {
  plan.interestSubsidyEnabled = subsidyToggle.checked;
  examplePlan = false;
  render();
});
$('plan').addEventListener('invalid', ({target}) => {
  for (let section = target.closest('details'); section; section = section.parentElement.closest('details')) {
    section.open = true;
  }
}, true);
for (const [key, input] of inputFields) {
  input.addEventListener(input.tagName === 'SELECT' ? 'change' : 'input', () => onInput(key, input));
  if (numericFields.has(key)) input.addEventListener('blur', () => finishPlanNumber(key, input));
}
for (const [key, pair] of moneyInputs) bindMoneyInputs(key, pair);
for (const group of livingExpenseGroups) {
  group.add.addEventListener('click', () => {
    const expense = {label: '', amount: 0, period: 'monthly'};
    plan[group.key].push(expense);
    const name = mountLivingExpense(group, expense);
    updateLivingExpenseTotalInputs(group);
    syncCurrency();
    examplePlan = false;
    render();
    name.focus();
  });
}
$('add-plan-income').addEventListener('click', () => addPlanIncome());
addSavings.addEventListener('click', addSavingsPool);
useMayBonus.addEventListener('click', () => {
  if (useMayBonus.disabled) return;
  setMoneyAmount('annualExtra', plan.annualBonus);
  examplePlan = false;
  render();
  showEventNotice(mayPaymentStatus, 'Extra mortgage payment set to ' + preciseMoney(plan.annualExtra) + '.');
});
currencySelect.addEventListener('change', () => {
  currency = currencySelect.value;
  rememberMobileCurrency();
  refreshCurrencyView();
});
for (const check of Object.values(currencyChecks)) {
  check.addEventListener('change', () => {
    const selected = currencyUnits.filter(unit => currencyChecks[unit].checked);
    if (selected.length) {
      wideCurrencies = selected;
      try {
        localStorage.setItem(currencyColumnsKey, JSON.stringify(wideCurrencies));
      } catch {
        // Keep the selected currencies for this session.
      }
    }
    refreshCurrencyView();
  });
}
wideCurrencyMedia.addEventListener('change', refreshCurrencyView);
for (const group of fixedGroups) {
  group.add.addEventListener('click', () => {
    const entry = group.create(primaryCurrency());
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
function closeMenuAndFocus(menu) {
  menu.open = false;
  menu.querySelector('summary').focus();
}

for (const menu of menus) {
  menu.addEventListener('focusout', event => {
    if (event.relatedTarget && !menu.contains(event.relatedTarget)) menu.open = false;
  });
}
document.addEventListener('click', event => {
  for (const menu of menus) {
    if (menu.open && !menu.contains(event.target)) menu.open = false;
  }
});
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape') return;
  const menu = menus.find(item => item.open);
  if (!menu) return;
  event.preventDefault();
  closeMenuAndFocus(menu);
});
$('reset-plan').addEventListener('click', () => {
  closeMenuAndFocus(fileMenu);
  fileRequest++;
  setPlan(example());
  examplePlan = true;
  let cleared = incomeCalculator.resetDrafts();
  rememberMobileCurrency();
  try {
    localStorage.removeItem(storageKey);
  } catch {
    cleared = false;
  }
  render();
  selectTab(0, {updateURL: true});
  showEventNotice(fileNotice, cleared ? 'Reset to example. Saved plan cleared.' : 'Reset to example. Browser storage was unavailable.');
});
$('save-plan').addEventListener('click', () => {
  closeMenuAndFocus(fileMenu);
  downloadPlan();
});
$('load-plan').addEventListener('click', () => {
  closeMenuAndFocus(fileMenu);
  $('plan-file').click();
});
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
themeSelect.addEventListener('change', () => saveTheme(themeSelect.value));
themeToggle.addEventListener('click', () => saveTheme(isDarkTheme() ? 'light' : 'dark'));
systemDarkMedia.addEventListener('change', () => {
  if (themeSelect.value !== 'system') return;
  updateThemeToggle();
  drawChart();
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
  getIncomeIds,
  onAddIncome: () => addPlanIncome(true),
  onRemoveIncome: key => removePlanIncome(key, true),
  outputCurrencies,
  deductionMoney: (amount, unit) => deductionFormats[unit].format(displayedValue(amount, unit)),
  showEventNotice,
  zeroBlankNumber,
});
const purchaseCostsEditor = createPurchaseCostsEditor({
  getCosts: () => plan.purchaseCosts,
  getCurrency: primaryCurrency,
  getInputCurrencies: inputCurrencies,
  getShowConvertedAmount: () => !wideCurrencyMedia.matches,
  toDkk: (amount, unit) => amount * (unit === 'EUR' ? plan.exchangeRate : 1),
  fromDkk: displayedValue,
  formatMoney: preciseMoney,
  issues,
  onChange() {
    examplePlan = false;
    render();
  },
});
syncIncomeInputs();
syncSavingsInputs();
syncLivingExpenseInputs();
syncInputs();
syncFixedExpenseInputs();
purchaseCostsEditor.sync();
render();
showLocationTab();
