import { Component, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Api, SystemInfo, errorText } from '../api.service';
import { Icon } from '../ui';

/** DevOps & System Health: live service status from the API plus how the platform is built and delivered. */
@Component({
  selector: 'page-system',
  imports: [DatePipe, Icon],
  template: `
    <header class="page-head">
      <div><div class="eyebrow">DevOps &amp; System Health</div><h1>Platform status</h1>
        <p>Live health of the three containers, deployment details and the delivery pipeline that builds, tests and ships CertiHR.</p></div>
      <div class="actions"><button class="ghost" (click)="load()"><app-icon name="activity" />Refresh</button></div>
    </header>

    @if (errors().length) { <div class="alert">{{ errors().join(' ') }}</div> }

    @if (s(); as s) {
      <section class="kpis">
        <div class="kpi" [class.ok]="s.health.status === 'ok'" [class.danger]="s.health.status !== 'ok'"><small>Overall status</small><b class="cap">{{ s.health.status }}</b><span>checked {{ s.server_time | date: 'HH:mm:ss' }}</span></div>
        <div class="kpi"><small>Release</small><b>{{ s.version }}</b><span>image tag {{ s.image_tag }}</span></div>
        <div class="kpi"><small>Environment</small><b class="cap">{{ s.environment }}</b><span>host {{ s.server }}</span></div>
        <div class="kpi"><small>Data</small><b>{{ s.counts.employees }}</b><span>employees · {{ s.counts.users }} users · {{ s.counts.saved_assessments }} assessments</span></div>
      </section>

      <section class="grid two">
        <div class="card">
          <h2>Services (Docker Compose)</h2>
          @for (svc of s.services; track svc.name) {
            <div class="svc">
              <span class="ico-box"><app-icon [name]="svc.name === 'frontend' ? 'layers' : svc.name === 'ml-service' ? 'cpu' : 'server'" /></span>
              <div style="flex:1"><b>{{ svc.name }}</b><br /><small>{{ svc.technology }} · {{ svc.role }}</small></div>
              <span [class]="'pill ' + (state(svc.name, s) === 'ok' ? 'low' : 'high')">{{ state(svc.name, s) === 'ok' ? 'Healthy' : 'Down' }}</span>
            </div>
          }
          <div class="svc"><span class="ico-box"><app-icon name="box" /></span>
            <div style="flex:1"><b>database</b><br /><small>SQLite file on a Docker volume (certihr-data)</small></div>
            <span [class]="'pill ' + (s.health.database === 'ok' ? 'low' : 'high')">{{ s.health.database === 'ok' ? 'Healthy' : 'Down' }}</span></div>
        </div>
        <div class="card">
          <h2>Deployment details</h2>
          <table class="compact"><tbody>
            <tr><td>Application version</td><td class="num"><b>{{ s.version }}</b></td></tr>
            <tr><td>Git commit</td><td class="num"><code>{{ s.git_commit }}</code></td></tr>
            <tr><td>PHP runtime</td><td class="num">{{ s.php }}</td></tr>
            <tr><td>Model in production</td><td class="num">{{ s.health.ml_service.champion ?? '—' }} · v{{ s.health.ml_service.model_version ?? '—' }}</td></tr>
            <tr><td>Server host</td><td class="num">{{ s.server }}</td></tr>
            <tr><td>Server time (UTC)</td><td class="num">{{ s.server_time | date: 'yyyy-MM-dd HH:mm:ss' : 'UTC' }}</td></tr>
          </tbody></table>
        </div>
      </section>
    }

    <section class="card">
      <h2>Request journey</h2>
      <div class="flow">
        <div class="node">Browser<small>Angular UI</small></div><span class="arrow">→</span>
        <div class="node">Nginx :80<small>frontend container</small></div><span class="arrow">→ /api →</span>
        <div class="node">PHP API :80<small>validation, login, records, planner</small></div><span class="arrow">→ HTTP →</span>
        <div class="node">ML service :5000<small>scikit-learn model (internal)</small></div>
      </div>
      <p class="hint" style="margin-top:12px">All containers share the private bridge network <code>certihr-net</code>. Only the website (80) and the PHP API (8080) are published.</p>
    </section>

    <section class="grid three">
      <div class="card"><h2><app-icon name="git" /> CI/CD pipelines</h2>
        <table class="compact"><tbody>
          <tr><td><code>backend-ci.yml</code></td><td>Composer, php -l, PHPStan, PHPUnit</td></tr>
          <tr><td><code>frontend-ci.yml</code></td><td>npm ci, ESLint, tests, production build</td></tr>
          <tr><td><code>integration-e2e.yml</code></td><td>Compose stack + E2E tests; deploy only if green</td></tr>
        </tbody></table></div>
      <div class="card"><h2><app-icon name="cloud" /> Hosting</h2>
        <p class="hint">AWS EC2 (Ubuntu) with Docker Engine and the Compose plugin. Security group: SSH 22 (your IP only), HTTP 80, HTTPS 443, API 8080.</p></div>
      <div class="card"><h2><app-icon name="shield" /> Configuration</h2>
        <p class="hint">Ansible playbook <code>install_monitoring.yml</code> installs and verifies <code>curl</code> and <code>htop</code> in every running container (idempotent).</p></div>
    </section>
  `,
})
export class SystemHealth {
  private api = inject(Api);
  s = signal<SystemInfo | null>(null);
  errors = signal<string[]>([]);

  constructor() { this.load(); }

  load() {
    this.api.system().subscribe({ next: (s) => { this.s.set(s); this.errors.set([]); }, error: (e: HttpErrorResponse) => this.errors.set(errorText(e)) });
  }

  /** frontend is up if this page loaded; backend if it answered; ML service from the health check. */
  state(name: string, s: SystemInfo) {
    return name === 'ml-service' ? s.health.ml_service.status : 'ok';
  }
}
