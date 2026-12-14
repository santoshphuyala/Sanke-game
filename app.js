/**
 * app.js — DOM wiring for the NFRS Lease Calculator.
 *
 * Reads the workspace forms, calls the pure engine in lease.js, and renders
 * KPI cards, SVG charts, schedules, classification tests, journal entries and
 * disclosure notes. No dependencies; state (inputs, theme, currency) persists
 * in localStorage.
 */

import {
    CSV_COLUMNS,
    FREQUENCIES,
    LeaseInputError,
    aggregateRows,
    buildLesseeSchedule,
    buildLessorSchedule,
    formatMonthYear,
    maturityAnalysis,
    toCSV,
    workedExample,
} from './lease.js';

/* ------------------------------------------------------------------ */
/* Tiny helpers                                                        */
/* ------------------------------------------------------------------ */

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

const escapeHtml = (text) => String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const num = (id) => {
    const raw = $(`#${id}`).value.trim();
    if (raw === '') return NaN;
    return Number(raw);
};
const num0 = (id) => {
    const raw = $(`#${id}`).value.trim();
    return raw === '' ? 0 : Number(raw);
};
const str = (id) => $(`#${id}`).value;
const chk = (id) => $(`#${id}`).checked;

/* ------------------------------------------------------------------ */
/* Formatting                                                          */
/* ------------------------------------------------------------------ */

const state = {
    currency: { code: 'NPR', symbol: 'Rs' },
    view: { lessee: 'period', lessor: 'period' },
};

function money(value, dp = 2) {
    const n = Number(value);
    if (!Number.isFinite(n)) return '—';
    const formatted = new Intl.NumberFormat('en-US', {
        minimumFractionDigits: dp,
        maximumFractionDigits: dp,
    }).format(n);
    return `${state.currency.symbol} ${formatted}`;
}

function compact(value) {
    const n = Number(value);
    const abs = Math.abs(n);
    if (abs >= 1e6) return `${(n / 1e6).toFixed(abs >= 1e7 ? 0 : 1)}M`;
    if (abs >= 1e3) return `${(n / 1e3).toFixed(abs >= 1e5 ? 0 : 1)}K`;
    return n.toFixed(0);
}

const pct = (value, dp = 2) => `${Number(value).toFixed(dp)}%`;

/* ------------------------------------------------------------------ */
/* SVG charts (hand-rolled)                                            */
/* ------------------------------------------------------------------ */

const CHART_W = 820;

/**
 * Area / line chart. `series` = [{ name, color, values:[...] }], shared labels.
 * Point markers carry <title> tooltips; the first series gets a gradient fill.
 */
function lineChart({ series, labels, height = 300 }) {
    const pad = { left: 68, right: 18, top: 16, bottom: 34 };
    const w = CHART_W;
    const h = height;
    const plotW = w - pad.left - pad.right;
    const plotH = h - pad.top - pad.bottom;

    const values = series.flatMap((s) => s.values);
    const maxVal = Math.max(...values, 0);
    const minVal = Math.min(...values, 0);
    const span = (maxVal - minVal) || 1;
    const niceMax = maxVal + span * 0.08;
    const niceMin = minVal < 0 ? minVal - span * 0.08 : 0;

    const x = (i) => pad.left + (labels.length === 1 ? plotW / 2 : (i / (labels.length - 1)) * plotW);
    const y = (v) => pad.top + plotH - ((v - niceMin) / (niceMax - niceMin)) * plotH;

    const gridLines = 4;
    let grid = '';
    for (let g = 0; g <= gridLines; g += 1) {
        const value = niceMin + ((niceMax - niceMin) * g) / gridLines;
        const yy = y(value);
        grid += `<line x1="${pad.left}" y1="${yy.toFixed(1)}" x2="${w - pad.right}" y2="${yy.toFixed(1)}" class="grid-line"/>`;
        grid += `<text x="${pad.left - 10}" y="${(yy + 4).toFixed(1)}" class="axis-label" text-anchor="end">${compact(value)}</text>`;
    }

    const labelStep = Math.max(1, Math.ceil(labels.length / 10));
    let xLabels = '';
    labels.forEach((label, i) => {
        if (i % labelStep !== 0 && i !== labels.length - 1) return;
        xLabels += `<text x="${x(i).toFixed(1)}" y="${h - 10}" class="axis-label" text-anchor="middle">${escapeHtml(label)}</text>`;
    });

    const defs = series.map((s, si) => `
        <linearGradient id="grad-${si}" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="${s.color}" stop-opacity="0.32"/>
            <stop offset="100%" stop-color="${s.color}" stop-opacity="0.02"/>
        </linearGradient>`).join('');

    const paths = series.map((s, si) => {
        const points = s.values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
        const area = si === 0
            ? `<polygon points="${x(0).toFixed(1)},${y(niceMin).toFixed(1)} ${points} ${x(s.values.length - 1).toFixed(1)},${y(niceMin).toFixed(1)}" fill="url(#grad-${si})"/>`
            : '';
        const step = Math.max(1, Math.ceil(s.values.length / 24));
        const dots = s.values.map((v, i) => {
            if (i % step !== 0 && i !== s.values.length - 1) return '';
            return `<circle cx="${x(i).toFixed(1)}" cy="${y(v).toFixed(1)}" r="3.4" fill="${s.color}"><title>${escapeHtml(labels[i])} — ${escapeHtml(s.name)}: ${escapeHtml(money(v))}</title></circle>`;
        }).join('');
        return `${area}<polyline points="${points}" fill="none" stroke="${s.color}" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round"/>${dots}`;
    }).join('');

    return `
        <svg viewBox="0 0 ${w} ${h}" role="img" aria-label="Line chart of carrying amounts over time">
            <style>
                .grid-line { stroke: var(--border); stroke-width: 1; stroke-dasharray: 3 5; }
                .axis-label { fill: var(--muted); font-size: 11.5px; font-family: var(--mono); }
            </style>
            <defs>${defs}</defs>
            ${grid}
            ${xLabels}
            ${paths}
        </svg>`;
}

/** Stacked bar chart. `stacks` = [{ name, color, values:[...] }]. */
function barChart({ stacks, labels, height = 300 }) {
    const pad = { left: 68, right: 18, top: 16, bottom: 34 };
    const w = CHART_W;
    const h = height;
    const plotW = w - pad.left - pad.right;
    const plotH = h - pad.top - pad.bottom;

    const totals = labels.map((_, i) => stacks.reduce((sum, s) => sum + (s.values[i] ?? 0), 0));
    const maxVal = Math.max(...totals, 0);
    const niceMax = maxVal * 1.12 || 1;

    const slot = plotW / labels.length;
    const barW = Math.min(64, slot * 0.52);
    const y = (v) => pad.top + plotH - (v / niceMax) * plotH;

    const gridLines = 4;
    let grid = '';
    for (let g = 0; g <= gridLines; g += 1) {
        const value = (niceMax * g) / gridLines;
        const yy = y(value);
        grid += `<line x1="${pad.left}" y1="${yy.toFixed(1)}" x2="${w - pad.right}" y2="${yy.toFixed(1)}" class="grid-line"/>`;
        grid += `<text x="${pad.left - 10}" y="${(yy + 4).toFixed(1)}" class="axis-label" text-anchor="end">${compact(value)}</text>`;
    }

    const bars = labels.map((label, i) => {
        const cx = pad.left + slot * i + slot / 2;
        let acc = 0;
        const segments = stacks.map((s) => {
            const v = s.values[i] ?? 0;
            const yTop = y(acc + v);
            const yBottom = y(acc);
            acc += v;
            if (v === 0) return '';
            return `<rect x="${(cx - barW / 2).toFixed(1)}" y="${yTop.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(1, yBottom - yTop).toFixed(1)}" rx="3" fill="${s.color}" opacity="0.92">
                <title>${escapeHtml(label)} — ${escapeHtml(s.name)}: ${escapeHtml(money(v))}</title>
            </rect>`;
        }).join('');
        return segments + `<text x="${cx.toFixed(1)}" y="${h - 10}" class="axis-label" text-anchor="middle">${escapeHtml(label)}</text>`;
    }).join('');

    return `
        <svg viewBox="0 0 ${w} ${h}" role="img" aria-label="Stacked bar chart over time">
            <style>
                .grid-line { stroke: var(--border); stroke-width: 1; stroke-dasharray: 3 5; }
                .axis-label { fill: var(--muted); font-size: 11.5px; font-family: var(--mono); }
            </style>
            ${grid}
            ${bars}
        </svg>`;
}

function legendHtml(items) {
    return items.map((item) => `
        <span class="legend-item">
            <span class="legend-swatch" style="background:${item.color}"></span>${escapeHtml(item.name)}
        </span>`).join('');
}

/* ------------------------------------------------------------------ */
/* Input reading                                                       */
/* ------------------------------------------------------------------ */

function readLessee() {
    return {
        name: str('lessee-name'),
        assetClass: str('lessee-asset'),
        commencementDate: str('lessee-start'),
        termMonths: num('lessee-term'),
        usefulLifeMonths: num('lessee-life'),
        payment: num('lessee-payment'),
        firstPayment: str('lessee-first').trim(),
        balloon: num0('lessee-balloon'),
        residualExpected: num0('lessee-residual'),
        purchasePrice: num0('lessee-purchase-price'),
        purchaseOptionCertain: chk('lessee-purchase-certain'),
        paymentTiming: str('lessee-timing'),
        frequency: str('lessee-freq'),
        discountRatePct: num('lessee-rate'),
        rateBasis: str('lessee-basis'),
        fairValue: num0('lessee-fv'),
        initialDirectCosts: num0('lessee-idc'),
        leaseIncentives: num0('lessee-incentive'),
        restorationObligation: num0('lessee-restoration'),
        transferOfOwnership: chk('lessee-transfer'),
        specializedAsset: chk('lessee-specialized'),
    };
}

function readLessor() {
    return {
        name: str('lessor-name'),
        assetClass: str('lessor-asset'),
        commencementDate: str('lessor-start'),
        termMonths: num('lessor-term'),
        usefulLifeMonths: num('lessor-life'),
        payment: num('lessor-payment'),
        firstPayment: str('lessor-first').trim(),
        balloon: num0('lessor-balloon'),
        paymentTiming: str('lessor-timing'),
        frequency: str('lessor-freq'),
        fairValue: num0('lessor-fv'),
        costOfAsset: num0('lessor-cost'),
        residualValue: num0('lessor-residual'),
        residualGuaranteed: num0('lessor-guaranteed'),
        isManufacturerDealer: chk('lessor-dealer'),
        transferOfOwnership: chk('lessor-transfer'),
        purchaseOptionCertain: chk('lessor-purchase-certain'),
        specializedAsset: chk('lessor-specialized'),
    };
}

/* ------------------------------------------------------------------ */
/* KPI cards                                                           */
/* ------------------------------------------------------------------ */

function renderKpis(container, items) {
    container.innerHTML = items.map((item) => `
        <div class="kpi ${item.tone ? `kpi-${item.tone}` : ''}">
            <span class="kpi-label">${escapeHtml(item.label)}</span>
            <span class="kpi-value">${item.valueHtml ?? escapeHtml(item.value)}</span>
            ${item.note ? `<span class="kpi-note">${item.note}</span>` : ''}
        </div>`).join('');
}

function classificationBadge(verdict, side) {
    const label = verdict === 'finance' ? 'Finance lease' : 'Operating lease';
    const badge = verdict === 'finance' ? 'badge-finance' : 'badge-operating';
    const note = side === 'lessee'
        ? 'Expense split: finance cost + depreciation' : 'Net investment method vs straight-line income';
    return { valueHtml: `<span class="badge ${badge}">${label}</span>`, note };
}

/* ------------------------------------------------------------------ */
/* Schedule tables                                                     */
/* ------------------------------------------------------------------ */

/** Bucket rows into groups of `size` periods (labels from the calendar dates). */
function bucketRows(rows, size) {
    if (size <= 1) return rows;
    const buckets = [];
    for (let i = 0; i < rows.length; i += size) {
        const chunk = rows.slice(i, i + size);
        const sum = (key) => chunk.reduce((total, row) => Math.round((total + (row[key] ?? 0)) * 100) / 100, 0);
        buckets.push({
            index: buckets.length + 1,
            dateStart: chunk[0].dateStart,
            dateEnd: chunk[chunk.length - 1].dateEnd,
            opening: chunk[0].opening,
            interest: sum('interest'),
            payment: sum('payment'),
            otherPayment: sum('otherPayment'),
            closing: chunk[chunk.length - 1].closing,
            rouOpening: chunk[0].rouOpening,
            rouAmort: sum('rouAmort'),
            rouClosing: chunk[chunk.length - 1].rouClosing,
            depreciation: sum('depreciation'),
            leaseCost: sum('leaseCost'),
            totalExpense: sum('totalExpense'),
            interestIncome: sum('interestIncome'),
            otherReceipt: sum('otherReceipt'),
            leaseIncome: sum('leaseIncome'),
        });
    }
    return buckets;
}

function viewSize(view, perYear) {
    if (view === 'quarterly') return perYear / 4;
    if (view === 'annual') return perYear;
    return 1;
}

function periodLabel(row, view) {
    if (view === 'period') return formatMonthYear(row.dateEnd);
    return `${formatMonthYear(row.dateStart)} – ${formatMonthYear(row.dateEnd)}`;
}

function renderSchedule(container, kind, result, view) {
    const perYear = result.summary.perYear;
    const size = viewSize(view, perYear);
    const rows = bucketRows(result.rows, size);
    const sum = (key) => result.rows.reduce((t, row) => Math.round((t + (row[key] ?? 0)) * 100) / 100, 0);

    const head = kind === 'lessee'
        ? ['#', 'Period', 'Opening liability', 'Interest', 'Payment', 'Other', 'Closing liability',
            'Opening ROU', 'ROU amort.', 'Closing ROU', 'Depreciation', 'Lease cost', 'Total expense']
        : ['#', 'Period', 'Opening net investment', 'Interest income', 'Payment', 'Other receipt', 'Closing net investment',
            'Lease income', 'Depreciation'];

    const body = rows.map((row) => (kind === 'lessee'
        ? `<tr>
            <td>${row.index}</td>
            <td>${escapeHtml(periodLabel(row, view))}</td>
            <td>${money(row.opening)}</td>
            <td class="col-interest">${money(row.interest)}</td>
            <td>${money(row.payment)}</td>
            <td>${money(row.otherPayment)}</td>
            <td><strong>${money(row.closing)}</strong></td>
            <td>${money(row.rouOpening)}</td>
            <td>${money(row.rouAmort)}</td>
            <td><strong>${money(row.rouClosing)}</strong></td>
            <td class="col-dep">${money(row.depreciation)}</td>
            <td>${money(row.leaseCost)}</td>
            <td class="col-total">${money(row.totalExpense)}</td>
        </tr>`
        : `<tr>
            <td>${row.index}</td>
            <td>${escapeHtml(periodLabel(row, view))}</td>
            <td>${money(row.opening)}</td>
            <td class="col-interest">${money(row.interestIncome)}</td>
            <td>${money(row.payment)}</td>
            <td>${money(row.otherReceipt)}</td>
            <td><strong>${money(row.closing)}</strong></td>
            <td>${money(row.leaseIncome)}</td>
            <td class="col-dep">${money(row.depreciation)}</td>
        </tr>`)).join('');

    const foot = kind === 'lessee'
        ? `<tr>
            <td colspan="2">Totals (${result.rows.length} periods)</td>
            <td></td>
            <td>${money(sum('interest'))}</td>
            <td>${money(sum('payment'))}</td>
            <td>${money(sum('otherPayment'))}</td>
            <td></td>
            <td></td>
            <td>${money(sum('rouAmort'))}</td>
            <td></td>
            <td>${money(sum('depreciation'))}</td>
            <td>${money(sum('leaseCost'))}</td>
            <td>${money(sum('totalExpense'))}</td>
        </tr>`
        : `<tr>
            <td colspan="2">Totals (${result.rows.length} periods)</td>
            <td></td>
            <td>${money(sum('interestIncome'))}</td>
            <td>${money(sum('payment'))}</td>
            <td>${money(sum('otherReceipt'))}</td>
            <td></td>
            <td>${money(sum('leaseIncome'))}</td>
            <td>${money(sum('depreciation'))}</td>
        </tr>`;

    container.innerHTML = `
        <table class="schedule">
            <thead><tr>${head.map((label) => `<th>${label}</th>`).join('')}</tr></thead>
            <tbody>${body}</tbody>
            <tfoot>${foot}</tfoot>
        </table>`;
}

function syncViewButtons(kind, perYear) {
    const group = $(`#${kind}-view`);
    for (const button of $$('.seg', group)) {
        const size = viewSize(button.dataset.view, perYear);
        const usable = size > 1 || button.dataset.view === 'period';
        button.disabled = !usable;
        button.classList.toggle('is-active', state.view[kind] === button.dataset.view);
        button.style.opacity = usable ? '' : '0.4';
        button.style.cursor = usable ? '' : 'not-allowed';
    }
    if (state.view[kind] !== 'period' && viewSize(state.view[kind], perYear) <= 1) {
        state.view[kind] = 'period';
        for (const button of $$('.seg', group)) {
            button.classList.toggle('is-active', button.dataset.view === 'period');
        }
    }
}

/* ------------------------------------------------------------------ */
/* Panel renderers                                                     */
/* ------------------------------------------------------------------ */

function renderLessee(result) {
    const { summary, classification, rows } = result;
    const badge = classificationBadge(summary.classification, 'lessee');

    renderKpis($('#lessee-kpis'), [
        {
            label: 'Lease liability',
            value: money(summary.leaseLiability),
            note: `PV of ${money(summary.leasePaymentsUndiscounted)} undiscounted · ${pct(summary.discountRate.periodicPct, 4)} per period`,
        },
        {
            label: 'Right-of-use asset',
            value: money(summary.rouAsset),
            note: `+ prepaid ${money(summary.prepaidRent)} · + IDC ${money(summary.initialDirectCosts)} · − incentives ${money(summary.leaseIncentives)}`,
            tone: 'blue',
        },
        {
            label: 'Payment',
            value: money(rows[0].payment),
            note: `per period · ${summary.paymentTiming} · ${summary.periods} periods`,
            tone: 'violet',
        },
        {
            label: 'Total finance charge',
            value: money(summary.totalInterest),
            note: 'interest recognised over the term',
        },
        {
            label: 'Total depreciation',
            value: money(summary.totalDepreciation),
            note: `straight-line over ${summary.depPeriods} periods`,
            tone: 'blue',
        },
        {
            label: 'Classification',
            ...badge,
            tone: summary.classification === 'finance' ? 'green' : 'violet',
        },
    ]);

    /* Liability vs ROU line chart */
    const step = Math.max(1, Math.ceil(rows.length / 26));
    const sampled = rows.filter((row, i) => i % step === 0 || i === rows.length - 1);
    $('#lessee-chart-liability').innerHTML = lineChart({
        labels: sampled.map((row) => formatMonthYear(row.dateEnd)),
        series: [
            { name: 'Lease liability', color: 'var(--accent)', values: sampled.map((row) => row.closing) },
            { name: 'Right-of-use asset', color: 'var(--blue)', values: sampled.map((row) => row.rouClosing) },
        ],
    });
    $('#lessee-chart-liability-legend').innerHTML = legendHtml([
        { name: 'Lease liability', color: 'var(--accent)' },
        { name: 'Right-of-use asset', color: 'var(--blue)' },
    ]);

    /* Expense profile */
    const years = aggregateRows(rows, summary.perYear, 'lessee');
    const isFinance = summary.classification === 'finance';
    $('#lessee-chart-expense-sub').textContent = isFinance
        ? 'Finance cost and depreciation recognised each year (front-loaded expense)'
        : 'Single straight-line lease cost each year, split into interest and ROU amortisation';
    $('#lessee-chart-expense').innerHTML = barChart({
        labels: years.map((year) => year.label),
        stacks: [
            { name: isFinance ? 'Finance cost' : 'Interest component', color: 'var(--accent)', values: years.map((year) => year.interest) },
            { name: isFinance ? 'Depreciation' : 'ROU amortisation', color: 'var(--blue)', values: years.map((year) => year.rouAmort) },
        ],
    });
    $('#lessee-chart-expense-legend').innerHTML = legendHtml([
        { name: isFinance ? 'Finance cost' : 'Interest component', color: 'var(--accent)' },
        { name: isFinance ? 'Depreciation' : 'ROU amortisation', color: 'var(--blue)' },
    ]);

    syncViewButtons('lessee', summary.perYear);
    renderSchedule($('#lessee-table'), 'lessee', result, state.view.lessee);
}

function renderLessor(result) {
    const { summary, classification, rows } = result;
    const badge = classificationBadge(summary.classification, 'lessor');
    const dealer = summary.classification === 'finance' && summary.sellingProfit !== 0;

    renderKpis($('#lessor-kpis'), [
        {
            label: 'Net investment',
            value: money(summary.netInvestment),
            note: 'PV of lease payments + unguaranteed residual',
        },
        {
            label: 'Gross investment',
            value: money(summary.grossInvestment),
            note: 'undiscounted payments + unguaranteed residual',
            tone: 'blue',
        },
        {
            label: 'Unearned finance income',
            value: money(summary.unearnedFinanceIncome),
            note: 'gross − net, recognised over the term',
            tone: 'violet',
        },
        {
            label: 'Implicit rate',
            value: pct(summary.implicitRate.effectivePct),
            note: `effective p.a. · nominal ${pct(summary.implicitRate.nominalPct)} · periodic ${pct(summary.implicitRate.periodicPct, 4)}`,
            tone: 'green',
        },
        {
            label: dealer ? 'Selling profit' : (summary.classification === 'finance' ? 'Deferred gain' : 'Lease income / period'),
            value: dealer
                ? money(summary.sellingProfit)
                : (summary.classification === 'finance'
                    ? money(summary.deferredSellingProfit)
                    : money(summary.leaseIncomePerPeriod)),
            note: dealer
                ? 'net investment − cost of the asset (manufacturer/dealer)'
                : (summary.classification === 'finance'
                    ? 'recognised over the lease term (non-dealer)'
                    : 'straight-line operating lease income'),
            tone: 'red',
        },
        {
            label: 'Classification',
            ...badge,
            tone: classification.verdict === 'finance' ? 'green' : 'violet',
        },
    ]);

    const step = Math.max(1, Math.ceil(rows.length / 26));
    const sampled = rows.filter((row, i) => i % step === 0 || i === rows.length - 1);
    $('#lessor-chart-liability').innerHTML = lineChart({
        labels: sampled.map((row) => formatMonthYear(row.dateEnd)),
        series: [
            { name: 'Net investment', color: 'var(--accent)', values: sampled.map((row) => row.closing) },
        ],
    });
    $('#lessor-chart-liability-legend').innerHTML = legendHtml([
        { name: 'Net investment in the lease', color: 'var(--accent)' },
    ]);

    const years = aggregateRows(rows, summary.perYear, 'lessor');
    const isFinance = summary.classification === 'finance';
    $('#lessor-chart-expense-sub').textContent = isFinance
        ? 'Interest income unwinding the unearned finance income, each year'
        : 'Straight-line lease income recognised each year';
    $('#lessor-chart-expense').innerHTML = barChart({
        labels: years.map((year) => year.label),
        stacks: [{
            name: isFinance ? 'Interest income' : 'Lease income',
            color: 'var(--green)',
            values: years.map((year) => (isFinance ? year.interestIncome : year.leaseIncome)),
        }],
    });
    $('#lessor-chart-expense-legend').innerHTML = legendHtml([
        { name: isFinance ? 'Interest income' : 'Lease income', color: 'var(--green)' },
    ]);

    syncViewButtons('lessor', summary.perYear);
    renderSchedule($('#lessor-table'), 'lessor', result, state.view.lessor);
}

function renderClassification(lesseeResult) {
    const { classification, summary, input } = lesseeResult;
    const isFinance = classification.verdict === 'finance';

    $('#verdict-title').textContent = isFinance ? 'Finance lease' : 'Operating lease';
    $('#verdict-reason').textContent = isFinance
        ? `At least one NFRS 16.63 indicator is met: ${classification.tests
            .filter((test) => test.met)
            .map((test) => test.name.toLowerCase())
            .join('; ')}.`
        : 'None of the NFRS 16.63 indicators is met — substantially all the risks and rewards incidental to ownership have not transferred, so the lease is an operating lease.';
    $('#verdict-badge').classList.toggle('is-operating', !isFinance);

    $('#ratio-life').textContent = `${classification.ratios.lifeRatioPct.toFixed(1)}%`;
    $('#ratio-value').textContent = `${classification.ratios.valueRatioPct.toFixed(1)}%`;
    $('#meter-life').style.width = `${Math.min(100, classification.ratios.lifeRatioPct)}%`;
    $('#meter-value').style.width = `${Math.min(100, classification.ratios.valueRatioPct)}%`;
    $('#meter-life').classList.toggle('is-over', classification.ratios.lifeRatioPct >= 75);
    $('#meter-value').classList.toggle('is-over', classification.ratios.valueRatioPct >= 95);

    $('#tests-list').innerHTML = classification.tests.map((test) => `
        <div class="test-item">
            <div class="test-icon ${test.met ? 'met' : 'unmet'}" aria-hidden="true">${test.met ? '✓' : '·'}</div>
            <div class="test-body">
                <strong>${escapeHtml(test.name)}</strong>
                <span class="obs">${escapeHtml(test.criterion)} — ${escapeHtml(test.observed)}</span>
            </div>
            <div class="test-threshold">Threshold ${escapeHtml(test.threshold)}<br>
                ${test.met ? '<span style="color:var(--green)">met</span>' : '<span style="color:var(--muted)">not met</span>'}
            </div>
        </div>`).join('');

    $('#classification-impact').innerHTML = `
        <p>
            <strong>For the lessee (NFRS 16):</strong> classification no longer changes what goes on the
            balance sheet — every long-term lease is capitalised as a right-of-use asset and a lease
            liability (${money(summary.rouAsset)} / ${money(summary.leaseLiability)} here). What it changes
            is the <em>expense pattern</em>: a ${isFinance ? 'finance' : 'operating'} lease
            ${isFinance
                ? 'front-loads total expense as depreciation plus declining interest, and interest is presented within finance costs.'
                : 'reports a single straight-line lease cost, so total expense is even across the term.'}
        </p>
        <p>
            <strong>For the lessor (NFRS 105):</strong> classification is decisive. A finance lease is
            derecognised and replaced by a net investment in the lease; an operating lease keeps the asset
            on the lessor's books with straight-line income.
        </p>
        <p class="hint">
            Current inputs: term ${input.n} ${FREQUENCIES[input.f.key].label.toLowerCase()} periods of a
            ${Math.round(input.usefulLifePeriods * input.f.months)}-month economic life;
            PV ${money(summary.leaseLiability)} against a fair value of ${money(input.fairValue)}.
            The 75% / 95% thresholds are conventional industry practice, not bright lines in the standards.
        </p>`;
}

/* ------------------------------------------------------------------ */
/* Journals & disclosure notes                                         */
/* ------------------------------------------------------------------ */

function journalLines(lines) {
    return lines.map((line) => {
        if (line.kind === 'note') return `    <span class="muted">${escapeHtml(line.text)}</span>`;
        const indent = line.kind === 'credit' ? '  ' : '';
        const label = line.kind === 'credit' ? 'Cr' : 'Dr';
        const cls = line.kind === 'credit' ? 'credit' : 'debit';
        return `${indent}<span class="${cls}">${label}</span>  ${escapeHtml(line.account).padEnd(0)}<span class="amount">${money(line.amount)}</span>`;
    }).join('\n');
}

function renderJournals(lesseeResult, lessorResult) {
    /* ---- Lessee ---- */
    const L = lesseeResult.summary;
    const first = lesseeResult.rows[0];
    const isFinance = L.classification === 'finance';
    $('#journal-lessee-sub').textContent =
        `${lesseeResult.input.name} — ${isFinance ? 'finance lease' : 'operating lease'} under NFRS 16`;

    const lesseeLines = [
        { kind: 'note', text: 'At commencement (NFRS 16.22–23)' },
        { kind: 'debit', account: 'Right-of-use asset', amount: L.rouAsset },
        { kind: 'credit', account: 'Lease liability', amount: L.leaseLiability },
    ];
    if (L.prepaidRent > 0) lesseeLines.push({ kind: 'credit', account: 'Cash (rent paid in advance)', amount: L.prepaidRent });
    if (L.initialDirectCosts > 0) lesseeLines.push({ kind: 'credit', account: 'Cash / payable (initial direct costs)', amount: L.initialDirectCosts });
    if (L.restorationObligation > 0) lesseeLines.push({ kind: 'credit', account: 'Provision for restoration (IAS 37)', amount: L.restorationObligation });
    if (L.leaseIncentives > 0) lesseeLines.push({ kind: 'debit', account: 'Cash (lease incentive received)', amount: L.leaseIncentives });
    lesseeLines.push(
        { kind: 'note', text: `First period — interest ${money(first.interest)}, payment ${money(first.payment)}` },
    );
    if (isFinance) {
        lesseeLines.push(
            { kind: 'debit', account: 'Interest expense (finance cost)', amount: first.interest },
            { kind: 'credit', account: 'Lease liability', amount: first.interest },
            { kind: 'debit', account: 'Lease liability', amount: first.payment },
            { kind: 'credit', account: 'Cash', amount: first.payment },
            { kind: 'debit', account: 'Depreciation expense (ROU)', amount: first.depreciation },
            { kind: 'credit', account: 'Accumulated depreciation — ROU asset', amount: first.depreciation },
        );
    } else {
        lesseeLines.push(
            { kind: 'debit', account: 'Lease cost (single straight-line expense)', amount: first.leaseCost },
            { kind: 'credit', account: 'Lease liability (interest component)', amount: first.interest },
            { kind: 'credit', account: 'Right-of-use asset (amortisation)', amount: first.depreciation },
            { kind: 'debit', account: 'Lease liability (rent settlement)', amount: first.payment },
            { kind: 'credit', account: 'Cash', amount: first.payment },
        );
    }
    $('#journal-lessee').innerHTML = `<div class="journal"><div class="journal-lines">${journalLines(lesseeLines)}</div></div>`;

    /* ---- Lessor ---- */
    const S = lessorResult.summary;
    const lFirst = lessorResult.rows[0];
    const lFinance = S.classification === 'finance';
    $('#journal-lessor-sub').textContent =
        `${lessorResult.input.name} — ${lFinance ? 'finance lease' : 'operating lease'} under NFRS 105`;

    const lessorLines = [];
    if (lFinance) {
        lessorLines.push({ kind: 'note', text: 'At commencement — net investment method (NFRS 105 / IFRS 16.54)' });
        lessorLines.push(
            { kind: 'debit', account: 'Net investment in lease (gross)', amount: S.grossInvestment },
            { kind: 'credit', account: 'Asset leased out (cost)', amount: S.costOfAsset },
            { kind: 'credit', account: 'Unearned finance income', amount: S.unearnedFinanceIncome },
        );
        if (S.sellingProfit !== 0) {
            lessorLines.push({ kind: 'credit', account: 'Profit on sale (manufacturer/dealer)', amount: S.sellingProfit });
        } else if (S.deferredSellingProfit !== 0) {
            lessorLines.push({ kind: 'credit', account: 'Deferred gain on lease (recognised over term)', amount: S.deferredSellingProfit });
        }
        lessorLines.push(
            { kind: 'note', text: `First period — income ${money(lFirst.interestIncome)}, receipts ${money(lFirst.payment)}` },
            { kind: 'debit', account: 'Cash', amount: lFirst.payment },
            { kind: 'credit', account: 'Net investment in lease', amount: lFirst.payment },
            { kind: 'debit', account: 'Unearned finance income', amount: lFirst.interestIncome },
            { kind: 'credit', account: 'Interest income', amount: lFirst.interestIncome },
        );
    } else {
        lessorLines.push(
            { kind: 'note', text: 'At commencement — operating lease: the asset stays on the balance sheet' },
            { kind: 'note', text: `First period — lease income ${money(S.leaseIncomePerPeriod)} straight-lined` },
            { kind: 'debit', account: 'Cash', amount: lFirst.payment },
            { kind: 'credit', account: 'Lease income (straight-line)', amount: lFirst.leaseIncome ?? S.leaseIncomePerPeriod },
            { kind: 'debit', account: 'Depreciation expense', amount: lFirst.depreciation },
            { kind: 'credit', account: 'Accumulated depreciation', amount: lFirst.depreciation },
        );
    }
    $('#journal-lessor').innerHTML = `<div class="journal"><div class="journal-lines">${journalLines(lessorLines)}</div></div>`;
}

function maturityTable(maturity) {
    return `
        <table class="disclosure-table">
            <thead><tr><th>Maturity analysis</th><th>Undiscounted</th></tr></thead>
            <tbody>
                ${maturity.buckets.map((bucket) => `<tr><td>${escapeHtml(bucket.label)}</td><td>${money(bucket.amount)}</td></tr>`).join('')}
                <tr><td><strong>Total undiscounted</strong></td><td><strong>${money(maturity.totalUndiscounted)}</strong></td></tr>
                <tr><td>Carrying amount (present value)</td><td>${money(maturity.carrying)}</td></tr>
                <tr><td>Unrecognised interest</td><td>${money(maturity.unrecognisedInterest)}</td></tr>
            </tbody>
        </table>`;
}

function renderDisclosures(lesseeResult, lessorResult) {
    const L = lesseeResult.summary;
    const lesseeMaturity = maturityAnalysis({
        rows: lesseeResult.rows,
        perYear: L.perYear,
        carrying: L.leaseLiability,
        rate: L.discountRate.periodicPct / 100,
    });

    $('#disclosure-lessee').innerHTML = `
        <p><strong>${escapeHtml(lesseeResult.input.name)}</strong> —
        ${escapeHtml(lesseeResult.input.assetClass || 'leased asset')}, commencing
        ${escapeHtml(lesseeResult.input.commencement instanceof Date ? formatMonthYear(lesseeResult.input.commencement) : '')},
        ${L.periods} ${FREQUENCIES[lesseeResult.input.f.key].label.toLowerCase()} payments
        (${L.paymentTiming}) totalling <strong>${money(L.leasePaymentsUndiscounted)}</strong> undiscounted.</p>
        <ul>
            <li>Right-of-use asset recognised at <strong>${money(L.rouAsset)}</strong>
                (liability ${money(L.leaseLiability)} + prepaid ${money(L.prepaidRent)} + initial direct costs
                ${money(L.initialDirectCosts)} + restoration ${money(L.restorationObligation)} − incentives
                ${money(L.leaseIncentives)}).</li>
            <li>Total cash outflow for the lease over the term: <strong>${money(L.totalCashOutflow)}</strong>.</li>
            <li>Interest expense recognised (effective-interest method):
                <strong>${money(L.totalInterest)}</strong>; depreciation of the ROU asset:
                <strong>${money(L.totalDepreciation)}</strong>.</li>
            <li>Weighted-average discount rate applied: <strong>${pct(L.discountRate.effectivePct)}</strong>
                effective (${pct(L.discountRate.nominalPct)} nominal, compounded
                ${FREQUENCIES[lesseeResult.input.f.key].label.toLowerCase()}).</li>
            <li>Short-term and low-value lease expense: <strong>nil</strong> (not used in this measurement).</li>
            <li>Variable lease payments not included in the measurement: <strong>nil</strong> (none assumed).</li>
        </ul>
        ${maturityTable(lesseeMaturity)}`;

    const S = lessorResult.summary;
    const lessorMaturity = maturityAnalysis({
        rows: lessorResult.rows,
        perYear: S.perYear,
        carrying: S.netInvestment,
        rate: S.implicitRate.periodicPct / 100,
    });

    $('#disclosure-lessor').innerHTML = `
        <p><strong>${escapeHtml(lessorResult.input.name)}</strong> —
        ${escapeHtml(lessorResult.input.assetClass || 'asset leased out')}, classified as a
        <strong>${S.classification} lease</strong> under the NFRS 105 / NFRS 16.63 criteria.</p>
        <ul>
            <li>Gross investment in the lease: <strong>${money(S.grossInvestment)}</strong>;
                net investment: <strong>${money(S.netInvestment)}</strong>.</li>
            <li>Unguaranteed finance income yet to be recognised:
                <strong>${money(S.unearnedFinanceIncome)}</strong>.</li>
            <li>Residual value at end of term: <strong>${money(S.residualTotal)}</strong>
                (guaranteed ${money(S.residualGuaranteed)} / unguaranteed ${money(S.residualUnguaranteed)}).</li>
            <li>Implicit rate used to discount: <strong>${pct(S.implicitRate.effectivePct)}</strong> effective
                (${pct(S.implicitRate.nominalPct)} nominal).</li>
            ${S.sellingProfit !== 0
                ? `<li>Profit on sale recognised at commencement (manufacturer / dealer):
                    <strong>${money(S.sellingProfit)}</strong>.</li>`
                : (S.deferredSellingProfit !== 0
                    ? `<li>Gain deferred and recognised over the lease term (non-dealer):
                        <strong>${money(S.deferredSellingProfit)}</strong>.</li>`
                    : '')}
            ${S.classification === 'operating'
                ? `<li>Lease income recognised straight-line: <strong>${money(S.leaseIncomePerPeriod)}</strong>
                    per period; total <strong>${money(S.leasePaymentsUndiscounted)}</strong>.</li>`
                : ''}
        </ul>
        ${maturityTable(lessorMaturity)}`;
}

/* ------------------------------------------------------------------ */
/* Orchestration                                                       */
/* ------------------------------------------------------------------ */

function showError(kind, error) {
    const banner = $(`#${kind}-error`);
    if (error instanceof LeaseInputError) {
        banner.textContent = error.message;
        banner.hidden = false;
    } else {
        banner.textContent = `Unexpected error: ${error.message}`;
        banner.hidden = false;
    }
}

function clearError(kind) {
    $(`#${kind}-error`).hidden = true;
}

function renderAll() {
    let lesseeResult = null;
    let lessorResult = null;

    try {
        lesseeResult = buildLesseeSchedule(readLessee());
        clearError('lessee');
        renderLessee(lesseeResult);
    } catch (error) {
        showError('lessee', error);
    }

    try {
        lessorResult = buildLessorSchedule(readLessor());
        clearError('lessor');
        renderLessor(lessorResult);
    } catch (error) {
        showError('lessor', error);
    }

    if (lesseeResult) renderClassification(lesseeResult);

    if (lesseeResult && lessorResult) {
        renderJournals(lesseeResult, lessorResult);
        renderDisclosures(lesseeResult, lessorResult);
    }
}

/* ------------------------------------------------------------------ */
/* CSV export & clipboard                                              */
/* ------------------------------------------------------------------ */

function downloadCsv(kind) {
    const result = kind === 'lessee'
        ? buildLesseeSchedule(readLessee())
        : buildLessorSchedule(readLessor());
    const csv = toCSV(CSV_COLUMNS[kind], result.rows);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${result.input.name.replace(/[^\w-]+/g, '-').toLowerCase() || 'lease'}-${kind}-schedule.csv`;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
}

async function copyContainer(id, button) {
    const container = $(`#${id}`);
    const text = container.innerText;
    try {
        await navigator.clipboard.writeText(text);
    } catch {
        const area = document.createElement('textarea');
        area.value = text;
        document.body.append(area);
        area.select();
        document.execCommand('copy');
        area.remove();
    }
    const original = button.textContent;
    button.textContent = 'Copied ✓';
    setTimeout(() => { button.textContent = original; }, 1500);
}

/* ------------------------------------------------------------------ */
/* Persistence (inputs, theme, currency, active tab)                   */
/* ------------------------------------------------------------------ */

const STORAGE_KEY = 'nfrs-lease-calculator:v1';

function formSnapshot(form) {
    const data = {};
    for (const control of $$('input, select', form)) {
        if (!control.id) continue;
        data[control.id] = control.type === 'checkbox' ? control.checked : control.value;
    }
    return data;
}

function applySnapshot(form, data) {
    if (!data) return;
    for (const control of $$('input, select', form)) {
        if (!control.id || !(control.id in data)) continue;
        if (control.type === 'checkbox') control.checked = Boolean(data[control.id]);
        else control.value = data[control.id];
    }
}

function saveState() {
    const payload = {
        theme: document.documentElement.dataset.theme,
        currency: $('#currencySelect').value,
        tab: state.activeTab ?? 'lessee',
        views: state.view,
        lessee: formSnapshot($('#lessee-form')),
        lessor: formSnapshot($('#lessor-form')),
    };
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(payload)); } catch { /* storage unavailable */ }
}

function loadState() {
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) return;
        const payload = JSON.parse(raw);
        if (payload.theme) document.documentElement.dataset.theme = payload.theme;
        if (payload.currency) $('#currencySelect').value = payload.currency;
        if (payload.views) state.view = { ...state.view, ...payload.views };
        applySnapshot($('#lessee-form'), payload.lessee);
        applySnapshot($('#lessor-form'), payload.lessor);
        if (payload.tab) activateTab(payload.tab, false);
    } catch { /* corrupt state — ignore */ }
}

function syncCurrency() {
    const [code, symbol] = $('#currencySelect').value.split('|');
    state.currency = { code, symbol };
}

/* ------------------------------------------------------------------ */
/* Tabs                                                                */
/* ------------------------------------------------------------------ */

function activateTab(name, scroll = true) {
    state.activeTab = name;
    for (const tab of $$('.tab')) {
        const active = tab.dataset.tab === name;
        tab.classList.toggle('is-active', active);
        tab.setAttribute('aria-selected', String(active));
    }
    for (const panel of $$('.panel')) {
        const active = panel.id === `panel-${name}`;
        panel.hidden = !active;
        panel.classList.toggle('is-active', active);
    }
    if (scroll) window.scrollTo({ top: 0, behavior: 'smooth' });
}

/* ------------------------------------------------------------------ */
/* Worked example & reset                                              */
/* ------------------------------------------------------------------ */

const DEFAULTS = {};

function captureDefaults(form) {
    DEFAULTS[form.id] = formSnapshot(form);
}

function loadExample(which) {
    const { lessee, lessor } = workedExample();
    const fill = (prefix, data) => {
        $(`#${prefix}-name`).value = data.name;
        $(`#${prefix}-asset`).value = data.assetClass;
        $(`#${prefix}-start`).value = data.commencementDate;
        $(`#${prefix}-term`).value = data.termMonths;
        $(`#${prefix}-life`).value = data.usefulLifeMonths;
        $(`#${prefix}-freq`).value = data.frequency;
        $(`#${prefix}-timing`).value = data.paymentTiming;
        $(`#${prefix}-payment`).value = data.payment;
        $(`#${prefix}-first`).value = '';
        $(`#${prefix}-balloon`).value = data.balloon ?? 0;
    };
    fill('lessee', lessee);
    $('#lessee-residual').value = lessee.residualExpected ?? 0;
    $('#lessee-purchase-price').value = lessee.purchasePrice ?? 0;
    $('#lessee-purchase-certain').checked = Boolean(lessee.purchaseOptionCertain);
    $('#lessee-rate').value = lessee.discountRatePct;
    $('#lessee-basis').value = lessee.rateBasis;
    $('#lessee-fv').value = lessee.fairValue;
    $('#lessee-idc').value = lessee.initialDirectCosts;
    $('#lessee-incentive').value = lessee.leaseIncentives;
    $('#lessee-restoration').value = lessee.restorationObligation;
    $('#lessee-transfer').checked = Boolean(lessee.transferOfOwnership);
    $('#lessee-specialized').checked = Boolean(lessee.specializedAsset);

    fill('lessor', lessor);
    $('#lessor-fv').value = lessor.fairValue;
    $('#lessor-cost').value = lessor.costOfAsset;
    $('#lessor-residual').value = lessor.residualValue;
    $('#lessor-guaranteed').value = lessor.residualGuaranteed;
    $('#lessor-dealer').checked = Boolean(lessor.isManufacturerDealer);
    $('#lessor-transfer').checked = Boolean(lessor.transferOfOwnership);
    $('#lessor-purchase-certain').checked = Boolean(lessor.purchaseOptionCertain);
    $('#lessor-specialized').checked = Boolean(lessor.specializedAsset);

    activateTab(which);
    renderAll();
    saveState();
}

function resetForm(which) {
    const form = $(`#${which}-form`);
    applySnapshot(form, DEFAULTS[form.id]);
    renderAll();
    saveState();
}

/* ------------------------------------------------------------------ */
/* Boot                                                                */
/* ------------------------------------------------------------------ */

let renderTimer = null;
function scheduleRender() {
    clearTimeout(renderTimer);
    renderTimer = setTimeout(() => {
        renderAll();
        saveState();
    }, 120);
}

function boot() {
    captureDefaults($('#lessee-form'));
    captureDefaults($('#lessor-form'));
    loadState();
    syncCurrency();

    /* Purchase price input follows the "reasonably certain" checkbox. */
    const syncPurchase = () => {
        $('#lessee-purchase-price').disabled = !$('#lessee-purchase-certain').checked;
    };
    $('#lessee-purchase-certain').addEventListener('change', syncPurchase);
    syncPurchase();

    /* Delegated form changes */
    for (const form of [$('#lessee-form'), $('#lessor-form')]) {
        form.addEventListener('input', scheduleRender);
        form.addEventListener('change', scheduleRender);
    }

    /* Tabs */
    for (const tab of $$('.tab')) {
        tab.addEventListener('click', () => {
            activateTab(tab.dataset.tab);
            saveState();
        });
    }

    /* Schedule view toggles */
    for (const kind of ['lessee', 'lessor']) {
        $(`#${kind}-view`).addEventListener('click', (event) => {
            const button = event.target.closest('.seg');
            if (!button || button.disabled) return;
            state.view[kind] = button.dataset.view;
            renderAll();
            saveState();
        });
    }

    /* CSV & copy & example & reset */
    document.addEventListener('click', (event) => {
        const csvButton = event.target.closest('[data-csv]');
        if (csvButton) {
            try { downloadCsv(csvButton.dataset.csv); } catch (error) { showError(csvButton.dataset.csv, error); }
            return;
        }
        const copyButton = event.target.closest('[data-copy]');
        if (copyButton) {
            copyContainer(copyButton.dataset.copy, copyButton);
            return;
        }
        const exampleButton = event.target.closest('[data-example]');
        if (exampleButton) {
            loadExample(exampleButton.dataset.example);
            return;
        }
        const resetButton = event.target.closest('[data-reset]');
        if (resetButton) resetForm(resetButton.dataset.reset);
    });

    /* Theme */
    $('#themeToggle').addEventListener('click', () => {
        const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
        document.documentElement.dataset.theme = next;
        saveState();
        renderAll(); // SVG charts reference CSS variables; cheap to redraw
    });

    /* Currency */
    $('#currencySelect').addEventListener('change', () => {
        syncCurrency();
        renderAll();
        saveState();
    });

    /* Print */
    $('#printBtn').addEventListener('click', () => window.print());

    renderAll();
}

boot();
