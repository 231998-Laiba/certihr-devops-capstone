import { HttpClient } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { Observable } from 'rxjs';

export type Value = string | number;
export type EmployeeRecord = Record<string, Value>;

export interface Prediction {
  probability: number;
  risk_level: 'Low' | 'Medium' | 'High';
  will_leave: boolean;
  drivers?: { feature: string; value: Value; typical: Value; effect: number }[];
  budget?: KeepOrReplace;
  model_version?: string;
  champion?: string;
}

export interface KeepOrReplace {
  replacement_cost: number;
  package_cost: number;
  expected_loss: number;
  expected_saving_of_package: number;
  advice: 'keep' | 'reserve';
}

/** One employee in the list: record summary + real model risk + keep-or-replace numbers. */
export interface Employee extends Prediction, KeepOrReplace {
  id: string;
  name: string | null;
  department: string;
  role: string;
  overtime: string;
  income: number;
  job_level: number;
  age: number;
  years_at_company: number;
}

export interface EmployeeList {
  summary: { total: number; shown: number; high: number; medium: number; low: number; expected_leavers: number; expected_replacement_cost: number; departments: string[] };
  employees: Employee[];
  model_version: string;
}

export interface EmployeeDetail {
  employee: { id: string; name: string | null; record: EmployeeRecord; source: string };
  prediction: Prediction;
  budget: KeepOrReplace;
  model_version: string;
}

export interface SavedAssessment {
  id: number; employee_id: string | null; label: string | null; probability: number;
  risk_level: string; advice: string; model_version: string; created_at: string;
}

export interface DepartmentStats {
  department: string; headcount: number; high: number; medium: number; low: number; average_risk: number;
  expected_leavers: number; expected_replacement_cost: number; average_monthly_income: number; overtime_share: number; keep_advice: number;
}

export interface SystemInfo {
  application: string; version: string; environment: string; image_tag: string; git_commit: string; server_time: string; php: string; server: string;
  health: { status: string; database: string; ml_service: { status: string; model_version?: string; champion?: string; error?: string } };
  counts: { employees: number; users: number; saved_assessments: number };
  services: { name: string; technology: string; role: string }[];
}

export interface FieldRule {
  type: 'number' | 'category';
  min?: number;
  max?: number;
  integer?: boolean;
  values?: string[];
}

export interface Schema {
  inputs: string[];
  schema: Record<string, FieldRule>;
  defaults: EmployeeRecord;
  bands: { low: number; high: number };
  budget_defaults: PlanSettings;
  model_version: string;
  champion: string;
}

export interface PlanSettings {
  replacement_share_by_level: Record<string, number>;
  package_share: number;
  effectiveness: number;
  confidence: number;
}

export interface Plan {
  settings: PlanSettings;
  team_size: number;
  keep_pot: number;
  reserve_pot: number;
  total_budget: number;
  do_nothing_budget: number;
  saving_vs_do_nothing: number;
  expected_replacement_cost_before: number;
  expected_replacement_cost_after: number;
  expected_leavers_before: number;
  expected_leavers_after: number;
  packages: number;
  chosen: { id: string; role: string; department: string; probability: number; probability_after: number; package_cost: number; replacement_cost: number; expected_saving: number }[];
  curve: { employees: number; keep: number; reserve: number; total: number }[];
  budget_check?: { budget: number; chance_enough_with_plan: number; chance_enough_doing_nothing: number };
}

export interface BudgetCheck {
  expected_replacement_cost: number;
  sd: number;
  reserve_90: number;
  monte_carlo_90: number;
  normal_vs_mc_error: number;
  actual_replacement_cost: number;
  reserve_covers_actual: boolean;
  coverage_by_confidence: Record<string, number>;
  flat_rate_reserve_90: number;
  predicted_leavers: number;
  actual_leavers: number;
}

export interface ModelRow {
  model: string;
  params: Record<string, Value>;
  cv_auc: number;
  cv_auc_std: number;
  cv_accuracy: number;
  cv_gap: number;
  train_accuracy: number;
  test: { accuracy: number; roc_auc: number; precision: number; recall: number; f1: number; weighted_f1: number; mcc: number; brier: number; predicted_leavers: number; actual_leavers: number; confusion_matrix: number[][] };
  test_gap: number;
  eligible: boolean;
  champion: boolean;
}

export interface Report {
  version: string;
  trained_at: string;
  data: { rows: number; columns: number; left: number; stayed: number; sha256: string };
  split: { train: number; test: number; test_size: number; seed: number };
  features: { raw_inputs: string[]; dropped: string[]; engineered: string[]; categorical: string[]; model_inputs_after_one_hot: number };
  selection: { rule: string; eligible: string[]; champion: string; best_cv_model: string };
  models: ModelRow[];
  champion: string;
  baseline_accuracy: number;
  champion_test: ModelRow['test'];
  champion_ci_accuracy: [number, number];
  gates: { thresholds: Record<string, number>; passed: Record<string, boolean>; all_passed: boolean; leaver_count_error: number };
  budget: {
    settings: PlanSettings;
    test_check: BudgetCheck;
    cv_fold_checks: { reserve_90: number; actual: number; covered: boolean }[];
    demo_plan: { employees: number; keep_pot: number; reserve_pot: number; total: number; do_nothing_total: number };
    sensitivity: { effectiveness: number; employees: number; keep_pot: number; reserve_pot: number; total: number; saving_vs_do_nothing: number }[];
  };
  parity_max_diff: number;
}

export interface RegistryEntry {
  version: string;
  trained_at: string;
  champion: string;
  data_sha256: string;
  test_accuracy: number;
  test_auc: number;
  overfit_gap: number;
  leaver_count_error: number;
  gates_passed: boolean;
  status: string;
}

export interface BatchResult {
  summary: { rows: number; valid: number; invalid: number; high: number; medium: number };
  results: (Partial<Prediction> & { id: string; department?: string; role?: string; error?: string[] })[];
  drift: { status: string; rows: number; note: string | null; features: { feature: string; psi: number; status: string }[] } | null;
}

/** All calls to the PHP REST API. The login token is added automatically by authInterceptor. */
@Injectable({ providedIn: 'root' })
export class Api {
  private http = inject(HttpClient);
  readonly online = signal<boolean | null>(null);   // null = not checked yet
  readonly version = signal('');

  /** Public health check (PHP + database + ML service). */
  health() {
    this.http.get<{ status: string; ml_service: { model_version?: string } }>('/api/health').subscribe({
      next: (h) => { this.online.set(h.status === 'ok'); this.version.set(h.ml_service.model_version ?? ''); },
      error: () => this.online.set(false),
    });
  }
  schema(): Observable<Schema> { return this.http.get<Schema>('/api/schema'); }
  report(): Observable<Report> { return this.http.get<Report>('/api/report'); }
  registry(): Observable<{ versions: RegistryEntry[] }> { return this.http.get<{ versions: RegistryEntry[] }>('/api/registry'); }
  employees(filters: Record<string, string> = {}): Observable<EmployeeList> {
    return this.http.get<EmployeeList>('/api/employees', { params: filters });
  }
  employee(id: string): Observable<EmployeeDetail> { return this.http.get<EmployeeDetail>(`/api/employees/${encodeURIComponent(id)}`); }
  createEmployee(record: EmployeeRecord, name: string): Observable<EmployeeDetail & { id: string }> {
    return this.http.post<EmployeeDetail & { id: string }>('/api/employees', { record, name });
  }
  deleteEmployee(id: string) { return this.http.delete<{ deleted: string }>(`/api/employees/${encodeURIComponent(id)}`); }
  predict(record: EmployeeRecord, save = false, label = '', employeeId?: string): Observable<Prediction & { saved_id?: number }> {
    return this.http.post<Prediction & { saved_id?: number }>('/api/predict', { record, save, label, ...(employeeId ? { employee_id: employeeId } : {}) });
  }
  predictions(): Observable<{ predictions: SavedAssessment[] }> { return this.http.get<{ predictions: SavedAssessment[] }>('/api/predictions'); }
  departments(): Observable<{ departments: DepartmentStats[] }> { return this.http.get<{ departments: DepartmentStats[] }>('/api/analytics/departments'); }
  system(): Observable<SystemInfo> { return this.http.get<SystemInfo>('/api/system'); }
  batch(rows: EmployeeRecord[]): Observable<BatchResult> { return this.http.post<BatchResult>('/api/batch', { employees: rows }); }
  plan(settings: PlanSettings, budget: number | null, employees?: EmployeeRecord[]): Observable<Plan> {
    return this.http.post<Plan>('/api/plan', { settings, budget, ...(employees ? { employees } : {}) });
  }
}

/** Turns an HTTP error into readable messages for the page. */
export function errorText(e: { error?: { details?: string[]; error?: string }; status?: number }): string[] {
  if (e.status === 0) return ['The CertiHR API is not reachable. Is the backend running?'];
  return e.error?.details ?? [e.error?.error ?? 'Something went wrong'];
}

/** Friendly labels for the dataset columns. */
export const LABELS: Record<string, string> = {
  Age: 'Age', BusinessTravel: 'Business travel', DailyRate: 'Daily rate', Department: 'Department',
  DistanceFromHome: 'Distance from home (km)', Education: 'Education level (1-5)', EducationField: 'Education field',
  EnvironmentSatisfaction: 'Environment satisfaction', Gender: 'Gender', HourlyRate: 'Hourly rate',
  JobInvolvement: 'Job involvement', JobLevel: 'Job level (1-5)', JobRole: 'Job role', JobSatisfaction: 'Job satisfaction',
  MaritalStatus: 'Marital status', MonthlyIncome: 'Monthly income ($)', MonthlyRate: 'Monthly rate',
  NumCompaniesWorked: 'Companies worked before', OverTime: 'Works overtime', PercentSalaryHike: 'Last salary hike (%)',
  PerformanceRating: 'Performance rating', RelationshipSatisfaction: 'Relationship satisfaction',
  StockOptionLevel: 'Stock option level', TotalWorkingYears: 'Total working years', TrainingTimesLastYear: 'Trainings last year',
  WorkLifeBalance: 'Work-life balance', YearsAtCompany: 'Years at company', YearsInCurrentRole: 'Years in current role',
  YearsSinceLastPromotion: 'Years since last promotion', YearsWithCurrManager: 'Years with current manager',
};
export const label = (k: string) => LABELS[k] ?? k;
export const pct = (v: number | null | undefined, d = 1) => (v == null ? '-' : (v * 100).toFixed(d) + '%');
/** Money: $1,234,567 -> "$1.23M", $45,600 -> "$45.6k". */
export const money = (v: number | null | undefined) => {
  if (v == null) return '-';
  const a = Math.abs(v), sign = v < 0 ? '-' : '';
  return a >= 1e6 ? `${sign}$${(a / 1e6).toFixed(2)}M` : a >= 1e3 ? `${sign}$${(a / 1e3).toFixed(1)}k` : `${sign}$${a.toFixed(0)}`;
};

/** Minimal CSV parser (handles quoted values). */
export function parseCsv(text: string): EmployeeRecord[] {
  const rows: string[][] = [];
  let row: string[] = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim() !== '')) rows.push(row);
  const [head, ...body] = rows;
  if (!head) return [];
  return body.map((r) => Object.fromEntries(head.map((h, i) => {
    const v = (r[i] ?? '').trim();
    return [h.trim(), v !== '' && !isNaN(Number(v)) ? Number(v) : v];
  })));
}
