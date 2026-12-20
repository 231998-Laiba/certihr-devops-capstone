import { Component, computed, inject, signal } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Api, BatchResult, DepartmentStats, EmployeeRecord, Plan, Schema, errorText, money, parseCsv, pct } from '../api.service';
import { BarList, Icon, RiskPill } from '../ui';

/**
 * Team Analytics: department-level numbers for the employees in the database, plus
 * "team scan": upload a CSV of another team -> risk for every row, budget plan and data-drift check (PSI).
 */
@Component({
  selector: 'page-analytics',
  imports: [DecimalPipe, RiskPill, BarList, Icon],
  template: `
    <header class="page-head">
      <div><div class="eyebrow">Team Analytics</div><h1>Departments and teams</h1>
        <p>Workforce and attrition numbers per department, calculated from the model risk of every employee record.
          Below, upload a team CSV to score it, plan its budget and check it for data drift.</p></div>
    </header>

    @if (errors().length) { <div class="alert">{{ errors().join(' ') }}</div> }

    <section class="grid three">
      <div class="card"><h2>Headcount</h2><bar-list [rows]="bars('headcount')" /></div>
      <div class="card"><h2>Average leave risk</h2><bar-list [rows]="bars('average_risk')" /></div>
      <div class="card"><h2>Expected replacement cost</h2><bar-list [rows]="bars('expected_replacement_cost')" /></div>
    </section>

    <section class="card">
      <h2>Department comparison</h2>
      <div class="scroll"><table>
        <thead><tr><th>Department</th><th class="num">Headcount</th><th>Risk mix (High / Medium / Low)</th><th class="num">Avg risk</th><th class="num">Expected leavers</th>
          <th class="num hide-sm">Avg monthly income</th><th class="num hide-sm">Overtime</th><th class="num">Replacement cost</th><th class="num hide-sm">"Keep" advice</th></tr></thead>
        <tbody>
          @for (d of depts(); track d.department) {
            <tr>
              <td><b>{{ d.department }}</b></td><td class="num">{{ d.headcount }}</td>
              <td style="min-width:160px"><div class="stacked">
                <span [style.width.%]="(d.high / d.headcount) * 100" style="background:var(--danger)"></span>
                <span [style.width.%]="(d.medium / d.headcount) * 100" style="background:var(--warn)"></span>
                <span [style.width.%]="(d.low / d.headcount) * 100" style="background:var(--ok)"></span></div>
                <small>{{ d.high }} / {{ d.medium }} / {{ d.low }}</small></td>
              <td class="num">{{ pct(d.average_risk) }}</td><td class="num">{{ d.expected_leavers }}</td>
              <td class="num hide-sm">{{ money(d.average_monthly_income) }}</td><td class="num hide-sm">{{ pct(d.overtime_share, 0) }}</td>
              <td class="num">{{ money(d.expected_replacement_cost) }}</td><td class="num hide-sm">{{ d.keep_advice }}</td>
            </tr>
          }
        </tbody>
      </table></div>
    </section>

    <section class="card">
      <div class="card-head"><h2>Team scan (CSV upload)</h2>
        <div class="actions"><button class="ghost" (click)="template()"><app-icon name="download" />CSV template</button></div></div>
      <label class="drop-zone" (dragover)="$event.preventDefault()" (drop)="drop($event)"
        style="display:block;border:2px dashed #cfd8e5;border-radius:12px;padding:26px;text-align:center;cursor:pointer;background:#f8fafc">
        <input type="file" accept=".csv" (change)="file($event)" hidden />
        <app-icon name="upload" [size]="22" /><br /><b>Drop a CSV here or click to choose a file</b><br />
        <small>Same columns as the IBM HR dataset. Extra columns like EmployeeNumber or Attrition are ignored.</small>
      </label>
      @if (busy()) { <p class="hint" style="margin-top:12px">Scoring {{ rows }} employees…</p> }
      @if (msg()) { <div class="alert" style="margin-top:12px">{{ msg() }}</div> }

      @if (res(); as r) {
        <section class="kpis inner" style="margin-top:16px">
          <div class="kpi"><small>Rows</small><b>{{ r.summary.rows }}</b><span>{{ r.summary.invalid }} invalid</span></div>
          <div class="kpi danger"><small>High risk</small><b>{{ r.summary.high }}</b><span>{{ pct(r.summary.high / (r.summary.valid || 1)) }}</span></div>
          <div class="kpi warn"><small>Medium risk</small><b>{{ r.summary.medium }}</b><span>{{ pct(r.summary.medium / (r.summary.valid || 1)) }}</span></div>
          @if (plan(); as p) { <div class="kpi ok"><small>Budget for this team</small><b>{{ money(p.total_budget) }}</b><span>{{ money(p.keep_pot) }} keep + {{ money(p.reserve_pot) }} reserve</span></div> }
          @if (r.drift; as d) {
            <div class="kpi" [class.ok]="d.status === 'stable'" [class.amber]="d.status === 'watch'" [class.danger]="d.status === 'retrain'">
              <small>Data drift (PSI)</small><b class="cap">{{ d.status }}</b><span>worst PSI {{ d.features[0].psi | number: '1.2-2' }}</span></div>
          }
        </section>
        <div class="grid two">
          <div>
            <div class="row"><h3>Results</h3><button class="link" (click)="export()">Export CSV</button></div>
            <div class="scroll short"><table class="compact">
              <thead><tr><th>ID</th><th>Role</th><th>Risk</th><th></th><th>Package?</th></tr></thead>
              <tbody>
                @for (x of sorted(); track $index) {
                  <tr><td>{{ x.id }}</td>
                    @if (x.error) { <td colspan="4" class="bad">{{ x.error.join('; ') }}</td> }
                    @else {
                      <td>{{ x.role }}</td><td><b>{{ x.probability! * 100 | number: '1.0-0' }}%</b></td><td><risk-pill [level]="x.risk_level!" /></td>
                      <td><span [class]="'tag ' + (kept().has(x.id) ? 'keep' : 'reserve')">{{ kept().has(x.id) ? 'Keep' : 'Reserve' }}</span></td>
                    }
                  </tr>
                }
              </tbody>
            </table></div>
          </div>
          @if (r.drift; as d) {
            <div>
              <h3>Drift against the training data</h3>
              <p class="hint">PSI below 0.10 = stable, 0.10–0.25 = watch, above 0.25 = retrain. {{ d.note }}</p>
              <div class="scroll short"><table class="compact"><tbody>
                @for (f of d.features.slice(0, 12); track f.feature) {
                  <tr><td>{{ f.feature }}</td><td class="num">{{ f.psi | number: '1.3-3' }}</td>
                    <td><span [class]="'pill ' + (f.status === 'stable' ? 'low' : f.status === 'watch' ? 'medium' : 'high')">{{ f.status }}</span></td></tr>
                }
              </tbody></table></div>
            </div>
          }
        </div>
      }
    </section>
  `,
})
export class TeamAnalytics {
  private api = inject(Api);
  pct = pct;
  money = money;
  depts = signal<DepartmentStats[]>([]);
  errors = signal<string[]>([]);
  res = signal<BatchResult | null>(null);
  plan = signal<Plan | null>(null);
  msg = signal('');
  busy = signal(false);
  rows = 0;
  private schema: Schema | null = null;
  kept = computed(() => new Set((this.plan()?.chosen ?? []).map((c) => c.id)));
  sorted = computed(() => [...(this.res()?.results ?? [])].sort((a, b) => (b.probability ?? 2) - (a.probability ?? 2)));

  constructor() {
    this.api.departments().subscribe({ next: (d) => this.depts.set(d.departments), error: (e: HttpErrorResponse) => this.errors.set(errorText(e)) });
    this.api.schema().subscribe({ next: (s) => (this.schema = s), error: () => undefined });
  }

  /** Bar chart rows for one department metric. */
  bars(metric: 'headcount' | 'average_risk' | 'expected_replacement_cost') {
    const text = (v: number) => metric === 'average_risk' ? pct(v) : metric === 'expected_replacement_cost' ? money(v) : String(v);
    const color = metric === 'average_risk' ? 'var(--danger)' : metric === 'headcount' ? 'var(--navy-700)' : 'var(--accent)';
    return this.depts().map((d) => ({ label: d.department, value: d[metric], text: text(d[metric]), color }));
  }

  file(ev: Event) { const f = (ev.target as HTMLInputElement).files?.[0]; if (f) f.text().then((t) => this.send(t)); }
  drop(ev: DragEvent) { ev.preventDefault(); const f = ev.dataTransfer?.files[0]; if (f) f.text().then((t) => this.send(t)); }
  send(text: string) {
    const data = parseCsv(text);
    if (!data.length) { this.msg.set('The file has no data rows.'); return; }
    this.post(data);
  }
  post(data: EmployeeRecord[]) {
    this.msg.set(''); this.busy.set(true); this.rows = data.length; this.plan.set(null);
    this.api.batch(data).subscribe({
      next: (r) => {
        this.res.set(r); this.busy.set(false);
        if (this.schema && r.summary.valid) this.api.plan(this.schema.budget_defaults, null, data).subscribe({ next: (p) => this.plan.set(p), error: () => undefined });
      },
      error: (e: HttpErrorResponse) => { this.msg.set(errorText(e).join(' ')); this.busy.set(false); },
    });
  }
  template() {
    if (!this.schema) return;
    const cols = ['EmployeeId', ...this.schema.inputs];
    const row = ['T1', ...this.schema.inputs.map((c) => this.schema!.defaults[c])];
    this.download('certihr_team_template.csv', cols.join(',') + '\n' + row.join(',') + '\n');
  }
  export() {
    const lines = ['id,role,probability,risk_level,retention_package'];
    for (const x of this.sorted()) if (!x.error) lines.push([x.id, `"${x.role}"`, x.probability, x.risk_level, this.kept().has(x.id) ? 'keep' : 'reserve'].join(','));
    this.download('certihr_team_scan.csv', lines.join('\n'));
  }
  private download(name: string, text: string) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
    a.download = name; a.click(); URL.revokeObjectURL(a.href);
  }
}
