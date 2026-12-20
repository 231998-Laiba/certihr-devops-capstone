import { Component, computed, inject, signal } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { RouterLink } from '@angular/router';
import { Api, DepartmentStats, EmployeeList, Plan, Report, errorText, money, pct } from '../api.service';
import { AuthService } from '../auth';
import { BarList, DonutChart, Icon, RiskPill } from '../ui';

/** Executive Dashboard: workforce overview, risk mix, budget to ask for, top risks, model status. */
@Component({
  selector: 'page-dashboard',
  imports: [DecimalPipe, RouterLink, RiskPill, BarList, DonutChart, Icon],
  template: `
    <header class="page-head">
      <div><div class="eyebrow">Executive Dashboard</div><h1>Good to see you, {{ firstName() }}</h1>
        <p>Workforce overview for {{ list()?.summary?.total ?? '…' }} employee records. Every risk number below comes from the trained model in the ML service.</p></div>
      <div class="actions"><a routerLink="/risk"><button class="primary"><app-icon name="activity" />Assess an employee</button></a></div>
    </header>

    @if (errors().length) { <div class="alert">{{ errors().join(' ') }}</div> }

    @if (list(); as l) {
      <section class="kpis">
        <div class="kpi"><small><app-icon name="users" [size]="15" />Employees</small><b>{{ l.summary.total }}</b><span>records in the database</span></div>
        <div class="kpi danger"><small><app-icon name="alert" [size]="15" />High risk</small><b>{{ l.summary.high }}</b><span>{{ pct(l.summary.high / l.summary.total) }} of the workforce</span></div>
        <div class="kpi warn"><small><app-icon name="activity" [size]="15" />Expected leavers</small><b>{{ l.summary.expected_leavers | number: '1.0-1' }}</b><span>sum of all leave probabilities</span></div>
        <div class="kpi"><small><app-icon name="wallet" [size]="15" />Expected replacement cost</small><b>{{ money(l.summary.expected_replacement_cost) }}</b><span>if nobody is retained</span></div>
        @if (plan(); as p) {
          <div class="kpi ok"><small><app-icon name="check" [size]="15" />Budget to ask for</small><b>{{ money(p.total_budget) }}</b><span>saves {{ money(p.saving_vs_do_nothing) }} vs reserve only</span></div>
        }
      </section>

      <section class="grid three">
        <div class="card">
          <div class="card-head"><h2>Risk distribution</h2><span class="pill navy">model v{{ l.model_version }}</span></div>
          <donut-chart [parts]="[
            { label: 'High', value: l.summary.high, color: '#dc2626' },
            { label: 'Medium', value: l.summary.medium, color: '#d97706' },
            { label: 'Low', value: l.summary.low, color: '#16a34a' }]" title="Employees by risk level" />
          <p class="hint" style="margin-top:12px">High = 60% or more chance of leaving, Medium = 30–60%, Low = below 30%.</p>
        </div>
        <div class="card">
          <h2>Next year's budget (default settings)</h2>
          @if (plan(); as p) {
            <div class="pots small">
              <div class="pot keep" [style.flex]="p.keep_pot || 0.0001"><b>{{ money(p.keep_pot) }}</b><span>Keep {{ p.packages }}</span></div>
              <div class="pot reserve" [style.flex]="p.reserve_pot"><b>{{ money(p.reserve_pot) }}</b><span>Hiring reserve</span></div>
            </div>
            <table class="compact"><tbody>
              <tr><td>Reserve only (do nothing)</td><td class="num">{{ money(p.do_nothing_budget) }}</td></tr>
              <tr><td>Expected leavers before → after</td><td class="num">{{ p.expected_leavers_before }} → {{ p.expected_leavers_after }}</td></tr>
              <tr><td>Reserve enough in</td><td class="num">{{ pct(p.settings.confidence, 0) }} of years</td></tr>
            </tbody></table>
            <p class="hint" style="margin-top:10px"><a routerLink="/planner">Open the budget planner →</a></p>
          } @else { <div class="skeleton"></div><div class="skeleton"></div> }
        </div>
        <div class="card">
          <h2>Expected leavers by department</h2>
          <bar-list [rows]="leaversByDept()" />
          <p class="hint" style="margin-top:10px"><a routerLink="/analytics">Department analytics →</a></p>
        </div>
      </section>

      <section class="grid wide-left">
        <div class="card">
          <div class="card-head"><h2>Highest-risk employees</h2><a routerLink="/employees">View all →</a></div>
          <div class="scroll"><table>
            <thead><tr><th>Employee</th><th class="hide-sm">Department</th><th>Risk</th><th></th><th class="hide-sm">Replacement cost</th><th>Advice</th></tr></thead>
            <tbody>
              @for (e of l.employees.slice(0, 8); track e.id) {
                <tr class="click" [routerLink]="['/employees', e.id]">
                  <td><b>{{ e.name || e.id }}</b><br /><small>{{ e.role }}</small></td>
                  <td class="hide-sm">{{ e.department }}</td>
                  <td><b>{{ e.probability * 100 | number: '1.0-0' }}%</b></td><td><risk-pill [level]="e.risk_level" /></td>
                  <td class="hide-sm">{{ money(e.replacement_cost) }}</td>
                  <td><span class="tag" [class]="'tag ' + e.advice">{{ e.advice === 'keep' ? 'Keep' : 'Reserve' }}</span></td>
                </tr>
              }
            </tbody>
          </table></div>
        </div>
        <div class="stack">
          @if (report(); as r) {
            <div class="card">
              <h2>Production model</h2>
              <table class="compact"><tbody>
                <tr><td>Model</td><td class="num"><b>{{ r.champion }}</b></td></tr>
                <tr><td>Test accuracy</td><td class="num">{{ pct(r.champion_test.accuracy) }}</td></tr>
                <tr><td>ROC-AUC</td><td class="num">{{ r.champion_test.roc_auc | number: '1.3-3' }}</td></tr>
                <tr><td>Leavers predicted / real</td><td class="num">{{ r.champion_test.predicted_leavers }} / {{ r.champion_test.actual_leavers }}</td></tr>
                <tr><td>Quality gates</td><td class="num"><span class="pill" [class]="r.gates.all_passed ? 'pill low' : 'pill high'">{{ r.gates.all_passed ? 'All passed' : 'Failed' }}</span></td></tr>
              </tbody></table>
              <p class="hint" style="margin-top:10px"><a routerLink="/models">Model performance →</a></p>
            </div>
          }
          <div class="card">
            <h2>Overtime and risk</h2>
            <bar-list [rows]="overtime()" />
            <p class="hint">Share of employees with Medium or High risk.</p>
          </div>
        </div>
      </section>
    } @else if (!errors().length) {
      <div class="card"><div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div></div>
    }
  `,
})
export class Dashboard {
  private api = inject(Api);
  private auth = inject(AuthService);
  pct = pct;
  money = money;
  list = signal<EmployeeList | null>(null);
  depts = signal<DepartmentStats[]>([]);
  plan = signal<Plan | null>(null);
  report = signal<Report | null>(null);
  errors = signal<string[]>([]);

  firstName = computed(() => (this.auth.user()?.name ?? '').split(' ')[0]);
  leaversByDept = computed(() => this.depts().map((d) => ({ label: d.department, value: d.expected_leavers, text: `${d.expected_leavers} of ${d.headcount}` })));
  overtime = computed(() => ['Yes', 'No'].map((o) => {
    const group = (this.list()?.employees ?? []).filter((e) => e.overtime === o);
    const share = group.length ? group.filter((e) => e.risk_level !== 'Low').length / group.length : 0;
    return { label: o === 'Yes' ? 'Works overtime' : 'No overtime', value: share, text: pct(share, 0), color: o === 'Yes' ? 'var(--danger)' : 'var(--accent)' };
  }));

  constructor() {
    const fail = (e: HttpErrorResponse) => this.errors.set(errorText(e));
    this.api.employees().subscribe({ next: (l) => this.list.set(l), error: fail });
    this.api.departments().subscribe({ next: (d) => this.depts.set(d.departments), error: fail });
    this.api.report().subscribe({ next: (r) => this.report.set(r), error: fail });
    this.api.schema().subscribe({ next: (s) => this.api.plan(s.budget_defaults, null).subscribe({ next: (p) => this.plan.set(p), error: fail }), error: fail });
  }
}
