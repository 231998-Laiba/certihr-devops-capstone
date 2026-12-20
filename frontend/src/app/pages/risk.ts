import { Component, computed, inject, signal } from '@angular/core';
import { DatePipe, DecimalPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { Router } from '@angular/router';
import { Api, EmployeeRecord, Prediction, SavedAssessment, Schema, errorText, label, money } from '../api.service';
import { EmptyState, Icon, RiskPill } from '../ui';

/** Input groups of the form (all 30 model inputs of the IBM HR dataset). */
const GROUPS: { title: string; fields: string[] }[] = [
  { title: 'Job', fields: ['Department', 'JobRole', 'JobLevel', 'OverTime', 'BusinessTravel', 'PerformanceRating', 'TrainingTimesLastYear'] },
  { title: 'Pay', fields: ['MonthlyIncome', 'PercentSalaryHike', 'StockOptionLevel', 'DailyRate', 'HourlyRate', 'MonthlyRate'] },
  { title: 'Career', fields: ['TotalWorkingYears', 'YearsAtCompany', 'YearsInCurrentRole', 'YearsSinceLastPromotion', 'YearsWithCurrManager', 'NumCompaniesWorked'] },
  { title: 'Survey answers (1 = low, 4 = high)', fields: ['JobSatisfaction', 'EnvironmentSatisfaction', 'RelationshipSatisfaction', 'WorkLifeBalance', 'JobInvolvement'] },
  { title: 'Personal', fields: ['Age', 'Gender', 'MaritalStatus', 'Education', 'EducationField', 'DistanceFromHome'] },
];

/**
 * Attrition Risk Analysis: enter employee features -> PHP validates -> Python model predicts ->
 * result with explanation. The result can be saved (assessment history) or added as an employee record.
 */
@Component({
  selector: 'page-risk',
  imports: [FormsModule, DecimalPipe, DatePipe, RiskPill, Icon, EmptyState],
  template: `
    <header class="page-head">
      <div><div class="eyebrow">Attrition Risk Analysis</div><h1>Assess an employee</h1>
        <p>Enter the 30 inputs used by the model. The PHP API checks every field, the Python ML service predicts the risk and explains
          which values push it up, and the planner rules say whether keeping this person pays off.</p></div>
      <div class="actions"><button class="ghost" (click)="typical()">Typical employee</button></div>
    </header>

    @if (schema(); as s) {
      <div class="grid check">
        <form class="card form" (ngSubmit)="run()">
          @for (g of groups; track g.title) {
            <fieldset><legend>{{ g.title }}</legend>
              <div class="fields">
                @for (f of g.fields; track f) {
                  <label><span>{{ label(f) }}</span>
                    @if (s.schema[f].type === 'category') {
                      <select [name]="f" [(ngModel)]="rec[f]">@for (v of s.schema[f].values; track v) { <option [value]="v">{{ v }}</option> }</select>
                    } @else {
                      <input type="number" [name]="f" [(ngModel)]="rec[f]" [min]="s.schema[f].min ?? 0" [max]="(s.schema[f].max ?? 99) <= 5 ? (s.schema[f].max ?? null) : null" step="1" />
                      <!-- valid range taken from the dataset (the PHP API rejects values outside it) -->
                      <small class="range">Range {{ s.schema[f].min }}–{{ s.schema[f].max }}</small>
                    }
                  </label>
                }
              </div>
            </fieldset>
          }
          <button class="primary" type="submit" [disabled]="busy()"><app-icon name="activity" />{{ busy() ? 'Predicting…' : 'Predict attrition risk' }}</button>
        </form>

        <div class="stack">
          @if (errors().length) { <div class="alert"><b>Please check:</b><ul>@for (e of errors(); track e) { <li>{{ e }}</li> }</ul></div> }
          @if (notice()) { <div class="notice">{{ notice() }}</div> }
          @if (result(); as r) {
            <div class="card result">
              <small>{{ who() }}</small>
              <div class="big"><b>{{ r.probability * 100 | number: '1.0-0' }}%</b><risk-pill [level]="r.risk_level" /></div>
              <div class="gauge"><i [style.left.%]="r.probability * 100"></i></div>
              <p>{{ r.will_leave ? 'The model expects this employee to leave.' : 'The model expects this employee to stay.' }}
                Predicted by <b>{{ r.champion }}</b> (v{{ r.model_version }}) in the Python ML service.</p>
              <div class="actions">
                <input style="flex:1;min-width:160px" placeholder="Label, e.g. Q1 review – Sales" [(ngModel)]="saveLabel" name="label" />
                <button class="ghost" (click)="save()" [disabled]="busy()"><app-icon name="check" />Save assessment</button>
                <button class="ghost" (click)="addEmployee()" [disabled]="busy()"><app-icon name="plus" />Add as employee</button>
              </div>
            </div>
            @if (r.budget; as k) {
              <div class="card">
                <h2>Keep or replace?</h2>
                <table class="compact"><tbody>
                  <tr><td>Cost of replacing this person</td><td class="num">{{ money(k.replacement_cost) }}</td></tr>
                  <tr><td>Expected loss = risk × replacing cost</td><td class="num">{{ money(k.expected_loss) }}</td></tr>
                  <tr><td>Retention package cost</td><td class="num">{{ money(k.package_cost) }}</td></tr>
                  <tr><td>Expected saving of a package</td><td class="num" [class.good]="k.expected_saving_of_package > 0" [class.bad]="k.expected_saving_of_package <= 0">{{ money(k.expected_saving_of_package) }}</td></tr>
                </tbody></table>
                <p [class]="k.advice === 'keep' ? 'good' : 'warn'" style="margin-bottom:0"><b>{{ k.advice === 'keep' ? 'Keep:' : 'Reserve:' }}</b>
                  {{ k.advice === 'keep' ? 'a retention package is cheaper than the expected cost of losing this person.' : 'a package costs more than it is expected to save; use the hiring reserve.' }}</p>
              </div>
            }
            <div class="card">
              <h2>What pushes the risk up</h2>
              @for (d of r.drivers ?? []; track d.feature) {
                <div class="driver"><div style="flex:1"><span>{{ label(d.feature) }}: <b>{{ d.value }}</b> <small>(typical {{ d.typical }})</small></span>
                  <div class="meter"><span [style.width.%]="(d.effect / maxEffect()) * 100"></span></div></div>
                  <span class="num bad">+{{ d.effect * 100 | number: '1.1-1' }} pts</span></div>
              } @empty { <p class="hint">No single input raises the risk much above a typical employee.</p> }
            </div>
          } @else if (!errors().length) {
            <div class="card"><empty-state icon="activity" title="No assessment yet" text="Fill in the form (or start from a typical employee) and press Predict attrition risk." /></div>
          }

          <div class="card">
            <h2>Saved assessments</h2>
            @if (history().length) {
              <div class="scroll short"><table class="compact">
                <thead><tr><th>When</th><th>Label</th><th>Risk</th><th>Advice</th></tr></thead>
                <tbody>
                  @for (h of history(); track h.id) {
                    <tr><td>{{ h.created_at | date: 'MMM d, HH:mm' }}</td><td>{{ h.label || h.employee_id || '—' }}</td>
                      <td>{{ h.probability * 100 | number: '1.0-0' }}% <risk-pill [level]="h.risk_level" /></td><td><span [class]="'tag ' + h.advice">{{ h.advice }}</span></td></tr>
                  }
                </tbody>
              </table></div>
            } @else { <p class="hint">Assessments you save appear here. They are stored in the PHP backend database.</p> }
          </div>
        </div>
      </div>
    } @else if (errors().length) {
      <div class="alert">{{ errors().join(' ') }}</div>
    } @else { <div class="card"><div class="skeleton"></div><div class="skeleton"></div></div> }
  `,
})
export class RiskAnalysis {
  private api = inject(Api);
  private router = inject(Router);
  groups = GROUPS;
  label = label;
  money = money;
  schema = signal<Schema | null>(null);
  rec: EmployeeRecord = {};
  result = signal<Prediction | null>(null);
  history = signal<SavedAssessment[]>([]);
  errors = signal<string[]>([]);
  notice = signal('');
  busy = signal(false);
  who = signal('Prediction');
  saveLabel = '';
  private employeeId: string | undefined;
  maxEffect = computed(() => Math.max(0.0001, ...(this.result()?.drivers ?? []).map((d) => d.effect)));

  constructor() {
    const state = history.state as { record?: EmployeeRecord; id?: string };   // when opened from a profile
    this.api.schema().subscribe({
      next: (s) => {
        this.schema.set(s);
        this.rec = { ...(state.record ?? s.defaults) };
        if (state.record) { this.employeeId = state.id; this.who.set(`Employee ${state.id}`); this.saveLabel = `Review ${state.id}`; this.run(); }
      },
      error: (e: HttpErrorResponse) => this.errors.set(errorText(e)),
    });
    this.loadHistory();
  }

  typical() { this.rec = { ...this.schema()!.defaults }; this.employeeId = undefined; this.who.set('Typical employee'); this.run(); }
  loadHistory() { this.api.predictions().subscribe({ next: (h) => this.history.set(h.predictions), error: () => undefined }); }

  /** Sends the form to the API and shows the prediction. */
  run() {
    this.busy.set(true);
    this.errors.set([]);
    this.notice.set('');
    this.api.predict(this.rec).subscribe({
      next: (r) => { this.result.set(r); this.busy.set(false); },
      error: (e: HttpErrorResponse) => { this.result.set(null); this.errors.set(errorText(e)); this.busy.set(false); },
    });
  }

  /** Result submission: the backend stores the assessment for this user. */
  save() {
    this.busy.set(true);
    this.api.predict(this.rec, true, this.saveLabel, this.employeeId).subscribe({
      next: (r) => { this.result.set(r); this.notice.set(`Assessment saved (#${r.saved_id}).`); this.busy.set(false); this.loadHistory(); },
      error: (e: HttpErrorResponse) => { this.errors.set(errorText(e)); this.busy.set(false); },
    });
  }

  /** Creates a new employee record from the form and opens the profile. */
  addEmployee() {
    const name = prompt('Name for the new employee record (optional):', '') ?? '';
    this.busy.set(true);
    this.api.createEmployee(this.rec, name).subscribe({
      next: (r) => this.router.navigate(['/employees', r.id]),
      error: (e: HttpErrorResponse) => { this.errors.set(errorText(e)); this.busy.set(false); },
    });
  }
}
