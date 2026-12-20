import { Component, inject, signal } from '@angular/core';
import { DecimalPipe, JsonPipe } from '@angular/common';
import { Api, RegistryEntry, Report, pct } from '../api.service';

@Component({
  selector: 'page-models',
  imports: [DecimalPipe, JsonPipe],
  template: `
    <header class="page-head"><div><div class="eyebrow">Model Performance</div><h1>Model performance &amp; reliability</h1><p>How the attrition model was trained, compared, checked and released. Every number on this page is read from the training report written by <code>ml-service/training/train.py</code>; nothing is typed in by hand.</p></div></header>

    @if (r(); as r) {
      <section class="card">
        <h2>Pipeline</h2>
        <ol class="pipeline">
          <li><b>Data validation</b><span>{{ r.data.rows }} rows, {{ r.data.columns }} columns, no missing values, no duplicates</span></li>
          <li><b>Feature engineering</b><span>{{ r.features.dropped.length }} useless columns dropped, {{ r.features.engineered.length }} new features added</span></li>
          <li><b>80/20 split</b><span>{{ r.split.train }} train / {{ r.split.test }} test, stratified, seed {{ r.split.seed }}</span></li>
          <li><b>Preprocessing</b><span>scaling + one-hot, fitted on train only → {{ r.features.model_inputs_after_one_hot }} model inputs</span></li>
          <li><b>Train 4 models</b><span>LR, Decision Tree, Random Forest, Gradient Boosting · 5-fold CV grid search</span></li>
          <li><b>Select</b><span>{{ r.champion }}</span></li>
          <li><b>Quality gates</b><span>{{ r.gates.all_passed ? 'all passed → production' : 'failed → rejected' }}</span></li>
          <li><b>Serve</b><span>scikit-learn pipeline → Python ML service → PHP API</span></li>
        </ol>
      </section>

      <section class="card">
        <h2>Model comparison</h2>
        <p class="hint">CV = 5-fold cross-validation on the 80% training split. Gap = train accuracy − test accuracy (overfitting check). Leavers = sum of predicted chances vs the real number (needed for the budget planner).</p>
        <div class="scroll"><table>
          <thead><tr><th>Model</th><th>CV AUC</th><th>CV acc</th><th>CV gap</th><th>Test acc</th><th>Test AUC</th><th>F1 (leavers)</th><th>Train−test gap</th><th>Leavers pred / real</th><th></th></tr></thead>
          <tbody>
            @for (m of r.models; track m.model) {
              <tr [class.champ]="m.champion">
                <td><b>{{ m.model }}</b><br /><small>{{ params(m.params) }}</small></td>
                <td>{{ m.cv_auc | number: '1.3-3' }}</td><td>{{ pct(m.cv_accuracy) }}</td><td>{{ m.cv_gap * 100 | number: '1.1-1' }}</td>
<td><b>{{ pct(m.test.accuracy) }}</b></td><td>{{ m.test.roc_auc | number: '1.3-3' }}</td>
                <td>{{ m.test.f1 | number: '1.2-2' }}</td><td [class.bad]="m.test_gap > 0.05">{{ m.test_gap * 100 | number: '1.1-1' }}</td>
                <td>{{ m.test.predicted_leavers }} / {{ m.test.actual_leavers }}</td>
                <td>@if (m.champion) { <span class="pill low">Champion</span> } @else if (m.eligible) { <span class="pill medium">Eligible</span> }</td>
              </tr>
            }
          </tbody>
        </table></div>
        <p class="rule"><b>Selection rule:</b> {{ r.selection.rule }}</p>
      </section>

      <section class="grid two">
        <div class="card">
          <h2>Champion on the untouched test set</h2>
          <table class="compact"><tbody>
            <tr><td>Accuracy</td><td class="num"><b>{{ pct(r.champion_test.accuracy) }}</b> (95% CI {{ pct(r.champion_ci_accuracy[0]) }}–{{ pct(r.champion_ci_accuracy[1]) }})</td></tr>
            <tr><td>"Everyone stays" baseline</td><td class="num">{{ pct(r.baseline_accuracy) }}</td></tr>
            <tr><td>ROC-AUC</td><td class="num">{{ r.champion_test.roc_auc | number: '1.3-3' }}</td></tr>
            <tr><td>Precision / recall (leavers)</td><td class="num">{{ r.champion_test.precision | number: '1.2-2' }} / {{ r.champion_test.recall | number: '1.2-2' }}</td></tr>
            <tr><td>Weighted F1 / MCC</td><td class="num">{{ r.champion_test.weighted_f1 | number: '1.3-3' }} / {{ r.champion_test.mcc | number: '1.3-3' }}</td></tr>
            <tr><td>Confusion matrix [[TN, FP], [FN, TP]]</td><td class="num">{{ r.champion_test.confusion_matrix | json }}</td></tr>
          </tbody></table>
        </div>
        <div class="card">
          <h2>Quality gates</h2>
          <table class="compact"><tbody>
            @for (g of gates(r); track g.name) {
              <tr><td>{{ g.name }}</td><td class="num">{{ g.rule }}</td><td>{{ g.ok ? '✔ pass' : '✘ fail' }}</td></tr>
            }
          </tbody></table>
          <p class="hint">If any gate fails, the pipeline stops with an error, the model is marked "rejected" in the registry and CI turns red.</p>
        </div>
      </section>

      <section class="card">
        <h2>Model registry</h2>
        <table>
          <thead><tr><th>Version</th><th>Trained</th><th>Model</th><th>Data hash</th><th>Test acc</th><th>Gap</th><th>Leaver error</th><th>Status</th></tr></thead>
          <tbody>
            @for (v of registry(); track v.version) {
              <tr><td>{{ v.version }}</td><td>{{ v.trained_at.slice(0, 16).replace('T', ' ') }}</td><td>{{ v.champion }}</td><td><code>{{ v.data_sha256 }}</code></td>
                <td>{{ pct(v.test_accuracy) }}</td><td>{{ v.overfit_gap * 100 | number: '1.1-1' }}</td><td>{{ pct(v.leaver_count_error) }}</td>
                <td><span class="pill" [class]="'pill ' + (v.status === 'production' ? 'low' : v.status === 'archived' ? 'gray' : 'high')">{{ v.status }}</span></td></tr>
            }
          </tbody>
        </table>
      </section>
    }
  `,
})
export class Models {
  private api = inject(Api);
  pct = pct;
  r = signal<Report | null>(null);
  registry = signal<RegistryEntry[]>([]);

  constructor() {
    this.api.report().subscribe((r) => this.r.set(r));
    this.api.registry().subscribe((x) => this.registry.set([...x.versions].reverse()));
  }

  params(p: Record<string, unknown>) { return Object.entries(p).map(([k, v]) => `${k}=${v}`).join(', '); }
  gates(r: Report) {
    const t = r.gates.thresholds, p = r.gates.passed;
    return [
      { name: 'Test accuracy', rule: `≥ ${t['min_test_accuracy'] * 100}%`, ok: p['min_test_accuracy'] },
      { name: 'No overfitting', rule: `train − test ≤ ${t['max_overfit_gap'] * 100} pts`, ok: p['max_overfit_gap'] },
      { name: 'Beats "everyone stays"', rule: `> ${pct(r.baseline_accuracy)}`, ok: p['min_beats_baseline'] },
      { name: 'Predicted leavers close to real (budget planner)', rule: `error ≤ ${t['max_leaver_count_error'] * 100}%`, ok: p['max_leaver_count_error'] },
    ];
  }
}
