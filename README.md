# NFRS Lease Calculator

![NFRS Lease Calculator](assets/hero.jpg)

**A detailed, beautiful, dependency-free financial lease calculator built on the
Nepal Financial Reporting Standards — [NFRS 16 *Leases*](https://www.ifrs.org/issued-standards/list-of-standards/ifrs-16-leases/)
(lessee) and NFRS 105 *Leases* (lessor).**

Everything — right-of-use assets, lease liabilities, implicit rates, net
investment schedules, classification tests, maturity analysis, journal entries
and disclosure notes — is computed live in the browser from a pure, unit-tested
engine. No frameworks, no build step, no external requests.

---

## What it calculates

### Lessee workspace (NFRS 16)

| Output | Detail |
| --- | --- |
| **Lease liability** | Present value of all lease payments — fixed rentals, balloon payments, amounts expected to be owed under residual value guarantees, and purchase-option prices the lessee is reasonably certain to pay |
| **Right-of-use asset** | Liability + prepaid lease payments + initial direct costs + restoration obligations − lease incentives |
| **Amortisation schedule** | Period-by-period opening balance, interest (effective-interest method), payments, closing balance, ROU opening/amortisation/closing, depreciation and total expense — foots exactly to zero |
| **Expense pattern** | Finance leases: declining finance cost + straight-line depreciation. Operating leases: single straight-line lease cost (ROU amortisation as the plug), per NFRS 16.55 |
| **Maturity analysis** | Undiscounted payments by time bucket (≤1 yr … >5 yrs) reconciled to the carrying amount, with unrecognised interest |

### Lessor workspace (NFRS 105)

| Output | Detail |
| --- | --- |
| **Implicit rate** | Solved by bisection: the rate that discounts the lease payments and residual value to the fair value of the asset |
| **Net investment schedule** | Receivable at net investment, accreting at the implicit rate; unguaranteed residual realised at the end of the term |
| **Gross investment & unearned finance income** | Gross − net = total income yet to be recognised |
| **Selling profit** | Net investment − cost of the asset for manufacturer/dealer lessors; deferred and recognised over the term for other lessors |
| **Operating leases** | Straight-line lease income plus depreciation of the asset |

### Both workspaces

- **Classification test sheet** — the five NFRS 16.63 / NFRS 105 indicators
  (transfer of ownership · reasonably-certain purchase option · 75% major-part
  of economic life · 95% substantially-all of fair value · specialised asset),
  each shown with its observed ratio and threshold.
- **Journal entries** — commencement and first-period double entries that foot.
- **Disclosure notes** — drafted paragraph text with the totals, weighted-average
  rate and maturity table an annual report needs.
- **Charts** — carrying amounts over time and the expense/income profile per year.
- **CSV export** — the full schedule, one click.
- **Currency, timing & frequency** — NPR/USD/EUR/GBP/INR/AUD, monthly → annual
  payments, in advance (annuity due) or in arrears, rate as nominal or effective.
- **Live calculation** — every input change recomputes instantly; inputs,
  currency, theme and active tab persist in `localStorage`.

## Try it

**Live:** <https://santoshphuyala.github.io/Financial-lease-calculator-nfrs/>

**Worked example built in:** hit **Load worked example** — machinery with a fair
value of Rs 5,000,000 leased for 5 years, 60 monthly rentals in advance at a 10%
nominal incremental borrowing rate. The rental is solved so the liability equals
the fair value exactly, and the classification sheet shows the 95% test driving
a finance-lease verdict.

## Run it locally

The page uses ES modules, so opening `index.html` from the filesystem fails with
a CORS error. Serve it over HTTP instead:

```bash
npm start
# http://localhost:3000
```

`npm start` runs a small zero-dependency Node static server (`serve.mjs`). Any
other static server works too — `python3 -m http.server` for instance. You need
Node 20+ only for the server and the tests; the app itself is plain HTML/CSS/JS.

## How the measurement works

```text
Lease payments  ──▶  PV at r  ──▶  Lease liability L₀
                                        │
                    + prepaid rent      │
                    + initial direct costs
                    + restoration        ├──▶  Right-of-use asset ROU₀
                    − lease incentives   │
                                        │
Per period:  interest = opening × r     │
             closing  = opening + interest − payment   (payments in arrears)
             closing  = opening − payment + (opening − payment) × r   (in advance)
             final payment absorbs rounding so the schedule closes at exactly 0
```

- **Rate conversion** — nominal annual ÷ m, or geometrically
  (1 + i<sub>eff</sub>)<sup>1/m</sup> − 1 for effective rates.
- **PV of an annuity** — P × (1 − (1 + r)<sup>−n</sup>) ÷ r, ×(1 + r) when
  payments fall in advance.
- **Lessor's net investment** — PV of lease payments (including residual
  guarantees) + PV of the unguaranteed residual; gross investment is the
  undiscounted total; unearned finance income is gross − net.
- **Depreciation** — straight line over the shorter of lease term and useful
  life; over the *useful life* when ownership transfers or a purchase option is
  reasonably certain.

## Project layout

| File | Purpose |
| --- | --- |
| `index.html` | Markup: hero, five workspaces (lessee, lessor, classification, notes, guide) |
| `styles.css` | All styling, hand-written — midnight-navy & gold theme + daylight theme, print styles |
| `lease.js` | **Pure measurement engine** — rates, PV, classification, schedules, maturity analysis, CSV |
| `app.js` | DOM wiring, SVG charts, KPI cards, tables, journals, persistence |
| `serve.mjs` | Zero-dependency static server for local development |
| `test/lease.test.js` | Unit tests for the engine (40 tests) |

## Tests

```bash
npm test          # node --test
npm run test:watch
```

The rules live in `lease.js` as pure functions, so everything is testable
without a browser. The suite covers rate conversion, annuity PVs and payment
solving, IRR, the classification boundaries (75% and 95%, inclusive), schedule
footing and exact-zero closing, rounding-drift absorption, ROU composition,
finance vs operating expense models, the lessor's net investment reconciliation,
selling profit, maturity buckets, aggregation, CSV escaping, input validation
and the worked example. Pull requests run the suite on Node 20 and 22 — see
`.github/workflows/test.yml`.

## Deployment

GitHub Pages serves the repository root of `main`, so a merge to `main`
publishes the calculator.

## Scope & disclaimer

Implemented: the standard measurement models of NFRS 16 and NFRS 105 for
single-lease, fixed-payment cases with residual guarantees, purchase options,
balloons, initial direct costs, incentives and restoration obligations.

Not implemented (deliberately): lease modifications and reassessments,
usage/sales-based variable payments, sale-and-leaseback, subleases, short-term
and low-value exemptions as separate schedules, and tax effects. The 75% / 95%
thresholds are industry convention, not bright lines written in the standards.

Output is for illustration and study. It is **not** professional accounting,
auditing, tax or legal advice — have your lease reviewed by a qualified
professional before relying on it for financial reporting.

## License

MIT — see [LICENSE](LICENSE).
