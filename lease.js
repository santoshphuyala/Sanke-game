/**
 * lease.js — NFRS financial-lease measurement engine.
 *
 * Pure functions, no DOM, no dependencies. Implements the measurement models of
 *   • NFRS 16 "Leases"  — lessee right-of-use asset & lease liability,
 *   • NFRS 105 "Leases" — lessor finance (net investment) & operating models,
 * together with the lease-classification tests both standards share and the
 * maturity / disclosure analyses practitioners need.
 *
 * NFRS (Nepal Financial Reporting Standards) is converged with IFRS, so the
 * terminology follows IFRS 16 / IAS 17 throughout ("NFRS 16" == "IFRS 16").
 *
 * Money is carried as plain numbers and rounded to 2 decimal places at each
 * ledger step (`round2`), exactly like a spreadsheet set to full precision with
 * display rounding — so schedules foot and the final balance closes at zero.
 */

/* ------------------------------------------------------------------ */
/* Errors                                                              */
/* ------------------------------------------------------------------ */

/** Thrown for user-facing input problems; `message` is safe to show in the UI. */
export class LeaseInputError extends Error {
    constructor(message) {
        super(message);
        this.name = 'LeaseInputError';
    }
}

/* ------------------------------------------------------------------ */
/* Small numeric helpers                                               */
/* ------------------------------------------------------------------ */

/** Round to 2 decimal places (banknote/cents precision). */
export function round2(value) {
    return Math.round((value + Number.EPSILON) * 100) / 100;
}

/** Round to `places` decimal places. */
export function roundTo(value, places = 6) {
    const factor = 10 ** places;
    return Math.round((value + Number.EPSILON) * factor) / factor;
}

function assertFinite(name, value, { min = -Infinity, max = Infinity } = {}) {
    const n = Number(value);
    if (!Number.isFinite(n)) throw new LeaseInputError(`${name} must be a number.`);
    if (n < min) throw new LeaseInputError(`${name} must be at least ${min}.`);
    if (n > max) throw new LeaseInputError(`${name} must not exceed ${max}.`);
    return n;
}

/* ------------------------------------------------------------------ */
/* Dates                                                               */
/* ------------------------------------------------------------------ */

const MONTH_NAMES = [
    'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
    'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

/** Parse an ISO date (yyyy-mm-dd) to a UTC Date; throw on anything else. */
export function parseDate(iso) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso ?? '').trim());
    if (!match) throw new LeaseInputError('Commencement date must be in yyyy-mm-dd form.');
    const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
    if (Number.isNaN(date.getTime())) throw new LeaseInputError('Commencement date is not a real date.');
    return date;
}

/** Add whole months to a UTC date, clamping the day (31 Jan + 1 month → 28 Feb). */
export function addMonths(date, months) {
    const year = date.getUTCFullYear();
    const month = date.getUTCMonth();
    const day = date.getUTCDate();
    const target = new Date(Date.UTC(year, month + months, 1));
    const daysInTarget = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
    target.setUTCDate(Math.min(day, daysInTarget));
    return target;
}

/** Format a date as e.g. "15 Mar 2027" (UTC, locale-independent). */
export function formatDate(date) {
    return `${String(date.getUTCDate()).padStart(2, '0')} ${MONTH_NAMES[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}

/** Format a date as "Mar 2027" for compact schedule headers. */
export function formatMonthYear(date) {
    return `${MONTH_NAMES[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}

/* ------------------------------------------------------------------ */
/* Payment frequencies and rate conversion                             */
/* ------------------------------------------------------------------ */

export const FREQUENCIES = {
    monthly: { key: 'monthly', label: 'Monthly', perYear: 12, months: 1 },
    quarterly: { key: 'quarterly', label: 'Quarterly', perYear: 4, months: 3 },
    semiAnnual: { key: 'semiAnnual', label: 'Semi-annual', perYear: 2, months: 6 },
    annual: { key: 'annual', label: 'Annual', perYear: 1, months: 12 },
};

export function frequency(key) {
    const f = FREQUENCIES[String(key ?? '').toLowerCase()];
    if (!f) {
        throw new LeaseInputError(
            `Payment frequency must be one of: ${Object.keys(FREQUENCIES).join(', ')}.`,
        );
    }
    return f;
}

/**
 * Convert an annual discount rate (percent) to a periodic rate (decimal).
 *   basis 'nominal'  — nominal annual rate compounded per period (APR style),
 *   basis 'effective' — effective annual rate, converted geometrically.
 */
export function periodicRate({ annualRatePct, perYear, basis = 'nominal' }) {
    const annual = assertFinite('Discount rate', annualRatePct, { min: -90, max: 500 }) / 100;
    const periods = assertFinite('Periods per year', perYear, { min: 1, max: 365 });
    if (basis === 'effective') {
        if (annual <= -1) throw new LeaseInputError('Discount rate must be greater than -100% effective.');
        return (1 + annual) ** (1 / periods) - 1;
    }
    if (basis === 'nominal') return annual / periods;
    throw new LeaseInputError("Rate basis must be 'nominal' or 'effective'.");
}

/** Annualised equivalents of a periodic rate (decimal), for display. */
export function annualise(ratePerPeriod, perYear) {
    return {
        nominalPct: roundTo(ratePerPeriod * perYear * 100, 6),
        effectivePct: roundTo(((1 + ratePerPeriod) ** perYear - 1) * 100, 6),
    };
}

/* ------------------------------------------------------------------ */
/* Present value machinery                                             */
/* ------------------------------------------------------------------ */

/** Discount factor for a cash flow at time t (periods) at periodic rate r. */
export function discountFactor(t, r) {
    return (1 + r) ** -t;
}

/** Present value of arbitrary dated cash flows [{ t, amount }]. */
export function pvOf(cashflows, rate) {
    return cashflows.reduce((sum, flow) => sum + flow.amount * discountFactor(flow.t, rate), 0);
}

/**
 * Present-value factor of a level annuity of n payments.
 * `due = true` → annuity due (payments at the start of each period).
 */
export function annuityFactor({ n, r, due = false }) {
    assertFinite('Number of periods', n, { min: 1, max: 10000 });
    if (Math.abs(r) < 1e-12) return n;
    const factor = (1 - (1 + r) ** -n) / r;
    return due ? factor * (1 + r) : factor;
}

/** Level payment that discounts to `pv` over n periods at rate r. */
export function solveLevelPayment({ pv, n, r, due = false }) {
    const present = assertFinite('Present value', pv, { min: 0 });
    return present / annuityFactor({ n, r, due });
}

/**
 * Internal rate of return of dated cash flows (periodic rate).
 * Conventional sign-changing flows assumed; bisection on [-90%, 500%].
 */
export function solveRate({ flows, lo = -0.9, hi = 5, tolerance = 1e-10, maxIter = 300 }) {
    const npv = (rate) => pvOf(flows, rate);
    let low = lo;
    let high = hi;
    let fLow = npv(low);
    let fHigh = npv(high);
    if (fLow * fHigh > 0) {
        throw new LeaseInputError(
            'Cannot solve an implicit rate for these cash flows (no sign change). Check the fair value and payments.',
        );
    }
    for (let i = 0; i < maxIter; i += 1) {
        const mid = (low + high) / 2;
        const fMid = npv(mid);
        if (Math.abs(fMid) < tolerance || (high - low) / 2 < tolerance) return mid;
        if (fLow * fMid <= 0) {
            high = mid;
            fHigh = fMid;
        } else {
            low = mid;
            fLow = fMid;
        }
    }
    return (low + high) / 2;
}

/* ------------------------------------------------------------------ */
/* Lease classification (NFRS 16.63 / NFRS 105 finance tests)          */
/* ------------------------------------------------------------------ */

export const DEFAULT_THRESHOLDS = {
    /** "Major part" of the economic life — default 75%. */
    majorPart: 0.75,
    /** "Substantially all" of the fair value — default 95%. */
    substantiallyAll: 0.95,
};

/**
 * Run the five classification tests shared by NFRS 16 (lessee, para 63) and
 * the NFRS 105 / IAS 17 finance-lease tests for lessors.
 *
 * @param {object}  p
 * @param {number}  p.presentValue        PV of lease payments (+ residual where applicable)
 * @param {number}  p.fairValue           Fair value of the underlying asset
 * @param {number}  p.leaseTermPeriods    Contracted lease term
 * @param {number}  p.economicLifePeriods Remaining economic life
 * @param {boolean} p.transferOfOwnership Ownership transfers at the end of the term
 * @param {boolean} p.purchaseOptionCertain A purchase option the lessee is reasonably certain to exercise
 * @param {boolean} p.specializedAsset    Asset so specialised only the lessee can use it without major modification
 * @returns {{ verdict: 'finance'|'operating', tests: object[] }}
 */
export function classifyLease({
    presentValue,
    fairValue,
    leaseTermPeriods,
    economicLifePeriods,
    transferOfOwnership = false,
    purchaseOptionCertain = false,
    specializedAsset = false,
    thresholds = DEFAULT_THRESHOLDS,
}) {
    const pv = assertFinite('Present value of lease payments', presentValue, { min: 0 });
    const fv = assertFinite('Fair value of the asset', fairValue, { min: 0 });
    const term = assertFinite('Lease term', leaseTermPeriods, { min: 0 });
    const life = assertFinite('Economic life', economicLifePeriods, { min: 0 });

    const lifeRatio = life > 0 ? term / life : 0;
    const valueRatio = fv > 0 ? pv / fv : 0;

    const tests = [
        {
            key: 'transfer',
            name: 'Ownership transfers at the end of the lease term',
            criterion: 'The contract specifies a transfer of ownership',
            observed: transferOfOwnership ? 'Yes' : 'No',
            threshold: 'Yes',
            met: Boolean(transferOfOwnership),
        },
        {
            key: 'purchase',
            name: 'Purchase option the lessee is reasonably certain to exercise',
            criterion: 'Bargain option or economic incentive with reasonable certainty',
            observed: purchaseOptionCertain ? 'Yes' : 'No',
            threshold: 'Yes',
            met: Boolean(purchaseOptionCertain),
        },
        {
            key: 'term',
            name: 'Lease term is a major part of the economic life',
            criterion: 'Lease term ÷ remaining economic life',
            observed: `${term} ÷ ${life} = ${(lifeRatio * 100).toFixed(1)}%`,
            threshold: `≥ ${(thresholds.majorPart * 100).toFixed(0)}%`,
            met: life > 0 && lifeRatio >= thresholds.majorPart - 1e-9,
        },
        {
            key: 'value',
            name: 'Present value of payments is substantially all of fair value',
            criterion: 'PV of lease payments ÷ fair value',
            observed: `${pv.toFixed(2)} ÷ ${fv.toFixed(2)} = ${(valueRatio * 100).toFixed(1)}%`,
            threshold: `≥ ${(thresholds.substantiallyAll * 100).toFixed(0)}%`,
            met: fv > 0 && valueRatio >= thresholds.substantiallyAll - 1e-9,
        },
        {
            key: 'specialized',
            name: 'Asset is specialised — only the lessee can use it without major modification',
            criterion: 'Nature of the underlying asset',
            observed: specializedAsset ? 'Yes' : 'No',
            threshold: 'Yes',
            met: Boolean(specializedAsset),
        },
    ];

    const verdict = tests.some((test) => test.met) ? 'finance' : 'operating';
    return {
        verdict,
        tests,
        ratios: {
            lifeRatioPct: roundTo(lifeRatio * 100, 4),
            valueRatioPct: roundTo(valueRatio * 100, 4),
        },
    };
}

/* ------------------------------------------------------------------ */
/* Lessee schedule — NFRS 16                                           */
/* ------------------------------------------------------------------ */

/**
 * Normalise and validate the lessee input block.
 * The public builders accept a loosely-shaped "raw" object from the UI or API.
 */
function normalizeLesseeInput(raw) {
    const f = frequency(raw.frequency);
    const termMonths = assertFinite('Lease term', raw.termMonths, { min: 1, max: 1200 });
    const usefulLifeMonths = assertFinite('Useful life', raw.usefulLifeMonths, { min: 0, max: 2400 });
    if (usefulLifeMonths > 0 && usefulLifeMonths < termMonths) {
        // Allowed (ROU depreciates over the shorter period), but the engine
        // needs both expressed in schedule periods.
    }

    const nExact = termMonths / f.months;
    const n = Math.round(nExact);
    if (n < 1) throw new LeaseInputError('The lease term is shorter than one payment period.');
    if (Math.abs(nExact - n) > 1e-9) {
        throw new LeaseInputError(
            `Lease term (${termMonths} months) must be a whole number of ${f.label.toLowerCase()} periods.`,
        );
    }

    const lifeExact = usefulLifeMonths / f.months;
    const usefulLifePeriods = usefulLifeMonths === 0 ? 0 : Math.round(lifeExact);
    if (usefulLifeMonths > 0 && Math.abs(lifeExact - usefulLifePeriods) > 1e-9) {
        throw new LeaseInputError(
            `Useful life (${usefulLifeMonths} months) must be a whole number of ${f.label.toLowerCase()} periods.`,
        );
    }

    const due = raw.paymentTiming !== 'arrears'; // default: in advance
    const r = periodicRate({
        annualRatePct: raw.discountRatePct,
        perYear: f.perYear,
        basis: raw.rateBasis ?? 'nominal',
    });

    const levelPayment = assertFinite('Lease payment', raw.payment, { min: 0, max: 1e12 });
    const firstPayment = raw.firstPayment == null || raw.firstPayment === ''
        ? levelPayment
        : assertFinite('First lease payment', raw.firstPayment, { min: 0, max: 1e12 });

    const balloon = assertFinite('Balloon / final payment', raw.balloon ?? 0, { min: 0, max: 1e12 });
    const residualExpected = assertFinite(
        'Residual value guarantee expected to be owed', raw.residualExpected ?? 0, { min: 0, max: 1e12 },
    );
    const purchaseCertain = Boolean(raw.purchaseOptionCertain);
    const purchasePrice = purchaseCertain
        ? assertFinite('Purchase option price', raw.purchasePrice ?? 0, { min: 0, max: 1e12 })
        : 0;

    const fairValue = assertFinite('Fair value of the asset', raw.fairValue ?? 0, { min: 0, max: 1e13 });
    const idc = assertFinite('Initial direct costs', raw.initialDirectCosts ?? 0, { min: 0, max: 1e12 });
    const incentives = assertFinite('Lease incentives', raw.leaseIncentives ?? 0, { min: 0, max: 1e12 });
    const restoration = assertFinite('Restoration / decommissioning costs', raw.restorationObligation ?? 0, { min: 0, max: 1e12 });

    return {
        name: String(raw.name ?? 'Lease').trim() || 'Lease',
        assetClass: String(raw.assetClass ?? '').trim(),
        commencement: parseDate(raw.commencementDate),
        f,
        n,
        usefulLifePeriods,
        due,
        r,
        levelPayment,
        firstPayment,
        balloon,
        residualExpected,
        purchasePrice,
        purchaseCertain,
        fairValue,
        idc,
        incentives,
        restoration,
        transferOfOwnership: Boolean(raw.transferOfOwnership),
        specializedAsset: Boolean(raw.specializedAsset),
        thresholds: raw.thresholds ?? DEFAULT_THRESHOLDS,
    };
}

/**
 * Build the complete lessee measurement pack:
 * lease liability, ROU asset, classification, per-period schedule and
 * the disclosure quantities NFRS 16 asks for.
 *
 * Timing convention
 *   • 'advance'  — n level payments at t = 0 .. n-1 (annuity due),
 *   • 'arrears'  — n level payments at t = 1 .. n   (ordinary annuity),
 *   • balloon / residual-expected / purchase price all fall due at t = n.
 * The first payment may be overridden (deposit-style first rental).
 */
export function buildLesseeSchedule(raw) {
    const input = normalizeLesseeInput(raw);
    const {
        f, n, due, r, levelPayment, firstPayment,
        balloon, residualExpected, purchasePrice, purchaseCertain,
    } = input;

    /* -- Lease payments at each point in time -------------------------- */
    const otherAtEnd = round2(balloon + residualExpected + purchasePrice);

    const cashflows = [];
    for (let i = 0; i < n; i += 1) {
        const t = due ? i : i + 1;
        const amount = i === 0 ? firstPayment : levelPayment;
        cashflows.push({ t, amount });
    }
    if (otherAtEnd > 0) cashflows.push({ t: n, amount: otherAtEnd });

    const leasePaymentsUndiscounted = round2(
        cashflows.reduce((sum, flow) => sum + flow.amount, 0),
    );
    const liability0 = round2(pvOf(cashflows, r));
    const prepaidAtCommencement = due ? round2(firstPayment) : 0;

    /* -- Right-of-use asset ------------------------------------------- */
    const rou0 = round2(
        liability0 + prepaidAtCommencement + input.idc + input.restoration - input.incentives,
    );

    /* -- Classification ------------------------------------------------ */
    const classification = classifyLease({
        presentValue: liability0,
        fairValue: input.fairValue,
        leaseTermPeriods: n,
        economicLifePeriods: input.usefulLifePeriods,
        transferOfOwnership: input.transferOfOwnership,
        purchaseOptionCertain: input.purchaseCertain,
        specializedAsset: input.specializedAsset,
        thresholds: input.thresholds,
    });

    /* -- Depreciation horizon ----------------------------------------- */
    // Transfer of ownership or a reasonably-certain purchase option →
    // depreciate the ROU over its useful life; otherwise over the shorter of
    // lease term and useful life.
    const overUsefulLife = input.transferOfOwnership || input.purchaseCertain;
    let depPeriods;
    if (overUsefulLife) {
        depPeriods = input.usefulLifePeriods > 0 ? input.usefulLifePeriods : n;
    } else {
        depPeriods = input.usefulLifePeriods > 0 ? Math.min(n, input.usefulLifePeriods) : n;
    }

    const isFinance = classification.verdict === 'finance';

    /* -- Periodic lease cost (operating classification) ---------------- */
    const totalLeaseCost = round2(leasePaymentsUndiscounted + input.idc - input.incentives);
    const operatingCostPerPeriod = isFinance ? 0 : round2(totalLeaseCost / n);

    /* -- Build the schedule ------------------------------------------- */
    const rows = [];
    let liability = liability0;
    let rou = rou0;
    let totalInterest = 0;
    let totalDepreciation = 0;
    let roundingAdjustment = 0;

    for (let i = 1; i <= n; i += 1) {
        const periodStart = addMonths(input.commencement, (i - 1) * f.months);
        const periodEnd = addMonths(input.commencement, i * f.months);

        // Rent payment falling in this period: at the start (advance) or end (arrears).
        let rent = i === 1 ? firstPayment : levelPayment;
        const other = i === n ? otherAtEnd : 0;

        const opening = liability;
        // 'advance': rent is paid at the start of the period, so interest
        // accrues on the post-payment balance; 'arrears': on the full opening.
        const interest = due ? round2((opening - rent) * r) : round2(opening * r);

        // Final period: absorb rounding drift in the last rent payment so the
        // liability closes at exactly zero (spreadsheets do the same).
        let closing = round2(opening + interest - rent - other);
        if (i === n) {
            const drift = round2(closing);
            if (drift !== 0) {
                const adjustedRent = round2(rent + drift);
                if (adjustedRent >= 0) {
                    roundingAdjustment = drift;
                    rent = adjustedRent;
                    closing = 0;
                }
            }
        }

        /* ROU asset */
        const rouOpening = rou;
        let rouAmort;
        if (isFinance) {
            rouAmort = i <= depPeriods ? round2(rou0 / depPeriods) : 0;
            if (i === depPeriods) rouAmort = round2(rouOpening); // close exactly
        } else {
            // Single straight-line lease cost; ROU amortisation is the plug
            // after interest (NFRS 16.55 model).
            rouAmort = round2(operatingCostPerPeriod - interest);
            if (i === n) rouAmort = round2(rouOpening);
        }
        const rouClosing = round2(rouOpening - rouAmort);

        /* P&L */
        const financeCost = interest;
        const depreciation = isFinance ? rouAmort : rouAmort;
        const leaseCost = isFinance ? 0 : operatingCostPerPeriod;
        const totalExpense = isFinance ? round2(financeCost + depreciation) : leaseCost;

        totalInterest = round2(totalInterest + interest);
        totalDepreciation = round2(totalDepreciation + rouAmort);

        rows.push({
            index: i,
            dateStart: periodStart,
            dateEnd: periodEnd,
            opening,
            interest,
            payment: rent,
            otherPayment: other,
            closing,
            rouOpening,
            rouAmort,
            rouClosing,
            financeCost,
            depreciation,
            leaseCost,
            totalExpense,
        });

        liability = closing;
        rou = rouClosing;
    }

    const totalCashOutflow = round2(
        rows.reduce((sum, row) => sum + row.payment + row.otherPayment, 0),
    );

    return {
        kind: 'lessee',
        input,
        classification,
        summary: {
            leaseLiability: liability0,
            rouAsset: rou0,
            prepaidRent: prepaidAtCommencement,
            initialDirectCosts: round2(input.idc),
            leaseIncentives: round2(input.incentives),
            restorationObligation: round2(input.restoration),
            leasePaymentsUndiscounted,
            totalInterest,
            totalDepreciation,
            totalCashOutflow,
            totalLeaseCost,
            financeCharge: totalInterest,
            roundingAdjustment: round2(roundingAdjustment),
            discountRate: {
                periodicPct: roundTo(r * 100, 6),
                ...annualise(r, f.perYear),
            },
            periods: n,
            perYear: f.perYear,
            paymentTiming: due ? 'advance' : 'arrears',
            classification: classification.verdict,
            depPeriods,
            operatingCostPerPeriod,
        },
        rows,
    };
}

/* ------------------------------------------------------------------ */
/* Lessor schedule — NFRS 105                                          */
/* ------------------------------------------------------------------ */

function normalizeLessorInput(raw) {
    const f = frequency(raw.frequency);
    const termMonths = assertFinite('Lease term', raw.termMonths, { min: 1, max: 1200 });
    const nExact = termMonths / f.months;
    const n = Math.round(nExact);
    if (n < 1) throw new LeaseInputError('The lease term is shorter than one payment period.');
    if (Math.abs(nExact - n) > 1e-9) {
        throw new LeaseInputError(
            `Lease term (${termMonths} months) must be a whole number of ${f.label.toLowerCase()} periods.`,
        );
    }

    const due = raw.paymentTiming !== 'arrears';
    const levelPayment = assertFinite('Lease payment', raw.payment, { min: 0, max: 1e12 });
    const firstPayment = raw.firstPayment == null || raw.firstPayment === ''
        ? levelPayment
        : assertFinite('First lease payment', raw.firstPayment, { min: 0, max: 1e12 });
    const balloon = assertFinite('Balloon / final payment', raw.balloon ?? 0, { min: 0, max: 1e12 });

    const residualTotal = assertFinite('Residual value (total)', raw.residualValue ?? 0, { min: 0, max: 1e12 });
    const residualGuaranteed = assertFinite('Residual value guaranteed', raw.residualGuaranteed ?? 0, { min: 0, max: residualTotal });
    const residualUnguaranteed = round2(residualTotal - residualGuaranteed);

    const fairValue = assertFinite('Fair value of the asset', raw.fairValue ?? 0, { min: 0, max: 1e13 });
    const cost = assertFinite('Cost / carrying amount of the asset', raw.costOfAsset ?? 0, { min: 0, max: 1e13 });
    const usefulLifeMonths = assertFinite('Useful life', raw.usefulLifeMonths ?? termMonths, { min: 1, max: 2400 });

    return {
        name: String(raw.name ?? 'Lease').trim() || 'Lease',
        assetClass: String(raw.assetClass ?? '').trim(),
        commencement: parseDate(raw.commencementDate),
        f,
        n,
        due,
        levelPayment,
        firstPayment,
        balloon,
        residualTotal,
        residualGuaranteed,
        residualUnguaranteed,
        fairValue,
        cost,
        usefulLifeMonths,
        isManufacturerDealer: Boolean(raw.isManufacturerDealer),
        purchaseOptionCertain: Boolean(raw.purchaseOptionCertain),
        transferOfOwnership: Boolean(raw.transferOfOwnership),
        specializedAsset: Boolean(raw.specializedAsset),
        thresholds: raw.thresholds ?? DEFAULT_THRESHOLDS,
    };
}

/**
 * Build the lessor measurement pack:
 * classification, implicit rate, gross/net investment, unearned finance
 * income, the net-investment schedule and (for sales-type leases) the
 * selling profit. Operating leases get a straight-line income schedule.
 */
export function buildLessorSchedule(raw) {
    const input = normalizeLessorInput(raw);
    const {
        f, n, due, levelPayment, firstPayment, balloon,
        residualGuaranteed, residualUnguaranteed,
    } = input;

    /* -- Lease payments receivable (t = 0/1 … n) ---------------------- */
    const cashflows = [];
    for (let i = 0; i < n; i += 1) {
        const t = due ? i : i + 1;
        const amount = i === 0 ? firstPayment : levelPayment;
        cashflows.push({ t, amount });
    }
    if (balloon > 0) cashflows.push({ t: n, amount: balloon });
    if (residualGuaranteed > 0) cashflows.push({ t: n, amount: residualGuaranteed });

    const leasePaymentsUndiscounted = round2(
        cashflows.reduce((sum, flow) => sum + flow.amount, 0),
    );

    /* -- Implicit rate (discounts payments + both residual parts to FV) */
    const basisValue = input.fairValue > 0 ? input.fairValue : input.cost;
    if (basisValue <= 0) {
        throw new LeaseInputError('Enter the fair value (or cost) of the asset so the implicit rate can be solved.');
    }
    const irrFlows = [{ t: 0, amount: -basisValue }, ...cashflows];
    if (residualUnguaranteed > 0) irrFlows.push({ t: n, amount: residualUnguaranteed });
    const r = solveRate({ flows: irrFlows });

    /* -- Investment amounts ------------------------------------------- */
    // Gross investment = undiscounted lease payments + unguaranteed residual.
    const grossInvestment = round2(leasePaymentsUndiscounted + residualUnguaranteed);
    const netInvestment = round2(
        pvOf(cashflows, r) + residualUnguaranteed * discountFactor(n, r),
    );
    const unearnedFinanceIncome = round2(grossInvestment - netInvestment);

    /* -- Classification ----------------------------------------------- */
    // The "substantially all" test compares the PV of lease payments (which
    // include residual guarantees, but NOT the unguaranteed residual) with the
    // fair value of the asset.
    const pvPaymentsForTest = round2(pvOf(cashflows, r));
    const classification = classifyLease({
        presentValue: pvPaymentsForTest,
        fairValue: input.fairValue > 0 ? input.fairValue : input.cost,
        leaseTermPeriods: n,
        economicLifePeriods: Math.round(input.usefulLifeMonths / f.months),
        transferOfOwnership: input.transferOfOwnership,
        purchaseOptionCertain: input.purchaseOptionCertain,
        specializedAsset: input.specializedAsset,
        thresholds: input.thresholds,
    });
    const isFinance = classification.verdict === 'finance';

    /* -- Sales-type vs direct-financing economics ---------------------- */
    const sellingProfit = isFinance && input.isManufacturerDealer
        ? round2(netInvestment - input.cost)
        : 0;
    const deferredSellingProfit = isFinance && !input.isManufacturerDealer
        ? round2(netInvestment - input.cost)
        : 0;

    /* -- Schedules ----------------------------------------------------- */
    const rows = [];
    let investment = netInvestment;
    let totalInterestIncome = 0;

    if (isFinance) {
        for (let i = 1; i <= n; i += 1) {
            const periodStart = addMonths(input.commencement, (i - 1) * f.months);
            const periodEnd = addMonths(input.commencement, i * f.months);

            let rent = i === 1 ? firstPayment : levelPayment;
            // Guaranteed residual is cash collected; the unguaranteed residual is
            // the non-cash realisation of the net investment at the end of the term.
            const other = i === n ? round2(balloon + residualGuaranteed + residualUnguaranteed) : 0;

            const opening = investment;
            let interestIncome;
            if (due) interestIncome = round2((opening - rent) * r);
            else interestIncome = round2(opening * r);

            let closing = round2(opening + interestIncome - rent - other);
            if (i === n) {
                const drift = round2(closing);
                if (drift !== 0) {
                    const adjustedRent = round2(rent + drift);
                    if (adjustedRent >= 0) {
                        rent = adjustedRent;
                        closing = 0;
                    }
                }
            }

            totalInterestIncome = round2(totalInterestIncome + interestIncome);
            rows.push({
                index: i,
                dateStart: periodStart,
                dateEnd: periodEnd,
                opening,
                interestIncome,
                payment: rent,
                otherReceipt: other,
                closing,
                leaseIncome: 0,
                depreciation: 0,
            });
            investment = closing;
        }
    } else {
        // Operating lease: straight-line lease income, depreciation of the asset.
        const totalLeaseIncome = round2(leasePaymentsUndiscounted);
        const incomePerPeriod = round2(totalLeaseIncome / n);
        const lifePeriods = Math.max(1, Math.round(input.usefulLifeMonths / f.months));
        const depreciableBase = round2(input.cost - input.residualTotal);
        const depreciationPerPeriod = round2(depreciableBase / lifePeriods);

        for (let i = 1; i <= n; i += 1) {
            const periodStart = addMonths(input.commencement, (i - 1) * f.months);
            const periodEnd = addMonths(input.commencement, i * f.months);
            const rent = i === 1 ? firstPayment : levelPayment;
            rows.push({
                index: i,
                dateStart: periodStart,
                dateEnd: periodEnd,
                opening: 0,
                interestIncome: 0,
                payment: rent,
                otherReceipt: i === n ? round2(balloon + residualUnguaranteed + residualGuaranteed) : 0,
                closing: 0,
                leaseIncome: incomePerPeriod,
                depreciation: depreciationPerPeriod,
                totalIncome: incomePerPeriod,
            });
            totalInterestIncome = round2(totalInterestIncome + incomePerPeriod);
        }
    }

    return {
        kind: 'lessor',
        input,
        classification,
        summary: {
            netInvestment,
            grossInvestment,
            unearnedFinanceIncome,
            implicitRate: {
                periodicPct: roundTo(r * 100, 6),
                ...annualise(r, f.perYear),
            },
            leasePaymentsUndiscounted,
            residualTotal: round2(input.residualTotal),
            residualGuaranteed: round2(input.residualGuaranteed),
            residualUnguaranteed,
            sellingProfit,
            deferredSellingProfit,
            totalInterestIncome,
            costOfAsset: round2(input.cost),
            fairValue: round2(input.fairValue),
            periods: n,
            perYear: f.perYear,
            paymentTiming: due ? 'advance' : 'arrears',
            classification: classification.verdict,
            leaseIncomePerPeriod: isFinance ? 0 : round2(leasePaymentsUndiscounted / n),
        },
        rows,
    };
}

/* ------------------------------------------------------------------ */
/* Maturity analysis & aggregation (disclosure support)                */
/* ------------------------------------------------------------------ */

/**
 * NFRS 16.58 / NFRS 105 maturity analysis: undiscounted future payments by
 * time bucket, reconciled to the balance-sheet carrying amount.
 *
 * @param {object[]} rows        Schedule rows (lessee or lessor).
 * @param {number}   perYear     Payments per year.
 * @param {number}   carrying    Liability (lessee) or net investment (lessor) at commencement.
 * @param {number}   rate        Periodic discount rate (for the interest reconciliation).
 */
export function maturityAnalysis({ rows, perYear, carrying, rate }) {
    const bucketCount = 5;
    const buckets = Array.from({ length: bucketCount + 1 }, (_, k) => ({
        label: k < bucketCount
            ? `Not later than ${k + 1} year${k === 0 ? '' : 's'}`
            : 'Thereafter',
        amount: 0,
    }));

    for (const row of rows) {
        const undiscounted = round2(row.payment + (row.otherPayment ?? row.otherReceipt ?? 0));
        if (undiscounted === 0) continue;
        const yearIndex = Math.ceil(row.index / perYear) - 1;
        buckets[Math.min(yearIndex, bucketCount)].amount = round2(
            buckets[Math.min(yearIndex, bucketCount)].amount + undiscounted,
        );
    }

    const total = round2(buckets.reduce((sum, bucket) => sum + bucket.amount, 0));
    return {
        buckets: buckets.map((bucket) => ({ ...bucket, amount: round2(bucket.amount) })),
        totalUndiscounted: total,
        carrying,
        unrecognisedInterest: round2(total - carrying),
        periodicRatePct: roundTo(rate * 100, 6),
    };
}

/**
 * Aggregate schedule rows into yearly buckets: balances are taken at the end
 * of the bucket, flows are summed. Column names come from the schedule kind.
 */
export function aggregateRows(rows, perYear, kind = 'lessee') {
    const buckets = new Map();
    for (const row of rows) {
        const year = Math.ceil(row.index / perYear);
        if (!buckets.has(year)) {
            buckets.set(year, {
                label: `Year ${year}`,
                periods: 0,
                interest: 0,
                payment: 0,
                otherPayment: 0,
                rouAmort: 0,
                leaseCost: 0,
                totalExpense: 0,
                interestIncome: 0,
                leaseIncome: 0,
                depreciation: 0,
                closing: row.closing,
                rouClosing: row.rouClosing,
                dateEnd: row.dateEnd,
            });
        }
        const bucket = buckets.get(year);
        bucket.periods += 1;
        bucket.interest = round2(bucket.interest + (row.interest ?? 0));
        bucket.payment = round2(bucket.payment + (row.payment ?? 0));
        bucket.otherPayment = round2(bucket.otherPayment + (row.otherPayment ?? 0));
        bucket.rouAmort = round2(bucket.rouAmort + (row.rouAmort ?? 0));
        bucket.leaseCost = round2(bucket.leaseCost + (row.leaseCost ?? 0));
        bucket.totalExpense = round2(bucket.totalExpense + (row.totalExpense ?? 0));
        bucket.interestIncome = round2(bucket.interestIncome + (row.interestIncome ?? 0));
        bucket.leaseIncome = round2(bucket.leaseIncome + (row.leaseIncome ?? 0));
        bucket.depreciation = round2(bucket.depreciation + (row.depreciation ?? 0));
        bucket.closing = row.closing;
        bucket.rouClosing = row.rouClosing;
        bucket.dateEnd = row.dateEnd;
    }
    return [...buckets.values()];
}

/* ------------------------------------------------------------------ */
/* CSV export                                                          */
/* ------------------------------------------------------------------ */

function csvEscape(value) {
    const text = value instanceof Date
        ? formatDate(value)
        : String(value ?? '');
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Render [{label, value}] columns and row objects to CSV text. */
export function toCSV(columns, rows) {
    const header = columns.map((column) => csvEscape(column.label)).join(',');
    const lines = rows.map((row) => columns.map((column) => {
        const value = typeof column.value === 'function' ? column.value(row) : row[column.value];
        return csvEscape(value);
    }).join(','));
    return [header, ...lines].join('\n');
}

/** Standard column sets for the built-in schedules. */
export const CSV_COLUMNS = {
    lessee: [
        { label: '#', value: 'index' },
        { label: 'Period end', value: (row) => formatDate(row.dateEnd) },
        { label: 'Opening liability', value: 'opening' },
        { label: 'Interest (finance cost)', value: 'interest' },
        { label: 'Lease payment', value: 'payment' },
        { label: 'Other payment', value: 'otherPayment' },
        { label: 'Closing liability', value: 'closing' },
        { label: 'Opening ROU', value: 'rouOpening' },
        { label: 'ROU amortisation', value: 'rouAmort' },
        { label: 'Closing ROU', value: 'rouClosing' },
        { label: 'Depreciation', value: 'depreciation' },
        { label: 'Lease cost (operating)', value: 'leaseCost' },
        { label: 'Total expense', value: 'totalExpense' },
    ],
    lessor: [
        { label: '#', value: 'index' },
        { label: 'Period end', value: (row) => formatDate(row.dateEnd) },
        { label: 'Opening net investment', value: 'opening' },
        { label: 'Interest income', value: 'interestIncome' },
        { label: 'Payment received', value: 'payment' },
        { label: 'Other receipt (residual)', value: 'otherReceipt' },
        { label: 'Closing net investment', value: 'closing' },
        { label: 'Lease income (operating)', value: 'leaseIncome' },
        { label: 'Depreciation', value: 'depreciation' },
    ],
};

/* ------------------------------------------------------------------ */
/* Worked examples (used by the UI "Load example" button)              */
/* ------------------------------------------------------------------ */

/**
 * A demonstration finance lease: machinery at fair value 5,000,000 over
 * 5 years, paid monthly in advance at the implicit fair-value rate. The
 * payment is solved so the lease liability equals the fair value exactly.
 */
export function workedExample() {
    const fairValue = 5_000_000;
    const termMonths = 60;
    const ratePct = 10;
    const f = FREQUENCIES.monthly;
    const r = periodicRate({ annualRatePct: ratePct, perYear: f.perYear, basis: 'nominal' });
    const payment = round2(solveLevelPayment({ pv: fairValue, n: termMonths / f.months, r, due: true }));

    const lessee = {
        name: 'Machinery lease — demonstration',
        assetClass: 'Plant & machinery (construction excavator)',
        commencementDate: '2026-01-01',
        termMonths,
        usefulLifeMonths: 84,
        payment,
        firstPayment: payment,
        balloon: 0,
        residualExpected: 0,
        purchasePrice: 0,
        purchaseOptionCertain: false,
        paymentTiming: 'advance',
        frequency: 'monthly',
        discountRatePct: ratePct,
        rateBasis: 'nominal',
        fairValue,
        initialDirectCosts: 50_000,
        leaseIncentives: 0,
        restorationObligation: 0,
        transferOfOwnership: false,
        specializedAsset: false,
    };

    const lessor = {
        ...lessee,
        costOfAsset: 4_400_000,
        // A modest unguaranteed residual keeps the PV of lease payments at
        // ~98% of fair value — the substantially-all test drives the finance
        // classification, exactly as in the NFRS 105 guidance.
        residualValue: 200_000,
        residualGuaranteed: 0,
        usefulLifeMonths: 84,
        isManufacturerDealer: true,
    };

    return { lessee, lessor };
}
