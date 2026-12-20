import { Component, inject, signal } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { RouterLink } from '@angular/router';
import { Subject, debounceTime } from 'rxjs';
import { Api, EmployeeList, errorText, money, pct } from '../api.service';
import { EmptyState, Icon, RiskPill } from '../ui';

/** Employee Intelligence: searchable, filterable list of all employee records with their model risk. */
@Component({
  selector: 'page-employees',
  imports: [DecimalPipe, FormsModule, RouterLink, RiskPill, Icon, EmptyState],
  template: `
    <header class="page-head">
      <div><div class="eyebrow">Employee Intelligence</div><h1>Employee records</h1>
        <p>Search and filter the workforce. Risk is calculated live by the model for every record; open a profile for the explanation and costs.</p></div>
      <div class="actions"><a routerLink="/risk"><button class="primary"><app-icon name="plus" />Add / assess employee</button></a>
        <button class="ghost" (click)="exportCsv()" [disabled]="!list()"><app-icon name="download" />Export</button></div>
    </header>

    @if (list(); as l) {
      <section class="kpis">
        <div class="kpi"><small>Showing</small><b>{{ l.summary.shown }} / {{ l.summary.total }}</b><span>employees match the filters</span></div>
        <div class="kpi danger"><small>High risk (all)</small><b>{{ l.summary.high }}</b><span>{{ pct(l.summary.high / l.summary.total) }}</span></div>
        <div class="kpi warn"><small>Medium risk (all)</small><b>{{ l.summary.medium }}</b><span>{{ pct(l.summary.medium / l.summary.total) }}</span></div>
        <div class="kpi ok"><small>Low risk (all)</small><b>{{ l.summary.low }}</b><span>{{ pct(l.summary.low / l.summary.total) }}</span></div>
      </section>
    }

    <div class="card">
      <div class="filters">
        <label class="field">Search<input placeholder="ID, name, role or department…" [(ngModel)]="q" (ngModelChange)="typed.next()" /></label>
        <label class="field">Department
          <select [(ngModel)]="department" (ngModelChange)="load()"><option value="">All departments</option>
            @for (d of departments(); track d) { <option [value]="d">{{ d }}</option> }</select></label>
        <label class="field">Risk level
          <select [(ngModel)]="risk" (ngModelChange)="load()"><option value="">All levels</option><option>High</option><option>Medium</option><option>Low</option></select></label>
        <label class="field">Overtime
          <select [(ngModel)]="overtime" (ngModelChange)="load()"><option value="">Any</option><option value="Yes">Works overtime</option><option value="No">No overtime</option></select></label>
      </div>

      @if (errors().length) { <div class="alert">{{ errors().join(' ') }}</div> }
      @if (loading()) { <div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div> }

      @if (list(); as l) {
        @if (l.employees.length) {
          <div class="scroll tall"><table>
            <thead><tr><th>Employee</th><th>Department</th><th class="hide-sm">Level</th><th class="hide-sm">Monthly income</th><th class="hide-sm">Years here</th><th>Overtime</th><th>Leave risk</th><th></th><th class="hide-sm">Advice</th></tr></thead>
            <tbody>
              @for (e of l.employees; track e.id) {
                <tr class="click" [routerLink]="['/employees', e.id]">
                  <td><b>{{ e.name || e.id }}</b><br /><small>{{ e.name ? e.id + ' · ' : '' }}{{ e.role }}</small></td>
                  <td>{{ e.department }}</td><td class="hide-sm">{{ e.job_level }}</td>
                  <td class="hide-sm">{{ money(e.income) }}</td><td class="hide-sm">{{ e.years_at_company }}</td><td>{{ e.overtime }}</td>
                  <td><b>{{ e.probability * 100 | number: '1.0-0' }}%</b></td><td><risk-pill [level]="e.risk_level" /></td>
                  <td class="hide-sm"><span [class]="'tag ' + e.advice">{{ e.advice === 'keep' ? 'Keep' : 'Reserve' }}</span></td>
                </tr>
              }
            </tbody>
          </table></div>
        } @else {
          <empty-state icon="search" title="No employees match these filters" text="Try another search word or clear the filters." >
            <button class="ghost" (click)="clear()">Clear filters</button>
          </empty-state>
        }
      }
    </div>
  `,
})
export class Employees {
  private api = inject(Api);
  pct = pct;
  money = money;
  list = signal<EmployeeList | null>(null);
  departments = signal<string[]>([]);
  loading = signal(true);
  errors = signal<string[]>([]);
  q = '';
  department = '';
  risk = '';
  overtime = '';
  typed = new Subject<void>();     // search box: wait until the user stops typing

  constructor() {
    this.typed.pipe(debounceTime(300)).subscribe(() => this.load());
    this.load();
  }

  load() {
    this.loading.set(true);
    this.api.employees({ q: this.q, department: this.department, risk: this.risk, overtime: this.overtime }).subscribe({
      next: (l) => { this.list.set(l); this.departments.set(l.summary.departments); this.loading.set(false); this.errors.set([]); },
      error: (e: HttpErrorResponse) => { this.errors.set(errorText(e)); this.loading.set(false); },
    });
  }
  clear() { this.q = this.department = this.risk = this.overtime = ''; this.load(); }

  /** Downloads the filtered list as a CSV file. */
  exportCsv() {
    const rows = this.list()?.employees ?? [];
    const lines = ['id,name,department,role,overtime,probability,risk_level,replacement_cost,advice',
      ...rows.map((e) => [e.id, `"${e.name ?? ''}"`, e.department, `"${e.role}"`, e.overtime, e.probability, e.risk_level, e.replacement_cost, e.advice].join(','))];
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv' }));
    a.download = 'certihr_employees.csv';
    a.click();
    URL.revokeObjectURL(a.href);
  }
}
