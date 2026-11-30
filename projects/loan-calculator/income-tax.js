// TAKS national and municipal 2026 tables:
// https://www.taks.fo/fo/borgari/gjoeld-og-agodar/talva-yvir-landsskatt
// https://www.taks.fo/fo/borgari/gjoeld-og-agodar/talva-yvir-kommunuskatt-kirkjuskatt-og-barnafradratt
const NATIONAL_TAX_2026 = [
  { threshold: 600_000, base: 98_950, rate: 0.30 },
  { threshold: 450_000, base: 61_450, rate: 0.25 },
  { threshold: 330_000, base: 37_450, rate: 0.20 },
  { threshold: 180_000, base: 14_950, rate: 0.15 },
  { threshold: 65_000, base: 0, rate: 0.13 },
  { threshold: 0, base: 0, rate: 0 },
];

function municipality(name, municipalRate, churchRate, childCredit, parishes = []) {
  return {name, municipalRate, churchRate, childCredit, parishes};
}

export const MUNICIPALITIES_2026 = {
  fugloyar: municipality('Fugloyar', 16.00, 0.60, 12_000),
  vidareidis: municipality('Viðareiðis', 20.25, 0.60, 9_000),
  hvannasunds: municipality('Hvannasunds', 19.75, 0.60, 8_000),
  klaksvikar: municipality('Klaksvíkar', 20.75, 0.60, 8_000, [
    {id: 'klaksvik-nordoyri-anirnar-strond', name: 'Klaksvík, Norðoyri, Ánirnar, Strond', rate: 0.90},
  ]),
  kunoyar: municipality('Kunoyar', 18.50, 0.90, 8_000),
  fuglafjardar: municipality('Fuglafjarðar', 21.25, 0.60, 9_000),
  eystur: municipality('Eystur', 19.90, 0.60, 9_500, [
    {id: 'lorvik', name: 'Lorvík', rate: 0.90},
  ]),
  nes: municipality('Nes', 20.50, 0.60, 8_000),
  runavikar: municipality('Runavíkar', 21.50, 0.90, 10_500, [
    {id: 'oyndarfjordur-elduvik-funningsfjordur-aeduivik-rituvik-funningur', name: 'Oyndarfjørður, Elduvík, Funningsfjørður, Æðuvík, Rituvík, Funningur', rate: 0.60},
  ]),
  sjovar: municipality('Sjóvar', 21.00, 0.90, 8_000, [
    {id: 'morkranes-selatrad', name: 'Morkranes, Selatrað', rate: 0.60},
  ]),
  eidis: municipality('Eiðis', 18.75, 0.90, 8_000, [
    {id: 'svinair', name: 'Svínáir', rate: 0.60},
  ]),
  sunda: municipality('Sunda', 20.45, 0.60, 8_000, [
    {id: 'hvalvik-nesvik-streymnes', name: 'Hvalvík, Nesvík, Streymnes', rate: 0.90},
  ]),
  kvivikar: municipality('Kvívíkar', 21.00, 0.60, 5_100),
  vestmanna: municipality('Vestmanna', 20.90, 0.60, 6_500),
  vaga: municipality('Vága', 20.95, 0.60, 7_500, [
    {id: 'midvagur-vatnsoyrar', name: 'Miðvágur, Vatnsoyrar', rate: 0.90},
  ]),
  sorvags: municipality('Sørvágs', 21.00, 0.60, 7_500),
  sands: municipality('Sands', 20.75, 0.90, 8_500),
  skopunar: municipality('Skopunar', 20.85, 0.60, 6_000),
  skalavikar: municipality('Skálavíkar', 21.00, 0.90, 10_000),
  husavikar: municipality('Húsavíkar', 20.00, 0.60, 9_500),
  skuvoyar: municipality('Skúvoyar', 16.00, 0.60, 8_000),
  hvalbiar: municipality('Hvalbiar', 19.45, 0.60, 8_000),
  tvoroyrar: municipality('Tvøroyrar', 20.90, 0.90, 10_000),
  famjins: municipality('Fámjins', 16.00, 0.60, 10_000),
  hovs: municipality('Hovs', 18.00, 0.60, 9_000),
  porkeris: municipality('Porkeris', 21.00, 0.60, 7_500),
  vags: municipality('Vágs', 20.85, 0.90, 6_500),
  sumbiar: municipality('Sumbiar', 19.00, 0.60, 8_000),
  torshavnar: municipality('Tórshavnar', 19.00, 0.60, 9_000, [
    {id: 'argir-bordan-nolsoy', name: 'Argir, Borðan, Nólsoy', rate: 0.90},
    {id: 'torshavn-ternuryggur', name: 'Tórshavn, Ternuryggur', rate: 0.85},
  ]),
};

export const PAYROLL_AGE_GROUPS = {
  under16: 'Under 16',
  '16-17': '16–17',
  '18-23': '18–23',
  '24-to-pension': '24 or older, below state pension age',
  'at-pension': 'At state pension age or older',
};

const BROADCASTING_MONTHLY = {'24-to-pension': 176, 'at-pension': 72};

function getChurchRate(area, churchMember, churchParish) {
  if (!churchMember) return 0;
  if (churchParish === 'standard' || (area.parishes.length === 0 && (churchParish == null || churchParish === ''))) {
    return area.churchRate;
  }
  const parish = area.parishes.find(({id}) => id === churchParish);
  if (!parish) throw new RangeError('Choose the church parish for the selected municipality.');
  return parish.rate;
}

export function calculateTakeHome({
  incomeWithoutBenefits,
  incomeWithBenefits,
  municipality: municipalityId,
  churchMember,
  churchParish,
  childrenUnder7,
  children7to17,
  ageGroup,
  employeePensionRate,
  adjustmentRate,
}) {
  for (const [label, value] of [
    ['Income without benefits', incomeWithoutBenefits],
    ['Income with benefits', incomeWithBenefits],
  ]) {
    if (!Number.isFinite(value) || value < 0) throw new RangeError(label + ' must be a nonnegative DKK amount.');
  }
  for (const [label, value] of [
    ['Children under 7', childrenUnder7],
    ['Children aged 7 to 17', children7to17],
  ]) {
    if (!Number.isFinite(value) || value < 0) throw new RangeError(label + ' must be a nonnegative number.');
  }
  for (const [label, value] of [
    ['Employee pension rate', employeePensionRate],
    ['Adjustment rate', adjustmentRate],
  ]) {
    if (!Number.isFinite(value) || value < 0 || value > 100) throw new RangeError(label + ' must be between 0% and 100%.');
  }
  if (typeof ageGroup !== 'string' || !Object.hasOwn(PAYROLL_AGE_GROUPS, ageGroup)) {
    throw new RangeError('Choose the payroll age group.');
  }
  if (typeof municipalityId !== 'string' || !Object.hasOwn(MUNICIPALITIES_2026, municipalityId)) {
    throw new RangeError('Choose a municipality.');
  }
  if (typeof churchMember !== 'boolean') throw new RangeError('Choose whether the person is a church member.');

  const area = MUNICIPALITIES_2026[municipalityId];
  const municipalRate = area.municipalRate;
  const churchRate = getChurchRate(area, churchMember, churchParish);
  const gross = incomeWithoutBenefits + incomeWithBenefits;
  if (!Number.isFinite(gross)) throw new RangeError('The combined annual income exceeds the supported range.');
  // Only the employee's payroll share comes out of the entered gross pay.
  // Pension Act §12(3): https://logir.fo/Logtingslog/49-fra-14-05-2013-um-eftirlonarsamansparing-og-skatt-af-eftirlon-og-rentutryggingum
  const employeePension = gross * (employeePensionRate / 100);
  const taxablePay = gross - employeePension;
  // Tax Act §§46–47 and §54(2): assess on whole DKK 100 and apply the combined cap.
  // https://www.logir.fo/Logtingslogarkunngerd/109-fra-19-09-2023-um-landsskatt-og-kommunuskatt
  const taxableIncome = Math.floor(taxablePay / 100) * 100;
  const band = NATIONAL_TAX_2026.find(({threshold}) => taxableIncome >= threshold);
  const municipalBase = Math.max(taxableIncome - 30_000, 0);
  // TAKS pays unused child credits at annual settlement.
  // https://www.taks.fo/en/individuals/tax/deductions
  const stateChildCredit = childrenUnder7 * 10_700 + children7to17 * 7_500;
  const municipalChildCredit = (childrenUnder7 + children7to17) * area.childCredit;
  const stateDue = band.base + (taxableIncome - band.threshold) * band.rate - stateChildCredit;
  const municipalDue = municipalBase * (municipalRate / 100) - municipalChildCredit;
  const childCreditRefund = Math.max(-stateDue, 0) + Math.max(-municipalDue, 0);
  let stateTax = Math.max(stateDue, 0);
  let municipalTax = Math.max(municipalDue, 0);
  let churchTax = municipalBase * (churchRate / 100);
  const assessedTax = stateTax + municipalTax + churchTax;
  const taxCap = taxableIncome * 0.5;
  if (assessedTax > taxCap) {
    const capFactor = taxCap / assessedTax;
    stateTax *= capFactor;
    municipalTax *= capFactor;
    churchTax *= capFactor;
  }

  // The selected eligibility band applies for the full year.
  // https://www.taks.fo/fo/borgari/gjoeld-og-agodar/almenn-gjoeld
  const belowPensionAge = ageGroup !== 'at-pension';
  const age16OrOlder = ageGroup !== 'under16';
  const age18OrOlder = age16OrOlder && ageGroup !== '16-17';
  const workingAge = age16OrOlder && belowPensionAge;
  // https://www.als.fo/fo/um-als/tidindi/als-gjaldid-laekkadi-1-januar-1
  const als = workingAge ? Math.min(taxablePay, 650_000) * 0.006 : 0;
  const healthInsurance = age18OrOlder ? 175 * 12 + taxablePay * 0.007 : 0;
  const parentalBenefits = workingAge ? taxablePay * 0.0086 : 0;
  const broadcasting = (BROADCASTING_MONTHLY[ageGroup] ?? 0) * 12;
  const labourMarketPension = belowPensionAge ? taxablePay * 0.03 : 0;
  const pensionMinimum = age18OrOlder && belowPensionAge ? Math.min(gross * 0.12, 150_000) : 0;

  const incomeTaxTotal = stateTax + municipalTax + churchTax;
  const payrollTotal = als + healthInsurance + parentalBenefits + broadcasting + labourMarketPension + employeePension;
  const totalDeductions = incomeTaxTotal + payrollTotal;
  const effectiveTaxRate = gross > 0 ? totalDeductions / gross * 100 : null;
  const netBeforeAdjustment = gross - totalDeductions;
  const adjustment = incomeWithBenefits * (adjustmentRate / 100);
  const annualNet = netBeforeAdjustment - adjustment;
  const monthlyNet = annualNet / 12;

  const result = {
    gross, taxablePay, stateTax, municipalTax, churchTax, incomeTaxTotal,
    als, healthInsurance, parentalBenefits, broadcasting, labourMarketPension, employeePension,
    pensionMinimum, payrollTotal, totalDeductions, effectiveTaxRate,
    netBeforeAdjustment, adjustment, annualNet, monthlyNet, municipalRate, churchRate,
    stateChildCredit, municipalChildCredit, childCreditRefund,
  };
  if (Object.values(result).some(value => value !== null && !Number.isFinite(value))) {
    throw new RangeError('The calculated take-home amounts exceed the supported range.');
  }
  return result;
}
