import { calculateTakeHome, MUNICIPALITIES_2026, PAYROLL_AGE_GROUPS } from './income-tax.js';

const legacyStorageKey = 'local-loan-calculator.income-drafts.v1';
const storageKey = 'local-loan-calculator.income-drafts.v2';
const fieldIds = {
  incomeWithoutBenefits: 'tax-income-without',
  incomeWithBenefits: 'tax-income-with',
  childrenUnder7: 'tax-children-under-7',
  children7to17: 'tax-children-7-to-17',
  employeePensionRate: 'tax-employee-pension-rate',
  adjustmentRate: 'tax-adjustment-rate',
};
const grossFields = ['incomeWithoutBenefits', 'incomeWithBenefits'];
const rateFields = ['employeePensionRate', 'adjustmentRate'];
const incomeLabels = { incomeOne: 'Income 1', incomeTwo: 'Income 2' };
const decimal = new Intl.NumberFormat('en-GB', {maximumFractionDigits: 2});
const roundCents = amount => Math.round(amount * 100) / 100;
const percent = rate => decimal.format(rate) + '%';

function municipalityFor(key) {
  return typeof key === 'string' && Object.hasOwn(MUNICIPALITIES_2026, key) ? MUNICIPALITIES_2026[key] : null;
}

function newDraft(adjustmentRate) {
  return {
    period: 'yearly', incomeWithoutBenefits: 0, incomeWithBenefits: 0,
    municipality: '', churchMember: false, churchParish: '',
    childrenUnder7: 0, children7to17: 0, ageGroup: '', employeePensionRate: 0, adjustmentRate,
  };
}

function validDraftAmount(key, amount) {
  return Number.isFinite(amount) && amount >= 0 && (!rateFields.includes(key) || amount <= 100);
}

function validAgeGroup(value) {
  return typeof value === 'string' && Object.hasOwn(PAYROLL_AGE_GROUPS, value);
}

function validParish(local, value) {
  return value === '' || Boolean(local && (value === 'standard' || local.parishes.some(({id}) => id === value)));
}

export function parseIncomeCalculatorSnapshot(snapshot) {
  const active = snapshot?.active;
  if (typeof active !== 'string' || !Object.hasOwn(incomeLabels, active)) return null;
  const drafts = {};
  const draftKeys = Object.keys(newDraft(0));
  for (const key of Object.keys(incomeLabels)) {
    const draft = snapshot.drafts?.[key];
    if (!draft || !['monthly', 'yearly'].includes(draft.period) ||
        typeof draft.churchMember !== 'boolean' ||
        !Object.keys(fieldIds).every(field => validDraftAmount(field, draft[field]))) return null;
    const local = municipalityFor(draft.municipality);
    if ((draft.municipality !== '' && !local) || !validParish(local, draft.churchParish) ||
        (draft.ageGroup !== '' && !validAgeGroup(draft.ageGroup))) return null;
    drafts[key] = Object.fromEntries(draftKeys.map(field => [field, draft[field]]));
  }
  return {drafts, active};
}

function readSavedDrafts(key) {
  try {
    return JSON.parse(localStorage.getItem(key) || 'null');
  } catch {
    return null;
  }
}

function restoreDrafts() {
  const drafts = {incomeOne: newDraft(12.5), incomeTwo: newDraft(1.5)};
  const current = readSavedDrafts(storageKey);
  const saved = current || readSavedDrafts(legacyStorageKey);
  for (const [key, draft] of Object.entries(drafts)) {
    const candidate = saved?.drafts?.[key];
    if (!candidate) continue;
    if (['monthly', 'yearly'].includes(candidate.period)) draft.period = candidate.period;
    for (const input of Object.keys(fieldIds)) {
      const amount = candidate[input];
      if (validDraftAmount(input, amount)) {
        draft[input] = amount;
      }
    }
    if (current) {
      const local = municipalityFor(candidate.municipality);
      if (local) {
        draft.municipality = candidate.municipality;
        if (validParish(local, candidate.churchParish)) {
          draft.churchParish = candidate.churchParish;
        }
      }
      draft.churchMember = candidate.churchMember === true;
      if (validAgeGroup(candidate.ageGroup)) {
        draft.ageGroup = candidate.ageGroup;
      }
    }
  }
  const active = typeof saved?.active === 'string' && Object.hasOwn(drafts, saved.active) ? saved.active : 'incomeOne';
  return {drafts, active};
}

export function createIncomeCalculator({moneyPair, preciseMoney, detailList, applyIncome, getCurrency, deductionMoney}) {
  const byId = id => document.getElementById(id);
  const form = byId('income-calculator-form');
  const person = byId('tax-person');
  const period = byId('tax-period');
  const municipality = byId('tax-municipality');
  const church = byId('tax-church-member');
  const parish = byId('tax-church-parish');
  const parishField = byId('tax-parish-field');
  const localRates = byId('tax-local-rates');
  const payrollAge = byId('tax-payroll-age');
  const monthly = byId('tax-monthly-net');
  const annual = byId('tax-annual-net');
  const effective = byId('tax-effective-rate');
  const breakdownSection = byId('tax-breakdown-section');
  const breakdown = byId('tax-breakdown');
  const summaries = {
    gross: byId('tax-gross-summary'),
    grossPeriod: byId('tax-gross-period-summary'),
    local: byId('tax-local-summary'),
    children: byId('tax-children-summary'),
    payroll: byId('tax-payroll-summary'),
    holiday: byId('tax-holiday-summary'),
  };
  const errors = byId('tax-errors');
  const status = byId('tax-status');
  const apply = byId('apply-tax-income');
  const fields = Object.entries(fieldIds).map(([key, id]) => [key, byId(id)]);
  const fieldKeys = new Map(fields.map(([key, input]) => [input, key]));
  const invalid = new Set();
  const restored = restoreDrafts();
  let drafts = restored.drafts;
  let result = null;
  let parishMunicipality;
  municipality.append(...Object.entries(MUNICIPALITIES_2026).map(([key, local]) => new Option(local.name, key)));
  payrollAge.append(...Object.entries(PAYROLL_AGE_GROUPS).map(([key, name]) => new Option(name, key)));
  person.value = restored.active;

  function saveDrafts() {
    try {
      localStorage.setItem(storageKey, JSON.stringify({drafts, active: person.value}));
    } catch {
      // Keep the current drafts available for this session.
    }
  }

  function snapshot() {
    if (invalid.size) throw new Error('Check the highlighted fields in Income Tax before saving JSON.');
    return {
      drafts: Object.fromEntries(Object.entries(drafts).map(([key, draft]) => [key, {...draft}])),
      active: person.value,
    };
  }

  function loadSnapshot(next) {
    drafts = next.drafts;
    person.value = next.active;
    status.textContent = '';
    showDraft();
    saveDrafts();
  }

  function showField(key, input) {
    const draft = drafts[person.value];
    const scale = grossFields.includes(key) && draft.period === 'monthly' ? 12 : 1;
    input.value = scale === 1 ? draft[key] : roundCents(draft[key] / scale);
  }

  function showLocalFields(draft) {
    municipality.value = draft.municipality;
    church.checked = draft.churchMember;
    const local = municipalityFor(draft.municipality);
    const showParish = draft.churchMember && Boolean(local?.parishes.length);
    parishField.hidden = !showParish;
    parish.disabled = !showParish;
    if (parishMunicipality !== draft.municipality) {
      parish.replaceChildren(new Option('Select a parish group', ''));
      if (local?.parishes.length) {
        parish.append(...local.parishes.map(({name, id, rate}) => new Option(name + ' · ' + percent(rate), id)),
          new Option('Other parishes · ' + percent(local.churchRate), 'standard'));
      }
      parishMunicipality = draft.municipality;
    }
    parish.value = draft.churchParish;
  }

  function showDraft() {
    invalid.clear();
    const draft = drafts[person.value];
    period.value = draft.period;
    payrollAge.value = draft.ageGroup;
    showLocalFields(draft);
    for (const [key, input] of fields) {
      input.removeAttribute('aria-invalid');
      showField(key, input);
    }
  }

  function renderInputSummaries(draft, local) {
    const isMonthly = draft.period === 'monthly';
    const gross = (draft.incomeWithoutBenefits + draft.incomeWithBenefits) / (isMonthly ? 12 : 1);
    const shares = draft.childrenUnder7 + draft.children7to17;
    summaries.gross.textContent = preciseMoney(gross, 'DKK');
    summaries.grossPeriod.textContent = isMonthly ? 'Per month' : 'Per year';
    summaries.local.textContent = local?.name ?? 'Choose municipality';
    summaries.children.textContent = decimal.format(shares) + (shares === 1 ? ' share' : ' shares');
    summaries.payroll.textContent = draft.ageGroup ? percent(draft.employeePensionRate) + ' pension' : 'Choose age band';
    summaries.holiday.textContent = percent(draft.adjustmentRate);
  }

  function deductionRow(label, annualAmount, {shortLabel, emphasis} = {}) {
    const style = emphasis ? ' class="tax-breakdown-' + emphasis + '"' : '';
    const heading = shortLabel
      ? `<th scope="row" aria-label="${label}"><span class="tax-label-full">${label}</span><span class="tax-label-short">${shortLabel}</span></th>`
      : `<th scope="row">${label}</th>`;
    return `<tr${style}>${heading}<td>${moneyPair(annualAmount / 12, deductionMoney)}</td><td>${moneyPair(annualAmount, deductionMoney)}</td></tr>`;
  }

  function renderBreakdown(values) {
    const currency = getCurrency();
    const units = currency + ' · ' + (currency === 'DKK' ? 'EUR' : 'DKK');
    const annualFigures = [
      ['Gross A-income', values.gross],
      ['Taxable pay after employee pension', values.taxablePay],
      ['After tax and payroll deductions', values.netBeforeAdjustment],
    ];
    if (values.pensionMinimum > 0) {
      annualFigures.push(['Combined pension minimum on entered pay (reference)', values.pensionMinimum]);
    }
    if (values.stateChildCredit || values.municipalChildCredit) {
      annualFigures.push(['National child tax credit', values.stateChildCredit],
        ['Municipal child tax credit', values.municipalChildCredit]);
    }
    if (values.childCreditRefund > 0) {
      annualFigures.push(['Estimated child-credit refund next year', values.childCreditRefund]);
    }
    breakdown.innerHTML = `
      <table class="tax-breakdown-table" aria-describedby="tax-breakdown-average">
        <caption class="visually-hidden">Tax and payroll breakdown</caption>
        <colgroup><col class="tax-breakdown-label-column"><col><col class="tax-breakdown-year-column"></colgroup>
        <thead>
          <tr>
            <th scope="col">Deduction</th>
            <th scope="col">Monthly<span class="tax-breakdown-units">${units}</span></th>
            <th scope="col">Yearly<span class="tax-breakdown-units">${units}</span></th>
          </tr>
        </thead>
        <tbody>
          <tr class="tax-breakdown-heading"><th scope="rowgroup" colspan="3">Income tax</th></tr>
          ${deductionRow('National tax after child credit', values.stateTax, {shortLabel: 'National tax'})}
          ${deductionRow('Municipal tax after child credit', values.municipalTax, {shortLabel: 'Municipal tax'})}
          ${deductionRow('Church tax', values.churchTax)}
          ${deductionRow('Total income tax', values.incomeTaxTotal, {emphasis: 'subtotal'})}
        </tbody>
        <tbody>
          <tr class="tax-breakdown-heading"><th scope="rowgroup" colspan="3">Payroll deductions</th></tr>
          ${deductionRow('Unemployment insurance (ALS)', values.als, {shortLabel: 'ALS'})}
          ${deductionRow('Health insurance (Heilsutrygd)', values.healthInsurance, {shortLabel: 'Health insurance'})}
          ${deductionRow('Parental benefit fund (Barsilsskipan)', values.parentalBenefits, {shortLabel: 'Parental benefits'})}
          ${deductionRow('Broadcasting fee (Kringvarpsgjald)', values.broadcasting, {shortLabel: 'Broadcast fee'})}
          ${deductionRow('Labour market pension (AMEG)', values.labourMarketPension, {shortLabel: 'AMEG'})}
          ${deductionRow('Employee pension from pay', values.employeePension, {shortLabel: 'Employee pension'})}
          ${deductionRow('Total payroll deductions', values.payrollTotal, {shortLabel: 'Payroll total', emphasis: 'subtotal'})}
        </tbody>
        <tfoot>
          ${deductionRow('Total tax and payroll deductions', values.totalDeductions, {shortLabel: 'Total deducted', emphasis: 'total'})}
          ${deductionRow('Holiday-pay adjustment', values.adjustment, {shortLabel: 'Holiday pay', emphasis: 'adjustment'})}
        </tfoot>
      </table>
      <p id="tax-breakdown-average" class="field-hint tax-breakdown-note">Monthly amounts are averages.</p>
      <section class="tax-annual-reference">
        <h4>Annual figures</h4>
        ${detailList(annualFigures, preciseMoney)}
      </section>`;
  }

  function render() {
    result = null;
    const draft = drafts[person.value];
    const local = municipalityFor(draft.municipality);
    renderInputSummaries(draft, local);
    errors.textContent = '';
    if (invalid.size) {
      errors.textContent = 'Enter amounts of zero or more and rates from 0% to 100%.';
    } else if (!local) {
      errors.textContent = 'Choose a municipality to calculate take-home pay.';
    } else if (!parishField.hidden && !draft.churchParish) {
      errors.textContent = 'Choose a parish group to apply the church tax rate.';
    } else if (!draft.ageGroup) {
      errors.textContent = 'Choose a payroll age group to calculate the applicable deductions.';
    } else {
      try {
        result = calculateTakeHome(draft);
      } catch (error) {
        errors.textContent = error.message;
      }
    }
    localRates.textContent = local ? 'Municipal tax ' + percent(local.municipalRate) +
      (result ? ' · Church tax ' + percent(result.churchRate) : '') : '';
    apply.textContent = 'Use for ' + incomeLabels[person.value];
    apply.disabled = !result || result.annualNet < 0;
    breakdownSection.hidden = !result;
    if (!result) {
      monthly.textContent = '—';
      annual.textContent = '—';
      effective.textContent = '—';
      breakdown.replaceChildren();
      return;
    }
    if (result.annualNet < 0) errors.textContent = 'Your plan requires a take-home income of zero or more.';
    monthly.innerHTML = moneyPair(result.monthlyNet, preciseMoney);
    annual.innerHTML = moneyPair(result.annualNet, preciseMoney);
    effective.textContent = result.effectiveTaxRate === null ? '—' : percent(result.effectiveTaxRate);
    renderBreakdown(result);
  }

  form.addEventListener('submit', event => event.preventDefault());
  form.addEventListener('invalid', ({target}) => {
    const section = target.closest('details');
    if (section) section.open = true;
  }, true);
  form.addEventListener('input', event => {
    const input = event.target;
    const draft = drafts[person.value];
    if (input === person) {
      showDraft();
    } else if (input === period) {
      draft.period = period.value;
      for (const [key, amountInput] of fields) {
        if (grossFields.includes(key) && !invalid.has(amountInput)) showField(key, amountInput);
      }
    } else if (input === municipality) {
      draft.municipality = municipality.value;
      draft.churchParish = '';
      showLocalFields(draft);
    } else if (input === church) {
      draft.churchMember = church.checked;
      showLocalFields(draft);
    } else if (input === parish) {
      draft.churchParish = parish.value;
    } else if (input === payrollAge) {
      draft.ageGroup = payrollAge.value;
    } else {
      const key = fieldKeys.get(input);
      if (!key) return;
      const scale = grossFields.includes(key) && period.value === 'monthly' ? 12 : 1;
      const value = input.valueAsNumber * scale;
      if (!Number.isFinite(value) || !input.validity.valid) {
        invalid.add(input);
        input.setAttribute('aria-invalid', 'true');
      } else {
        invalid.delete(input);
        input.removeAttribute('aria-invalid');
        draft[key] = value;
      }
    }
    status.textContent = '';
    saveDrafts();
    render();
  });
  apply.addEventListener('click', () => {
    if (apply.disabled) return;
    status.textContent = '';
    try {
      const amount = roundCents(result.annualNet);
      applyIncome(person.value, amount);
      status.textContent = 'Applied ' + preciseMoney(amount, 'DKK') + ' per year to ' + incomeLabels[person.value] + '.';
    } catch (error) {
      errors.textContent = error.message;
    }
  });
  showDraft();
  return {render, snapshot, loadSnapshot};
}
