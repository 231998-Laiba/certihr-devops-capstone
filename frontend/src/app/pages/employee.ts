import { Component, computed, inject, signal } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { Api, EmployeeDetail, errorText, label, money } from '../api.service';
import { EmptyState, Icon, RiskPill } from '../ui';

/** Employee profile: all record fields, model risk with explanation, keep-or-replace costs. */
@Component({
  selector: 'page-employee',
  imports: [DecimalPipe, RouterLink, RiskPill, Icon, EmptyState],
  template: `
    <header class="page-head">
      <div><a routerLink="/employees"><app-icon name="back" [size]="14" /> Employee records</a></div>
      @if (d(); as d) {
        <div class="actions">
          <button class="ghost" (click)="assess()"><app-icon name="activity" />Open in risk analysis</button>
          <button class="danger" (click)="remove()"><app-icon name="trash" />Delete record</button>
        </div>
      }
    </header>

    @if (errors().length) {
      <div class="card"><empty-state icon="alert" title="Could not load this employee" [text]="errors().join(' ')" /></div>
    }

    @if (d(); as d) {
      <section class="grid wide-left">
        <div class="card">
          <div class="profile-head">
            <span class="avatar">@if (d.employee.name) { {{ initials() }} } @else { <app-icon name="users" [size]="24" /> }</span>
            <div><h1>{{ d.employee.name || 'Employee ' + d.employee.id }}</h1>
              <small>{{ d.employee.id }} · {{ d.employee.record['JobRole'] }} · {{ d.employee.record['Department'] }} · source: {{ d.employee.source }}</small></div>
          </div>
          <h3>Employee record</h3>
          <div class="facts">
            @for (k of keys(); track k) { <div><small>{{ label(k) }}</small><b>{{ d.employee.record[k] }}</b></div> }
          </div>
        </div>

        <div class="stack">
          <div class="card result">
            <small>Chance of leaving (model v{{ d.model_version }})</small>
            <div class="big"><b>{{ d.prediction.probability * 100 | number: '1.0-0' }}%</b><risk-pill [level]="d.prediction.risk_level" /></div>
            <div class="gauge"><i [style.left.%]="d.prediction.probability * 100"></i></div>
            <small>Low &lt; 30% · Medium 30–60% · High ≥ 60%</small>
          </div>
          <div class="card">
            <h2>Keep or replace?</h2>
            <table class="compact"><tbody>
              <tr><td>Cost of replacing this person</td><td class="num">{{ money(d.budget.replacement_cost) }}</td></tr>
              <tr><td>Expected loss (risk × cost)</td><td class="num">{{ money(d.budget.expected_loss) }}</td></tr>
              <tr><td>Retention package cost</td><td class="num">{{ money(d.budget.package_cost) }}</td></tr>
              <tr><td>Expected saving of a package</td><td class="num" [class.good]="d.budget.expected_saving_of_package > 0" [class.bad]="d.budget.expected_saving_of_package <= 0">{{ money(d.budget.expected_saving_of_package) }}</td></tr>
            </tbody></table>
            <p [class]="d.budget.advice === 'keep' ? 'good' : 'warn'" style="margin-bottom:0"><b>{{ d.budget.advice === 'keep' ? 'Keep:' : 'Reserve:' }}</b>
              {{ d.budget.advice === 'keep' ? 'a retention package costs less than the expected loss.' : 'a package costs more than it saves; cover this role from the hiring reserve.' }}</p>
          </div>
          <div class="card">
            <h2>Main risk factors</h2>
            <p class="hint">How much the risk would drop if this value were typical for the company.</p>
            @for (f of d.prediction.drivers ?? []; track f.feature) {
              <div class="driver"><div style="flex:1"><span>{{ label(f.feature) }}: <b>{{ f.value }}</b> <small>(typical {{ f.typical }})</small></span>
                <div class="meter"><span [style.width.%]="(f.effect / maxEffect()) * 100"></span></div></div>
                <span class="num bad">+{{ f.effect * 100 | number: '1.1-1' }} pts</span></div>
            } @empty { <p class="hint">No single factor raises this employee's risk much above a typical employee.</p> }
          </div>
        </div>
      </section>
    } @else if (!errors().length) {
      <div class="card"><div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div></div>
    }
  `,
})
export class EmployeeProfile {
  private api = inject(Api);
  private router = inject(Router);
  private id = inject(ActivatedRoute).snapshot.paramMap.get('id') ?? '';
  label = label;
  money = money;
  d = signal<EmployeeDetail | null>(null);
  errors = signal<string[]>([]);
  keys = computed(() => Object.keys(this.d()?.employee.record ?? {}).sort((a, b) => label(a).localeCompare(label(b))));
  maxEffect = computed(() => Math.max(0.0001, ...(this.d()?.prediction.drivers ?? []).map((f) => f.effect)));
  initials = computed(() => (this.d()?.employee.name ?? '').split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase());

  constructor() {
    this.api.employee(this.id).subscribe({ next: (d) => this.d.set(d), error: (e: HttpErrorResponse) => this.errors.set(errorText(e)) });
  }

  assess() { this.router.navigate(['/risk'], { state: { record: this.d()?.employee.record, id: this.id } }); }

  remove() {
    if (!confirm(`Delete employee ${this.id}? This cannot be undone.`)) return;
    this.api.deleteEmployee(this.id).subscribe({ next: () => this.router.navigate(['/employees']), error: (e: HttpErrorResponse) => this.errors.set(errorText(e)) });
  }
}
