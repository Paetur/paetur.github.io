const VARIABLE_EXPENSES = [
  'groceries',
  'transport',
  'clothing',
  'entertainment',
  'teenager',
];
const RESERVES = [
  'holidaySavings',
  'maintenanceReserve',
  'unexpected',
];
const AMOUNT_FIELDS = [
  'purchasePrice',
  'downPayment',
  'monthlyPayment',
  'monthlyIncome',
  'annualBonus',
  'staticExpenses',
  ...VARIABLE_EXPENSES,
  ...RESERVES,
  'annualExtra',
  'initialSavings',
];

const MAX_AMOUNT = 100_000_000;
const MAX_RATE = 30;
const MAX_MONTHS = 60 * 12;
const MAX_BALANCE_CENTS = 10_000_000_000_000;
const SUBSIDY_INTEREST_LIMIT_CENTS = 100_000 * 100;
const INTEREST_SUBSIDY_PERCENT = 35n;

const dkk = cents => cents / 100;

function decimalFraction(value) {
  // Preserve decimal input so binary multiplication cannot round half-cents down.
  const [significand, exponent = '0'] = value.toString().split('e');
  const [whole, fraction = ''] = significand.split('.');
  const scale = fraction.length - Number(exponent);
  return [BigInt(whole + fraction), 10n ** BigInt(scale)];
}

function roundedRatio(numerator, denominator) {
  return Number((numerator + denominator / 2n) / denominator);
}

function readAmountFraction(value, field, maximum) {
  if (!Number.isFinite(value) || value < 0 || value > maximum) {
    throw new RangeError(`${field} must be between 0 and ${maximum} DKK.`);
  }
  return decimalFraction(value);
}

function readCents(value, field, maximum = MAX_AMOUNT) {
  const [numerator, denominator] = readAmountFraction(value, field, maximum);
  return roundedRatio(numerator * 100n, denominator);
}

export function monthlyInsuranceCost(annualPremium, discountPercent) {
  if (!Number.isFinite(discountPercent) || discountPercent < 0 || discountPercent > 100) {
    throw new RangeError('Insurance discount must be between 0 and 100 percent.');
  }
  const [premium, premiumScale] = readAmountFraction(annualPremium, 'Annual insurance premium', MAX_AMOUNT * 12);
  const [discount, discountScale] = decimalFraction(discountPercent);
  // The percent divisor cancels the DKK-to-cents multiplier.
  const monthlyCents = roundedRatio(premium * (100n * discountScale - discount), 12n * premiumScale * discountScale);
  return dkk(monthlyCents);
}

function readAmounts(plan) {
  const amounts = {};
  for (const field of AMOUNT_FIELDS) {
    amounts[field] = readCents(plan[field] ?? 0, field);
  }

  const annualSalary = plan.annualSalary == null
    ? amounts.monthlyIncome * 12
    : readCents(plan.annualSalary, 'annualSalary', MAX_AMOUNT * 12);
  const upfrontPurchaseCosts = readCents(plan.upfrontPurchaseCosts ?? 0, 'Extra purchase costs');

  const annualRate = plan.annualRate ?? 0;
  if (!Number.isFinite(annualRate) || annualRate < 0 || annualRate > MAX_RATE) {
    throw new RangeError(`annualRate must be between 0 and ${MAX_RATE} percent.`);
  }
  if (amounts.downPayment > amounts.purchasePrice) {
    throw new RangeError('The down payment cannot exceed the purchase price.');
  }

  const variableExpenses = plan.monthlyVariableExpenses == null
    ? VARIABLE_EXPENSES.reduce((total, field) => total + amounts[field], 0)
    : readCents(plan.monthlyVariableExpenses, 'Monthly expenses', MAX_AMOUNT * VARIABLE_EXPENSES.length);
  const reserves = plan.monthlyReserves == null
    ? RESERVES.reduce((total, field) => total + amounts[field], 0)
    : readCents(plan.monthlyReserves, 'Monthly reserves', MAX_AMOUNT * RESERVES.length);
  return {
    ...amounts,
    annualRate,
    annualSalary,
    loan: amounts.purchasePrice - amounts.downPayment,
    openingCash: amounts.initialSavings - upfrontPurchaseCosts,
    variableExpenses,
    livingExpenses: amounts.staticExpenses + variableExpenses + reserves,
  };
}

export function calculateBudget(plan) {
  const amounts = readAmounts(plan);
  const expenses = amounts.livingExpenses + (amounts.loan > 0 ? amounts.monthlyPayment : 0);
  const monthlySalary = Math.round(amounts.annualSalary / 12);
  const annualIncome = amounts.annualSalary + amounts.annualBonus;
  const annualSurplus = annualIncome - expenses * 12;
  const annualExtra = amounts.loan > 0 ? amounts.annualExtra : 0;

  return {
    loan: dkk(amounts.loan),
    openingCash: dkk(amounts.openingCash),
    equityRate: amounts.purchasePrice > 0 ? amounts.downPayment / amounts.purchasePrice * 100 : 0,
    quarterlyRate: amounts.annualRate / 4,
    variableExpenses: dkk(amounts.variableExpenses),
    livingExpenses: dkk(amounts.livingExpenses),
    expenses: dkk(expenses),
    monthlySurplus: dkk(monthlySalary - expenses),
    annualSalary: dkk(amounts.annualSalary),
    annualIncome: dkk(annualIncome),
    averageMonthlyIncome: dkk(Math.round(annualIncome / 12)),
    annualSurplus: dkk(annualSurplus),
    annualRetained: dkk(annualSurplus - annualExtra),
  };
}

function readStartMonth(startMonth) {
  const parts = typeof startMonth === 'string' && /^([0-9]{4})-(0[1-9]|1[0-2])$/.exec(startMonth);
  if (!parts || Number(parts[1]) === 0) {
    throw new RangeError('The start month must be a valid year and month (YYYY-MM).');
  }
  return { year: Number(parts[1]), month: Number(parts[2]) };
}

function summarizeYear({ year, months, ...amounts }) {
  return {
    year,
    months,
    ...Object.fromEntries(Object.entries(amounts).map(([field, cents]) => [field, dkk(cents)])),
  };
}

export function projectLoan(plan, {cashSweep = true, stopAtBalanceLimit = false} = {}) {
  const amounts = readAmounts(plan);
  const interestSubsidyEnabled = plan.interestSubsidyEnabled === true;
  const start = readStartMonth(plan.startMonth);
  const startIndex = start.year * 12 + start.month - 1;
  const [rateNumerator, rateDenominator] = decimalFraction(amounts.annualRate);
  const monthlyRateDivisor = 1200n * rateDenominator;
  const months = [];
  const years = [];
  let yearTotals;
  let balance = amounts.loan;
  let cash = amounts.openingCash;
  let quarterOpeningInterest = 0n;
  let quarterInterestAccrued = 0;
  let activeMonthsInQuarter = 0;
  let totalInterest = 0;
  let totalInterestSubsidy = 0;
  let totalRegular = 0;
  let totalExtra = 0;
  let firstOverpaymentYear = null;
  let payoff = null;
  let cashPayoff = null;
  let limited = false;

  for (let offset = 0; offset < MAX_MONTHS; offset++) {
    const monthIndex = startIndex + offset;
    const year = Math.floor(monthIndex / 12);
    const month = monthIndex % 12 + 1;
    if (offset === 0 || month === 1) {
      yearTotals = {
        year,
        months: 0,
        openingBalance: balance,
        closingBalance: balance,
        salary: 0,
        bonus: 0,
        income: 0,
        livingExpenses: 0,
        regular: 0,
        extra: 0,
        cashPayoff: 0,
        interest: 0,
        interestSubsidy: 0,
        netInterest: 0,
        cashChange: 0,
        closingCash: cash,
      };
      years.push(yearTotals);
    }

    if (offset === 0 || (month - 1) % 3 === 0) {
      quarterOpeningInterest = BigInt(balance) * rateNumerator;
      quarterInterestAccrued = 0;
      activeMonthsInQuarter = 0;
    }

    const bonus = month === 5 ? amounts.annualBonus : 0;
    const openingBalance = balance;
    const extra = month === 5 && year > start.year ? Math.min(balance, amounts.annualExtra) : 0;
    balance -= extra;
    const repaidByExtra = extra > 0 && balance === 0;

    let interest = 0;
    if (balance > 0) {
      // Round cumulative accrual so the monthly portions sum to the exact
      // quarter interest, even when individual thirds differ by a cent.
      activeMonthsInQuarter++;
      const accrued = roundedRatio(quarterOpeningInterest * BigInt(activeMonthsInQuarter), monthlyRateDivisor);
      interest = accrued - quarterInterestAccrued;
      quarterInterestAccrued = accrued;
    }
    balance += interest;
    const regular = Math.min(balance, amounts.monthlyPayment);
    balance -= regular;
    if (balance > MAX_BALANCE_CENTS) {
      if (!stopAtBalanceLimit) {
        throw new RangeError('The projected loan balance is too large. Increase the payment or lower the interest rate.');
      }
      limited = true;
      balance = openingBalance;
      if (yearTotals.months === 0) years.pop();
      break;
    }
    if (extra > 0 && firstOverpaymentYear === null) firstOverpaymentYear = year;

    // Differences between cumulative cents add up to the exact annual salary.
    const salary = Math.round(month * amounts.annualSalary / 12)
      - Math.round((month - 1) * amounts.annualSalary / 12);
    const income = salary + bonus;
    let interestSubsidy = 0;
    if (interestSubsidyEnabled) {
      const eligibleInterest = Math.min(yearTotals.interest + interest, SUBSIDY_INTEREST_LIMIT_CENTS);
      // Round the cumulative subsidy so the monthly amounts sum to the annual estimate.
      const accruedSubsidy = roundedRatio(BigInt(eligibleInterest) * INTEREST_SUBSIDY_PERCENT, 100n);
      interestSubsidy = accruedSubsidy - yearTotals.interestSubsidy;
    }
    let cashChange = income + interestSubsidy - amounts.livingExpenses - regular - extra;
    cash += cashChange;

    // Compare the December closing balances after the scheduled interest,
    // repayments and household cash flows. Keep a positive cash remainder.
    const sweep = cashSweep && month === 12 && cash > balance ? balance : 0;
    if (sweep > 0) {
      cashPayoff = {
        year,
        month,
        months: offset + 1,
        amount: dkk(sweep),
        cashBefore: dkk(cash),
        cashAfter: dkk(cash - sweep),
      };
      cash -= sweep;
      cashChange -= sweep;
      balance = 0;
    }
    if (balance === 0 && amounts.loan > 0 && payoff === null) {
      payoff = { year, month, months: offset + 1, viaExtra: repaidByExtra };
      if (sweep > 0) payoff.viaCash = true;
    }

    totalInterest += interest;
    totalInterestSubsidy += interestSubsidy;
    totalRegular += regular;
    totalExtra += extra;

    months.push({ year, month, balance: dkk(balance), cash: dkk(cash) });
    yearTotals.months++;
    yearTotals.closingBalance = balance;
    yearTotals.salary += salary;
    yearTotals.bonus += bonus;
    yearTotals.income += income;
    yearTotals.livingExpenses += amounts.livingExpenses;
    yearTotals.regular += regular;
    yearTotals.extra += extra;
    yearTotals.cashPayoff += sweep;
    yearTotals.interest += interest;
    yearTotals.interestSubsidy += interestSubsidy;
    yearTotals.netInterest += interest - interestSubsidy;
    yearTotals.cashChange += cashChange;
    yearTotals.closingCash = cash;
  }

  return {
    payoff,
    cashPayoff,
    limited,
    totalInterest: dkk(totalInterest),
    totalInterestSubsidy: dkk(totalInterestSubsidy),
    totalNetInterest: dkk(totalInterest - totalInterestSubsidy),
    totalRegular: dkk(totalRegular),
    totalExtra: dkk(totalExtra),
    balance: dkk(balance),
    firstOverpaymentYear,
    months,
    years: years.map(summarizeYear),
  };
}
