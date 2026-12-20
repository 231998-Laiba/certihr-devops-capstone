import { Component, computed, inject, signal } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { Api, Plan, PlanSettings, Report, errorText, money, pct } from '../api.service';

@Component({
  selector: 'page-planner',
  imports: [FormsModule, DecimalPipe],
  template: `
    <header class="page-head">
      <div><div class="eyebrow">Retention Budget Planner · research novelty</div><h1>Keep-or-Replace budget planner</h1>
        <p>How much budget does HR need next year? Part of it keeps people who are worth keeping, the rest is a hiring reserve for the people who still leave.
        CertiHR finds the split with the <b>smallest total</b> and sizes the reserve so it is enough with the confidence you choose.</p></div>
    </header>

    <div class="grid planner">
      <div class="card settings">
        <h2>Settings</h2>
        @if (s) {
          <label>Retention package cost <b>{{ pct(s.package_share, 0) }}</b> of annual salary
            <input type="range" min="0.02" max="0.25" step="0.01" [(ngModel)]="s.package_share" (change)="run()" /></label>
          <label>A package lowers the chance of leaving by <b>{{ pct(s.effectiveness, 0) }}</b>
            <input type="range" min="0" max="0.6" step="0.05" [(ngModel)]="s.effectiveness" (change)="run()" /></label>
          <label>Hiring reserve must be enough in
            <select [(ngModel)]="s.confidence" (change)="run()">
              <option [ngValue]="0.8">80% of years</option><option [ngValue]="0.9">90% of years</option>
              <option [ngValue]="0.95">95% of years (safer)</option><option [ngValue]="0.99">99% of years</option>
            </select></label>
          <fieldset><legend>Cost of replacing someone (share of annual salary)</legend>
            <div class="levels">
              @for (l of levels; track l) {
                <label>Level {{ l }}<input type="number" min="0" max="3" step="0.05" [(ngModel)]="s.replacement_share_by_level[l]" (change)="run()" /></label>
              }
            </div>
          </fieldset>
          <label>Budget we already have (optional, $)
            <input type="number" min="0" step="10000" placeholder="e.g. 1700000" [(ngModel)]="budget" (change)="run()" /></label>
          <button class="ghost" (click)="reset()">Reset to defaults</button>
          <p class="hint small">Team: every employee record in the database ({{ plan()?.team_size ?? '…' }}). To plan for another team, upload it on the Team Analytics page.</p>
        }
      </div>

      <div class="stack">
        @if (error()) { <div class="alert">{{ error() }}</div> }
        @if (plan(); as p) {
          <div class="card ask">
            <small>Budget to ask for next year</small>
            <div class="ask-total">{{ money(p.total_budget) }}</div>
            <div class="pots">
              <div class="pot keep" [style.flex]="p.keep_pot || 0.0001"><b>{{ money(p.keep_pot) }}</b><span>Pot 1 · Keep {{ p.packages }} people</span></div>
              <div class="pot reserve" [style.flex]="p.reserve_pot"><b>{{ money(p.reserve_pot) }}</b><span>Pot 2 · Hiring reserve ({{ pct(p.settings.confidence, 0) }} safe)</span></div>
            </div>
            <p>Doing nothing (reserve only) would need <b>{{ money(p.do_nothing_budget) }}</b>.
              @if (p.saving_vs_do_nothing > 0) { The plan saves <b class="good">{{ money(p.saving_vs_do_nothing) }}</b>. }
              @else { With these settings no retention package pays for itself, so the best plan is the reserve alone. }</p>
            @if (p.budget_check; as b) {
              <p class="check">With your budget of <b>{{ money(b.budget) }}</b>: chance it is enough is <b>{{ pct(b.chance_enough_with_plan, 0) }}</b> with this plan,
                vs {{ pct(b.chance_enough_doing_nothing, 0) }} if you do nothing.</p>
            }
          </div>

          <section class="kpis">
            <div class="kpi danger"><small>Expected leavers</small><b>{{ p.expected_leavers_before }} → {{ p.expected_leavers_after }}</b><span>before → after packages</span></div>
            <div class="kpi"><small>Expected replacement cost</small><b>{{ money(p.expected_replacement_cost_after) }}</b><span>was {{ money(p.expected_replacement_cost_before) }}</span></div>
            <div class="kpi ok"><small>Packages bought</small><b>{{ p.packages }}</b><span>each pays for itself on average</span></div>
          </section>

          <div class="card">
            <h2>Why this split? Total budget as packages are added</h2>
            <p class="hint">Packages are added best-value-first. Each one costs money but lowers the reserve needed. The plan stops where the total is lowest (green dot).</p>
            <svg viewBox="0 0 600 190" class="curve">
              <polyline [attr.points]="line()" fill="none" stroke="var(--accent)" stroke-width="2.5" />
              @if (bestPoint(); as b) { <circle [attr.cx]="b.x" [attr.cy]="b.y" r="6" fill="var(--ok)" /> }
              <text x="4" y="14" class="ax">{{ money(range().max) }}</text>
              <text x="4" y="182" class="ax">{{ money(range().min) }}</text>
              <text x="596" y="182" class="ax" text-anchor="end">{{ p.curve.length - 1 }} packages</text>
            </svg>
          </div>

          <div class="card">
            <h2>Who gets a retention package ({{ p.chosen.length }})</h2>
            @if (p.chosen.length) {
              <div class="scroll short"><table>
                <thead><tr><th>ID</th><th>Role</th><th>Leave chance</th><th>Package</th><th>Replacing costs</th><th>Expected saving</th></tr></thead>
                <tbody>
                  @for (c of p.chosen; track c.id) {
                    <tr><td>{{ c.id }}</td><td>{{ c.role }}</td><td>{{ c.probability * 100 | number: '1.0-0' }}% → {{ c.probability_after * 100 | number: '1.0-0' }}%</td>
                      <td>{{ money(c.package_cost) }}</td><td>{{ money(c.replacement_cost) }}</td><td class="good">+{{ money(c.expected_saving) }}</td></tr>
                  }
                </tbody>
              </table></div>
            } @else { <p class="hint">Nobody: with these settings, replacing people is cheaper than keeping them.</p> }
          </div>
        }
      </div>
    </div>

    @if (report(); as r) {
      <section class="card">
        <h2>Does the hiring reserve really work? (checked on 294 employees the model never saw)</h2>
        <div class="kpis inner">
          <div class="kpi"><small>Predicted vs real leavers</small><b>{{ r.budget.test_check.predicted_leavers }} vs {{ r.budget.test_check.actual_leavers }}</b><span>{{ pct(r.gates.leaver_count_error) }} off</span></div>
          <div class="kpi ok"><small>90% reserve vs real cost</small><b>{{ money(r.budget.test_check.reserve_90) }}</b><span>real cost {{ money(r.budget.test_check.actual_replacement_cost) }} · {{ r.budget.test_check.reserve_covers_actual ? 'covered ✔' : 'not covered' }}</span></div>
          <div class="kpi amber"><small>Without ML (same rate for all)</small><b>{{ money(r.budget.test_check.flat_rate_reserve_90) }}</b><span>asks for far more than needed</span></div>
          <div class="kpi"><small>Simple formula vs simulation</small><b>{{ pct(r.budget.test_check.normal_vs_mc_error) }}</b><span>difference ({{ money(r.budget.test_check.monte_carlo_90) }} by 20,000 runs)</span></div>
        </div>
        <div class="grid two">
          <div>
            <h3>Reserve coverage on 1,000 resampled teams</h3>
            <table class="compact"><tbody>
              @for (c of coverage(r); track c[0]) { <tr><td>Reserve set at {{ pct(+c[0], 0) }}</td><td class="num">enough in <b>{{ pct(c[1], 1) }}</b> of teams</td></tr> }
            </tbody></table>
            <p class="hint">Honest note: the 90% setting was enough in fewer than 90% of resampled teams, because the model slightly under-predicts leavers (43.7 vs 47). Use the 95% setting for a safer reserve.</p>
          </div>
          <div>
            <h3>Same check on the 5 cross-validation folds</h3>
            <table class="compact"><tbody>
              @for (f of r.budget.cv_fold_checks; track $index) { <tr><td>Fold {{ $index + 1 }}</td><td class="num">reserve {{ money(f.reserve_90) }} · real {{ money(f.actual) }}</td><td>{{ f.covered ? '✔' : '✘' }}</td></tr> }
            </tbody></table>
          </div>
        </div>
        <h3>The plan depends on how well packages work (an assumption HR must choose)</h3>
        <table>
          <thead><tr><th>Package lowers leaving by</th><th>Packages</th><th>Keep pot</th><th>Reserve pot</th><th>Total</th><th>Saving vs doing nothing</th></tr></thead>
          <tbody>
            @for (x of r.budget.sensitivity; track x.effectiveness) {
              <tr><td>{{ pct(x.effectiveness, 0) }}</td><td>{{ x.employees }}</td><td>{{ money(x.keep_pot) }}</td><td>{{ money(x.reserve_pot) }}</td><td><b>{{ money(x.total) }}</b></td><td class="good">{{ money(x.saving_vs_do_nothing) }}</td></tr>
            }
          </tbody>
        </table>
      </section>
    }

    <section class="grid two">
      <div class="card">
        <h2>How it works (5 simple steps)</h2>
        <ol class="steps">
          <li><b>Chance of leaving</b> p for every employee, from the ML model.</li>
          <li><b>Replacing cost</b> R = share of annual salary by job level (hiring, training, lost work). <b>Package cost</b> c = share of annual salary.</li>
          <li><b>Is a package worth it?</b> Expected saving = p × effectiveness × R − c. Only positive ones are kept, best value per dollar first.</li>
          <li><b>Hiring reserve</b> = mean + z × sd, where mean = Σ R·p and sd = √Σ R²·p·(1−p). z = 1.28 for 90%. (The number of leavers is a sum of many yes/no events, so it follows a bell curve.)</li>
          <li><b>Best split:</b> add packages one by one and keep the point where <b>keep pot + reserve</b> is the smallest.</li>
        </ol>
      </div>
      <div class="card">
        <h2>What is new</h2>
        <table class="compact">
          <thead><tr><th>Earlier work</th><th>What is missing</th></tr></thead>
          <tbody>
            <tr><td>Attrition prediction papers</td><td>Stop at "who will leave"; no budget</td></tr>
            <tr><td>Turnover cost calculators</td><td>One average cost; no per-employee ML risk, no confidence level</td></tr>
            <tr><td>Retention budget optimisers</td><td>Only spend on keeping people; ignore the money needed to rehire</td></tr>
            <tr class="champ"><td><b>CertiHR</b></td><td>One budget split into <b>keep</b> + <b>hiring reserve</b>, reserve sized with a <b>confidence level</b> from the model's own probabilities, and <b>checked against real leavers</b></td></tr>
          </tbody>
        </table>
        <p class="hint">In our search we did not find attrition work that sizes a hiring reserve with a confidence level and splits it against retention spending. "Not found in the work we searched", not a guarantee.</p>
      </div>
    </section>
  `,
})
export class Planner {
  private api = inject(Api);
  pct = pct;
  money = money;
  levels = ['1', '2', '3', '4', '5'];
  s: PlanSettings | null = null;
  private defaults: PlanSettings | null = null;
  budget: number | null = null;
  plan = signal<Plan | null>(null);
  report = signal<Report | null>(null);
  error = signal('');

  range = computed(() => {
    const t = this.plan()?.curve.map((c) => c.total) ?? [0];
    return { min: Math.min(...t), max: Math.max(...t) };
  });
  private xy = (i: number, total: number) => {
    const n = Math.max(1, (this.plan()?.curve.length ?? 1) - 1), { min, max } = this.range();
    return { x: 10 + (i / n) * 580, y: 175 - ((total - min) / Math.max(1, max - min)) * 155 };
  };
  line = computed(() => (this.plan()?.curve ?? []).map((c, i) => { const p = this.xy(i, c.total); return `${p.x},${p.y}`; }).join(' '));
  bestPoint = computed(() => { const p = this.plan(); return p ? this.xy(p.packages, p.total_budget) : null; });

  constructor() {
    this.api.schema().subscribe((sch) => { this.defaults = sch.budget_defaults; this.reset(); });
    this.api.report().subscribe((r) => this.report.set(r));
  }
  reset() {
    if (!this.defaults) return;
    this.s = structuredClone(this.defaults);
    this.budget = null;
    this.run();
  }
  private latest = 0;
  run() {
    if (!this.s) return;
    // Only the answer to the newest request is shown (an older, slower answer must not overwrite it)
    const id = ++this.latest;
    this.api.plan(this.s, this.budget ? Number(this.budget) : null).subscribe({
      next: (p) => { if (id === this.latest) { this.plan.set(p); this.error.set(''); } },
      error: (e: HttpErrorResponse) => {
        if (id === this.latest) this.error.set(errorText(e).join('; '));
      },
    });
  }
  coverage(r: Report) { return Object.entries(r.budget.test_check.coverage_by_confidence); }
}
