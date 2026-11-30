export function defaultPurchaseCosts() {
  return [
    {label: 'Insurance', amount: 0},
    {label: 'Ownership Change', amount: 0},
  ];
}

function costCents(amount) {
  if (!Number.isFinite(amount) || amount < 0) return null;
  // Shift the decimal exponent before rounding to preserve half cents.
  const [digits, exponent = '0'] = String(amount).split('e');
  const cents = Math.round(Number(digits + 'e' + (Number(exponent) + 2)));
  return Number.isSafeInteger(cents) ? cents : null;
}

function totalCents(costs) {
  let total = 0;
  for (const {amount} of costs) {
    const cents = costCents(amount);
    if (cents === null) return null;
    total += cents;
    if (!Number.isSafeInteger(total)) return null;
  }
  return total;
}

export function normalizePurchaseCosts(value) {
  if (value === undefined) return defaultPurchaseCosts();
  if (!Array.isArray(value)) return null;
  const costs = [];
  for (const row of value) {
    if (!row || typeof row !== 'object' || Array.isArray(row) || typeof row.label !== 'string') return null;
    const cents = costCents(row.amount);
    if (cents === null) return null;
    costs.push({label: row.label, amount: cents / 100});
  }
  return totalCents(costs) === null ? null : costs;
}

export function purchaseCostsTotal(costs) {
  const cents = totalCents(costs);
  if (cents === null) throw new RangeError('The purchase costs are too large or contain an invalid amount.');
  return cents / 100;
}

export function createPurchaseCostsEditor({
  getCosts, getCurrency, getInputCurrencies, getShowConvertedAmount, toDkk, fromDkk, formatMoney, onChange, issues,
}) {
  const list = document.getElementById('purchase-costs-list');
  const template = document.getElementById('purchase-cost-template');
  const add = document.getElementById('add-purchase-cost');
  const controls = new Map();
  let nextId = 0;

  function updateRow(entry, source) {
    const {cost, pairs, converted, remove, issueKey} = entry;
    const currency = getCurrency();
    const alternate = currency === 'DKK' ? 'EUR' : 'DKK';
    const label = cost.label.trim();
    const shown = getInputCurrencies();
    const showConverted = getShowConvertedAmount();
    let invalid = issues.get(issueKey);
    if (invalid && !shown.includes(invalid.closest('[data-currency-input]').dataset.currencyInput)) {
      invalid.removeAttribute('aria-invalid');
      invalid = pairs[shown[0]].input;
      invalid.value = '';
      invalid.setAttribute('aria-invalid', 'true');
      issues.set(issueKey, invalid);
      entry.emptyOnBlur = null;
    }

    for (const [unit, {wrapper, input}] of Object.entries(pairs)) {
      wrapper.hidden = !shown.includes(unit);
      if (input !== invalid && input !== source) {
        const cents = costCents(fromDkk(cost.amount, unit));
        input.value = cents === null ? '' : String(cents / 100);
      }
      input.setAttribute('aria-label', (label || 'Purchase cost') + ' amount in ' + unit);
      if (showConverted && !wrapper.hidden) input.setAttribute('aria-describedby', converted.id);
      else input.removeAttribute('aria-describedby');
    }

    converted.hidden = !showConverted;
    converted.textContent = invalid ? '—' : formatMoney(cost.amount, alternate);
    remove.setAttribute('aria-label', 'Remove ' + (label || 'purchase cost'));
  }

  function changeAmount(entry, input, currency) {
    const {cost, issueKey} = entry;
    const previousInvalid = issues.get(issueKey);
    if (previousInvalid && previousInvalid !== input) previousInvalid.removeAttribute('aria-invalid');
    const value = input.valueAsNumber;
    const cents = Number.isFinite(value) && input.validity.valid ? costCents(toDkk(value, currency)) : null;
    const previous = totalCents(getCosts());
    if (cents === null || previous === null || !Number.isSafeInteger(previous - costCents(cost.amount) + cents)) {
      issues.set(issueKey, input);
      input.setAttribute('aria-invalid', 'true');
    } else {
      cost.amount = cents / 100;
      issues.delete(issueKey);
      input.removeAttribute('aria-invalid');
    }
    entry.emptyOnBlur = input.value === '' && input.validity.valid ? input : null;
    updateRow(entry, input);
    onChange();
  }

  function mount(cost) {
    const row = template.content.firstElementChild.cloneNode(true);
    const name = row.querySelector('[data-cost-name]');
    const converted = row.querySelector('[data-cost-converted]');
    const remove = row.querySelector('[data-cost-remove]');
    const rowId = 'purchase-cost-' + ++nextId;
    name.id = rowId + '-name';
    name.value = cost.label;
    converted.id = rowId + '-converted';
    converted.setAttribute('aria-live', 'off');
    const pairs = Object.fromEntries([...row.querySelectorAll('[data-currency-input]')].map(wrapper => [
      wrapper.dataset.currencyInput, {wrapper, input: wrapper.querySelector('[data-cost-amount]')},
    ]));
    const issueKey = rowId + '-amount';
    pairs.DKK.input.id = issueKey;
    pairs.EUR.input.id = issueKey + '-eur';

    const entry = {cost, pairs, converted, remove, issueKey, emptyOnBlur: null};
    controls.set(row, entry);
    updateRow(entry);

    name.addEventListener('input', () => {
      cost.label = name.value;
      updateRow(entry);
      onChange();
    });
    for (const [currency, {input}] of Object.entries(pairs)) {
      input.addEventListener('input', () => changeAmount(entry, input, currency));
      input.addEventListener('blur', () => {
        if (!controls.has(row) || entry.emptyOnBlur !== input || input.value || !input.validity.valid) return;
        input.value = '0';
        changeAmount(entry, input, currency);
      });
    }
    remove.addEventListener('click', () => {
      const costs = getCosts();
      costs.splice(costs.indexOf(cost), 1);
      issues.delete(issueKey);
      controls.delete(row);
      row.remove();
      onChange();
      add.focus();
    });

    list.append(row);
    return name;
  }

  add.addEventListener('click', () => {
    const cost = {label: '', amount: 0};
    getCosts().push(cost);
    const name = mount(cost);
    onChange();
    name.focus();
  });

  function sync() {
    for (const {issueKey} of controls.values()) issues.delete(issueKey);
    controls.clear();
    list.replaceChildren();
    getCosts().forEach(mount);
  }

  function refresh() {
    for (const entry of controls.values()) updateRow(entry);
  }

  return {sync, refresh};
}
