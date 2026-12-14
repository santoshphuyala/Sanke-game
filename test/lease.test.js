import test from 'node:test';
import assert from 'node:assert/strict';

import {
    CSV_COLUMNS,
    FREQUENCIES,
    LeaseInputError,
    aggregateRows,
    annuityFactor,
    buildLesseeSchedule,
    buildLessorSchedule,
    classifyLease,
    formatDate,
    maturityAnalysis,
    periodicRate,
    pvOf,
    round2,
    solveLevelPayment,
    solveRate,
    toCSV,
    workedExample,
} from '../lease.js';

/* ------------------------------------------------------------------ */
/* Rate conversion                                                     */
/* ------------------------------------------------------------------ */

test('nominal rate splits evenly across periods', () => {
    assert.equal(periodicRate({ annualRatePct: 12, perYear: 12, basis: 'nominal' }), 0.01);
    assert.equal(periodicRate({ annualRatePct: 8, perYear: 4, basis: 'nominal' }), 0.02);
});

test('effective rate converts geometrically', () => {
    const monthly = periodicRate({ annualRatePct: 12, perYear: 12, basis: 'effective' });
    assert.ok(Math.abs((1 + monthly) ** 12 - 1.12) < 1e-12);
});

test('rate basis is validated', () => {
    assert.throws(
        () => periodicRate({ annualRatePct: 5, perYear: 12, basis: 'random' }),
        LeaseInputError,
    );
});

test('zero discount rate is accepted', () => {
    assert.equal(periodicRate({ annualRatePct: 0, perYear: 12, basis: 'nominal' }), 0);
    assert.equal(annuityFactor({ n: 10, r: 0, due: true }), 10);
});

/* ------------------------------------------------------------------ */
/* PV / payment solving                                                */
/* ------------------------------------------------------------------ */

test('ordinary annuity present value matches the closed-form factor', () => {
    // 12 monthly payments of 100 at 1%: PV = 100 × (1 − 1.01^-12) / 0.01
    const expected = 100 * ((1 - 1.01 ** -12) / 0.01);
    const cashflows = Array.from({ length: 12 }, (_, i) => ({ t: i + 1, amount: 100 }));
    assert.ok(Math.abs(pvOf(cashflows, 0.01) - expected) < 1e-9);
});

test('annuity due is exactly one period of interest richer than arrears', () => {
    const arrears = annuityFactor({ n: 12, r: 0.01, due: false });
    const due = annuityFactor({ n: 12, r: 0.01, due: true });
    assert.ok(Math.abs(due - arrears * 1.01) < 1e-12);
});

test('solveLevelPayment inverts the annuity factor', () => {
    const pv = 500_000;
    const payment = solveLevelPayment({ pv, n: 60, r: 0.01, due: true });
    const cashflows = Array.from({ length: 60 }, (_, i) => ({ t: i, amount: payment }));
    assert.ok(Math.abs(pvOf(cashflows, 0.01) - pv) < 1e-6);
});

test('solveRate finds the IRR of a financing stream', () => {
    // Lend 10,000 today, receive 12 monthly payments of 888.49 in arrears.
    const flows = [{ t: 0, amount: -10_000 }];
    for (let i = 1; i <= 12; i += 1) flows.push({ t: i, amount: 888.49 });
    const r = solveRate({ flows });
    assert.ok(Math.abs(r - 0.01) < 1e-6, `expected ≈ 1% monthly, got ${r}`);
});

test('solveRate throws when the flows never change sign', () => {
    assert.throws(
        () => solveRate({ flows: [{ t: 0, amount: 100 }, { t: 1, amount: 100 }] }),
        LeaseInputError,
    );
});

/* ------------------------------------------------------------------ */
/* Dates                                                               */
/* ------------------------------------------------------------------ */

test('formatDate is stable and UTC-based', () => {
    assert.equal(formatDate(new Date(Date.UTC(2026, 0, 15))), '15 Jan 2026');
    assert.equal(formatDate(new Date(Date.UTC(2026, 11, 31))), '31 Dec 2026');
});

/* ------------------------------------------------------------------ */
/* Classification                                                      */
/* ------------------------------------------------------------------ */

const baseClassification = {
    presentValue: 800_000,
    fairValue: 1_000_000,
    leaseTermPeriods: 48,
    economicLifePeriods: 96,
};

test('a clean operating lease classifies as operating', () => {
    const result = classifyLease(baseClassification);
    assert.equal(result.verdict, 'operating');
    assert.equal(result.tests.length, 5);
    assert.equal(result.tests.filter((t) => t.met).length, 0);
});

test('transfer of ownership alone forces finance classification', () => {
    const result = classifyLease({ ...baseClassification, transferOfOwnership: true });
    assert.equal(result.verdict, 'finance');
});

test('a reasonably certain purchase option forces finance classification', () => {
    const result = classifyLease({ ...baseClassification, purchaseOptionCertain: true });
    assert.equal(result.verdict, 'finance');
});

test('a specialised asset forces finance classification', () => {
    const result = classifyLease({ ...baseClassification, specializedAsset: true });
    assert.equal(result.verdict, 'finance');
});

test('the 75% major-part boundary is inclusive', () => {
    const atBoundary = classifyLease({ ...baseClassification, leaseTermPeriods: 72, economicLifePeriods: 96 });
    const below = classifyLease({ ...baseClassification, leaseTermPeriods: 71, economicLifePeriods: 96 });
    assert.equal(atBoundary.verdict, 'finance');
    assert.equal(below.verdict, 'operating');
});

test('the 95% substantially-all boundary is inclusive', () => {
    const atBoundary = classifyLease({ ...baseClassification, presentValue: 950_000, fairValue: 1_000_000 });
    const below = classifyLease({ ...baseClassification, presentValue: 949_999, fairValue: 1_000_000 });
    assert.equal(atBoundary.verdict, 'finance');
    assert.equal(below.verdict, 'operating');
});

test('missing economic life does not trigger the term test', () => {
    const result = classifyLease({ ...baseClassification, economicLifePeriods: 0 });
    assert.equal(result.verdict, 'operating');
});

/* ------------------------------------------------------------------ */
/* Lessee schedule                                                     */
/* ------------------------------------------------------------------ */

const roundLease = (overrides = {}) => ({
    name: 'Test lease',
    assetClass: 'Vehicles',
    commencementDate: '2026-01-01',
    termMonths: 24,
    usefulLifeMonths: 36,
    payment: 20_000,
    firstPayment: '',
    balloon: 0,
    residualExpected: 0,
    purchasePrice: 0,
    purchaseOptionCertain: false,
    paymentTiming: 'arrears',
    frequency: 'monthly',
    discountRatePct: 12,
    rateBasis: 'nominal',
    fairValue: 500_000,
    initialDirectCosts: 0,
    leaseIncentives: 0,
    restorationObligation: 0,
    transferOfOwnership: false,
    specializedAsset: false,
    ...overrides,
});

test('lessee liability closes at exactly zero (arrears)', () => {
    const result = buildLesseeSchedule(roundLease());
    assert.equal(result.rows.length, 24);
    assert.equal(result.rows.at(-1).closing, 0);
});

test('lessee liability closes at exactly zero (advance) with a balloon', () => {
    const result = buildLesseeSchedule(roundLease({
        paymentTiming: 'advance',
        balloon: 50_000,
        residualExpected: 10_000,
    }));
    assert.equal(result.rows.at(-1).closing, 0);
});

test('the schedule foots: opening + interest − payments = closing', () => {
    const result = buildLesseeSchedule(roundLease({ paymentTiming: 'advance', firstPayment: 25_000 }));
    for (const row of result.rows) {
        const expected = round2(row.opening + row.interest - row.payment - row.otherPayment);
        assert.equal(row.closing, expected, `row ${row.index} does not foot`);
    }
    assert.equal(result.rows[0].payment, 25_000);
});

test('total interest equals total payments less the liability at commencement', () => {
    const result = buildLesseeSchedule(roundLease());
    const paid = result.rows.reduce((sum, row) => sum + row.payment + row.otherPayment, 0);
    assert.equal(result.summary.totalInterest, round2(paid - result.summary.leaseLiability));
});

test('the lease liability equals the PV of the lease payments', () => {
    const input = roundLease();
    const result = buildLesseeSchedule(input);
    const r = 0.12 / 12;
    const expected = 20_000 * ((1 - (1 + r) ** -24) / r);
    assert.ok(Math.abs(result.summary.leaseLiability - expected) < 0.02);
});

test('ROU asset includes prepaid rent, IDC and restoration, net of incentives', () => {
    const result = buildLesseeSchedule(roundLease({
        paymentTiming: 'advance',
        initialDirectCosts: 12_000,
        leaseIncentives: 5_000,
        restorationObligation: 30_000,
    }));
    const expected = round2(
        result.summary.leaseLiability
        + result.summary.prepaidRent
        + 12_000
        + 30_000
        - 5_000,
    );
    assert.equal(result.summary.rouAsset, expected);
});

test('finance lease: ROU depreciates straight-line and closes over the dep horizon', () => {
    const result = buildLesseeSchedule(roundLease({
        fairValue: 1, // forces the 95% test
        usefulLifeMonths: 24,
    }));
    assert.equal(result.summary.classification, 'finance');
    assert.equal(result.summary.depPeriods, 24);
    const per = round2(result.summary.rouAsset / 24);
    assert.equal(result.rows[0].rouAmort, per);
    assert.equal(result.rows.at(-1).rouClosing, 0);
});

test('transfer of ownership depreciates ROU over the useful life', () => {
    const result = buildLesseeSchedule(roundLease({
        transferOfOwnership: true,
        termMonths: 24,
        usefulLifeMonths: 48,
    }));
    assert.equal(result.summary.depPeriods, 48);
    // Only 24 periods are scheduled, so the ROU is only half consumed.
    assert.ok(Math.abs(result.rows.at(-1).rouClosing - result.summary.rouAsset / 2) < 0.5);
});

test('operating lease: single straight-line lease cost and ROU closes at zero', () => {
    const result = buildLesseeSchedule(roundLease({ fairValue: 5_000_000 }));
    assert.equal(result.summary.classification, 'operating');
    const cost = result.summary.operatingCostPerPeriod;
    for (const row of result.rows) assert.equal(row.leaseCost, cost);
    assert.equal(result.rows.at(-1).rouClosing, 0);
    // Depreciation is the plug after interest.
    assert.equal(result.rows[0].depreciation, round2(cost - result.rows[0].interest));
});

test('rounding drift is absorbed in the final payment so the balance is exactly zero', () => {
    const result = buildLesseeSchedule(roundLease({ payment: 1_234.56 }));
    assert.equal(result.rows.at(-1).closing, 0);
    assert.ok(Math.abs(result.summary.roundingAdjustment) < 1);
});

test('invalid inputs raise LeaseInputError with a friendly message', () => {
    assert.throws(() => buildLesseeSchedule(roundLease({ termMonths: 0 })), LeaseInputError);
    assert.throws(() => buildLesseeSchedule(roundLease({ frequency: 'weekly' })), LeaseInputError);
    assert.throws(() => buildLesseeSchedule(roundLease({ frequency: 'quarterly', termMonths: 25 })), LeaseInputError);
    assert.throws(() => buildLesseeSchedule(roundLease({ commencementDate: '01/01/2026' })), LeaseInputError);
    assert.throws(() => buildLesseeSchedule(roundLease({ payment: -1 })), LeaseInputError);
});

/* ------------------------------------------------------------------ */
/* Lessor schedule                                                     */
/* ------------------------------------------------------------------ */

const lessorLease = (overrides = {}) => ({
    name: 'Demo',
    assetClass: 'Machinery',
    commencementDate: '2026-01-01',
    termMonths: 24,
    usefulLifeMonths: 24,
    payment: 20_000,
    firstPayment: '',
    balloon: 0,
    paymentTiming: 'arrears',
    frequency: 'monthly',
    fairValue: 500_000,
    costOfAsset: 430_000,
    residualValue: 60_000,
    residualGuaranteed: 10_000,
    isManufacturerDealer: true,
    transferOfOwnership: false,
    purchaseOptionCertain: false,
    specializedAsset: false,
    ...overrides,
});

test('lessor: implicit rate discounts the gross investment to the fair value', () => {
    const result = buildLessorSchedule(lessorLease());
    const r = result.summary.implicitRate.periodicPct / 100;
    const flows = [{ t: 0, amount: -500_000 }];
    for (let i = 1; i <= 24; i += 1) flows.push({ t: i, amount: 20_000 });
    flows.push({ t: 24, amount: 60_000 }); // guaranteed + unguaranteed residual
    assert.ok(Math.abs(pvOf(flows, r)) < 0.5, `NPV at implicit rate should be ≈ 0, got ${pvOf(flows, r)}`);
});

test('lessor: net investment schedule closes and unearned income reconciles', () => {
    const result = buildLessorSchedule(lessorLease({ fairValue: 500_000 }));
    assert.equal(result.summary.classification, 'finance');
    assert.equal(result.rows.length, 24);
    assert.equal(result.rows.at(-1).closing, 0);
    assert.equal(
        result.summary.unearnedFinanceIncome,
        round2(result.summary.grossInvestment - result.summary.netInvestment),
    );
    // Interest income over the term equals unearned finance income.
    const totalIncome = result.rows.reduce((sum, row) => sum + row.interestIncome, 0);
    assert.ok(Math.abs(totalIncome - result.summary.unearnedFinanceIncome) < 0.5);
});

test('lessor: manufacturer/dealer recognises selling profit = net investment − cost', () => {
    const result = buildLessorSchedule(lessorLease());
    assert.equal(
        result.summary.sellingProfit,
        round2(result.summary.netInvestment - result.summary.costOfAsset),
    );
});

test('lessor: non-dealer finance lease defers the selling profit', () => {
    const result = buildLessorSchedule(lessorLease({ isManufacturerDealer: false }));
    assert.equal(result.summary.sellingProfit, 0);
    assert.equal(
        result.summary.deferredSellingProfit,
        round2(result.summary.netInvestment - result.summary.costOfAsset),
    );
});

test('lessor: operating lease straight-lines lease income and depreciates the asset', () => {
    // A long life and a small payment stream keep PV well below the
    // substantially-all threshold and the term below the major-part threshold.
    const result = buildLessorSchedule(lessorLease({
        payment: 8_000,
        fairValue: 500_000,
        costOfAsset: 500_000,
        residualValue: 100_000,
        usefulLifeMonths: 36,
    }));
    assert.equal(result.summary.classification, 'operating');
    for (const row of result.rows) assert.equal(row.leaseIncome, result.summary.leaseIncomePerPeriod);
    const dep = round2((500_000 - 100_000) / 36);
    assert.equal(result.rows[0].depreciation, dep);
});

test('lessor: residual guarantee cannot exceed the total residual', () => {
    assert.throws(
        () => buildLessorSchedule(lessorLease({ residualValue: 10_000, residualGuaranteed: 20_000 })),
        LeaseInputError,
    );
});

/* ------------------------------------------------------------------ */
/* Maturity analysis, aggregation and CSV                              */
/* ------------------------------------------------------------------ */

test('maturity analysis buckets undiscounted payments and reconciles to carrying', () => {
    const result = buildLesseeSchedule(roundLease());
    const r = 0.12 / 12;
    const maturity = maturityAnalysis({
        rows: result.rows,
        perYear: 12,
        carrying: result.summary.leaseLiability,
        rate: r,
    });
    assert.equal(maturity.buckets.length, 6);
    assert.equal(maturity.buckets[0].label, 'Not later than 1 year');
    assert.equal(maturity.buckets[5].label, 'Thereafter');
    assert.ok(
        Math.abs(maturity.totalUndiscounted - result.summary.leasePaymentsUndiscounted) <= 0.05,
        'maturity total should equal the undiscounted lease payments (within rounding)',
    );
    assert.equal(maturity.unrecognisedInterest, round2(maturity.totalUndiscounted - maturity.carrying));
});

test('aggregateRows rolls 60 monthly rows into 5 yearly buckets', () => {
    const result = buildLesseeSchedule(roundLease({ termMonths: 60 }));
    const years = aggregateRows(result.rows, 12, 'lessee');
    assert.equal(years.length, 5);
    assert.equal(years[0].periods, 12);
    assert.equal(years[0].closing, result.rows[11].closing);
    assert.equal(years.at(-1).closing, 0);
    const totalPayments = years.reduce((sum, year) => sum + year.payment + year.otherPayment, 0);
    const expected = result.rows.reduce((sum, row) => sum + row.payment + row.otherPayment, 0);
    assert.equal(round2(totalPayments), round2(expected));
});

test('toCSV renders a header plus one line per row, escaping where needed', () => {
    const rows = [{ index: 1, dateEnd: new Date(Date.UTC(2026, 0, 31)), payment: 100.5, name: 'a,b' }];
    const csv = toCSV(
        [{ label: '#', value: 'index' }, { label: 'Payment', value: 'payment' }, { label: 'Name', value: 'name' }],
        rows,
    );
    const lines = csv.split('\n');
    assert.equal(lines.length, 2);
    assert.equal(lines[0], '#,Payment,Name');
    assert.equal(lines[1], '1,100.5,"a,b"');
});

test('CSV column sets cover every schedule field', () => {
    assert.equal(CSV_COLUMNS.lessee.length, 13);
    assert.equal(CSV_COLUMNS.lessor.length, 9);
});

/* ------------------------------------------------------------------ */
/* Worked example                                                      */
/* ------------------------------------------------------------------ */

test('the worked example is internally consistent', () => {
    const { lessee, lessor } = workedExample();
    const result = buildLesseeSchedule(lessee);
    // Payment solved so the liability equals the fair value.
    assert.ok(Math.abs(result.summary.leaseLiability - 5_000_000) < 0.5);
    // PV = 100% of fair value → the substantially-all test classifies it as finance.
    assert.equal(result.summary.classification, 'finance');
    assert.equal(result.rows.at(-1).closing, 0);

    const lessorResult = buildLessorSchedule(lessor);
    assert.equal(lessorResult.summary.classification, 'finance');
    assert.equal(lessorResult.rows.at(-1).closing, 0);
    assert.ok(lessorResult.summary.sellingProfit > 0);
});

test('frequency table exposes four payment frequencies', () => {
    assert.deepEqual(
        Object.values(FREQUENCIES).map((f) => f.perYear),
        [12, 4, 2, 1],
    );
});
