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
const legacyIncomeIds = ['incomeOne', 'incomeTwo'];
const legacyAdjustmentRates = new Map([['incomeOne', 12.5], ['incomeTwo', 1.5]]);
const decimal = new Intl.NumberFormat('en-GB', {maximumFractionDigits: 2});
const roundCents = amount => Math.round(amount * 100) / 100;
const percent = rate => decimal.format(rate) + '%';

function municipalityFor(key) {
  return typeof key === 'string' && Object.hasOwn(MUNICIPALITIES_2026, key) ? MUNICIPALITIES_2026[key] : null;
}

function newDraft(incomeId) {
  return {
    period: 'yearly', incomeWithoutBenefits: 0, incomeWithBenefits: 0,
    municipality: '', churchMember: false, churchParish: '',
    childrenUnder7: 0, children7to17: 0, ageGroup: '', employeePensionRate: 0,
    adjustmentRate: legacyAdjustmentRates.get(incomeId) ?? 0,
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

export function parseIncomeCalculatorSnapshot(snapshot, ids = legacyIncomeIds) {
  const active = snapshot?.active;
  if (!ids.length) {
    const drafts = snapshot?.drafts;
    return active === null && drafts && typeof drafts === 'object' && !Array.isArray(drafts) && !Object.keys(drafts).length
      ? {drafts: {}, active: null} : null;
  }
  if (typeof active !== 'string' || !ids.includes(active)) return null;
  const drafts = new Map();
  const draftKeys = Object.keys(newDraft());
  for (const key of ids) {
    const draft = snapshot.drafts?.[key];
    if (!draft || !['monthly', 'yearly'].includes(draft.period) ||
        typeof draft.churchMember !== 'boolean' ||
        !Object.keys(fieldIds).every(field => validDraftAmount(field, draft[field]))) return null;
    const local = municipalityFor(draft.municipality);
    if ((draft.municipality !== '' && !local) || !validParish(local, draft.churchParish) ||
        (draft.ageGroup !== '' && !validAgeGroup(draft.ageGroup))) return null;
    drafts.set(key, Object.fromEntries(draftKeys.map(field => [field, draft[field]])));
  }
  return {drafts: Object.fromEntries(drafts), active};
}

function readSavedDrafts(key) {
  try {
    return JSON.parse(localStorage.getItem(key) || 'null');
  } catch {
    return null;
  }
}

function restoreDrafts(ids) {
  const drafts = new Map();
  const current = readSavedDrafts(storageKey);
  const saved = current || readSavedDrafts(legacyStorageKey);
  // Keep drafts for profiles that a plan-only import has hidden.
  for (const key of new Set([...ids, ...Object.keys(saved?.drafts ?? {})])) {
    const draft = newDraft(key);
    drafts.set(key, draft);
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
  const active = ids.includes(saved?.active) ? saved.active : (ids[0] ?? null);
  return {drafts, active};
}

export function createIncomeCalculator({
  moneyPair, preciseMoney, detailList, applyIncome, outputCurrencies, deductionMoney, showEventNotice, zeroBlankNumber,
  getIncomeIds, onAddIncome, onRemoveIncome,
}) {
  const byId = id => document.getElementById(id);
  const form = byId('income-calculator-form');
  const incomeTabs = byId('tax-income-tabs');
  const addIncome = byId('tax-add-income');
  const incomePanel = byId('tax-income-person-panel');
  const removeIncome = document.createElement('button');
  removeIncome.id = 'tax-delete-income';
  removeIncome.className = 'text-button';
  removeIncome.type = 'button';
  removeIncome.textContent = 'Delete Income';
  addIncome.after(removeIncome);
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
  const tabButtons = new Map();
  const restored = restoreDrafts(getIncomeIds());
  let drafts = restored.drafts;
  let incomeIds = [];
  let activeIncome;
  let result = null;
  let parishMunicipality;
  municipality.append(...Object.entries(MUNICIPALITIES_2026).map(([key, local]) => new Option(local.name, key)));
  payrollAge.append(...Object.entries(PAYROLL_AGE_GROUPS).map(([key, name]) => new Option(name, key)));

  function saveDrafts() {
    try {
      localStorage.setItem(storageKey, JSON.stringify({drafts: Object.fromEntries(drafts), active: activeIncome}));
    } catch {
      // Keep the current drafts available for this session.
    }
  }

  function snapshot() {
    if (invalid.size) throw new Error('Check the highlighted fields in Income Tax before saving JSON.');
    return {
      drafts: Object.fromEntries(incomeIds.map(id => [id, {...drafts.get(id)}])),
      active: activeIncome,
    };
  }

  function loadSnapshot(next) {
    drafts = new Map(Object.entries(next.drafts));
    activeIncome = undefined;
    syncIncomes({active: next.active});
  }

  function resetDrafts() {
    let cleared = true;
    for (const key of [storageKey, legacyStorageKey]) {
      try {
        localStorage.removeItem(key);
      } catch {
        cleared = false;
      }
    }
    drafts = new Map();
    activeIncome = undefined;
    syncIncomes({persist: false});
    return cleared;
  }

  function selectIncome(id, {focus = false, persist = true} = {}) {
    const changed = activeIncome !== id;
    activeIncome = id;
    for (const [tabId, button] of tabButtons) {
      button.setAttribute('aria-selected', String(tabId === id));
      button.tabIndex = tabId === id ? 0 : -1;
    }
    const selected = tabButtons.get(id);
    incomeTabs.hidden = !selected;
    incomePanel.hidden = !selected;
    removeIncome.hidden = !selected;
    if (selected) {
      incomePanel.setAttribute('aria-labelledby', selected.id);
      removeIncome.setAttribute('aria-label', 'Delete ' + selected.textContent);
    } else {
      incomePanel.removeAttribute('aria-labelledby');
    }
    if (changed) {
      showEventNotice(status);
      showDraft();
    }
    if (persist) saveDrafts();
    render();
    if (focus) (selected ?? addIncome).focus();
  }

  function mountIncomeTab(id, index) {
    const button = document.createElement('button');
    button.type = 'button';
    button.id = 'tax-tab-' + id;
    button.dataset.incomeId = id;
    button.setAttribute('role', 'tab');
    button.setAttribute('aria-controls', incomePanel.id);
    button.textContent = 'Income ' + (index + 1);
    button.addEventListener('click', () => selectIncome(id, {focus: true}));
    button.addEventListener('keydown', event => {
      const last = incomeIds.length - 1;
      const positions = {
        ArrowLeft: index === 0 ? last : index - 1,
        ArrowRight: index === last ? 0 : index + 1,
        Home: 0,
        End: last,
      };
      if (!Object.hasOwn(positions, event.key)) return;
      event.preventDefault();
      selectIncome(incomeIds[positions[event.key]], {focus: true});
    });
    tabButtons.set(id, button);
    return button;
  }

  function syncIncomes({removed, active = activeIncome, focus = false, persist = true} = {}) {
    const ids = [...getIncomeIds()];
    if (removed !== undefined) drafts.delete(removed);
    for (const id of ids) {
      if (!drafts.has(id)) drafts.set(id, newDraft(id));
    }
    const changed = ids.length !== incomeIds.length || ids.some((id, index) => id !== incomeIds[index]);
    if (changed) {
      incomeIds = ids;
      tabButtons.clear();
      incomeTabs.replaceChildren(...incomeIds.map(mountIncomeTab));
    }
    selectIncome(incomeIds.includes(active) ? active : (incomeIds[0] ?? null), {focus, persist});
  }

  function showField(key, input, draft = drafts.get(activeIncome)) {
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
    const draft = drafts.get(activeIncome) ?? newDraft();
    period.value = draft.period;
    payrollAge.value = draft.ageGroup;
    showLocalFields(draft);
    for (const [key, input] of fields) {
      input.removeAttribute('aria-invalid');
      showField(key, input, draft);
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
    const units = outputCurrencies().join(' · ');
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

  function clearResult() {
    monthly.textContent = '—';
    annual.textContent = '—';
    effective.textContent = '—';
    breakdown.replaceChildren();
  }

  function render() {
    result = null;
    errors.textContent = '';
    const draft = drafts.get(activeIncome);
    if (!draft) {
      localRates.textContent = '';
      apply.disabled = true;
      breakdownSection.hidden = true;
      clearResult();
      return;
    }
    const local = municipalityFor(draft.municipality);
    renderInputSummaries(draft, local);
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
    apply.textContent = 'Use for ' + tabButtons.get(activeIncome).textContent;
    apply.disabled = !result || result.annualNet < 0;
    breakdownSection.hidden = !result;
    if (!result) {
      clearResult();
      return;
    }
    if (result.annualNet < 0) errors.textContent = 'Your plan requires a take-home income of zero or more.';
    monthly.innerHTML = moneyPair(result.monthlyNet, preciseMoney);
    annual.innerHTML = moneyPair(result.annualNet, preciseMoney);
    effective.textContent = result.effectiveTaxRate === null ? '—' : percent(result.effectiveTaxRate);
    renderBreakdown(result);
  }

  form.addEventListener('submit', event => event.preventDefault());
  form.addEventListener('focusout', ({target}) => {
    if (fieldKeys.has(target)) zeroBlankNumber(target);
  });
  form.addEventListener('invalid', ({target}) => {
    const section = target.closest('details');
    if (section) section.open = true;
  }, true);
  form.addEventListener('input', event => {
    const input = event.target;
    const draft = drafts.get(activeIncome);
    if (!draft) return;
    if (input === period) {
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
    showEventNotice(status);
    saveDrafts();
    render();
  });
  addIncome.addEventListener('click', onAddIncome);
  removeIncome.addEventListener('click', () => {
    if (activeIncome !== null) onRemoveIncome(activeIncome);
  });
  apply.addEventListener('click', () => {
    if (apply.disabled) return;
    showEventNotice(status);
    try {
      const amount = roundCents(result.annualNet);
      applyIncome(activeIncome, amount);
      showEventNotice(status, 'Applied ' + preciseMoney(amount, 'DKK') + ' per year to ' + tabButtons.get(activeIncome).textContent + '.');
    } catch (error) {
      errors.textContent = error.message;
    }
  });
  syncIncomes({active: restored.active, persist: false});
  return {render, snapshot, loadSnapshot, syncIncomes, resetDrafts};
}
