import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { filter, map } from 'rxjs';
import { Api } from './api.service';
import { AuthService } from './auth';
import { Icon } from './ui';

/** App shell: navy sidebar with the 7 sections, top bar with page name and user, page content. */
@Component({
  selector: 'app-root',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, Icon],
  template: `
    @if (auth.loggedIn()) {
      <div class="shell">
        <aside class="side" [class.open]="menuOpen()">
          <div class="brand">
            <span class="logo"><app-icon name="shield" [size]="20" /></span>
            <div><b>CERTIHR</b><small>Intelligent Employee Retention &amp; Workforce Decisions</small></div>
          </div>
          <nav (click)="menuOpen.set(false)">
            <div class="nav-label">Overview</div>
            <a routerLink="/" [routerLinkActiveOptions]="{ exact: true }" routerLinkActive="on"><app-icon name="dashboard" />Executive Dashboard</a>
            <div class="nav-label">Workforce</div>
            <a routerLink="/employees" routerLinkActive="on"><app-icon name="users" />Employee Intelligence</a>
            <a routerLink="/risk" routerLinkActive="on"><app-icon name="activity" />Attrition Risk Analysis</a>
            <a routerLink="/planner" routerLinkActive="on"><app-icon name="wallet" />Retention Budget Planner</a>
            <a routerLink="/analytics" routerLinkActive="on"><app-icon name="chart" />Team Analytics</a>
            <div class="nav-label">Platform</div>
            <a routerLink="/models" routerLinkActive="on"><app-icon name="target" />Model Performance</a>
            <a routerLink="/system" routerLinkActive="on"><app-icon name="server" />DevOps &amp; System Health</a>
          </nav>
          <div class="foot">
            <div class="status-line">
              <span class="dot" [class.ok]="api.online()" [class.bad]="api.online() === false"></span>
              @if (api.online() === null) { Checking services… }
              @else if (api.online()) { All services online }
              @else { A service is offline }
            </div>
            @if (api.version()) { <small>Model v{{ api.version() }}</small> }
          </div>
        </aside>
        <div>
          <header class="top">
            <button class="ghost menu-btn" (click)="menuOpen.set(!menuOpen())" aria-label="Open menu"><app-icon name="menu" /></button>
            <div class="crumb">CertiHR / <b>{{ section() }}</b></div>
            <span class="spacer"></span>
            <div class="user">
              <span class="avatar" [title]="auth.user()?.email">{{ initials() }}</span>
              <span class="hide-sm"><b>{{ auth.user()?.name }}</b><br /><small>HR workspace</small></span>
              <button class="ghost" (click)="auth.logout()" title="Sign out"><app-icon name="logout" /><span class="hide-sm">Sign out</span></button>
            </div>
          </header>
          <main class="main"><router-outlet /></main>
        </div>
      </div>
    } @else {
      <router-outlet />
    }
  `,
})
export class App implements OnInit {
  api = inject(Api);
  auth = inject(AuthService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  menuOpen = signal(false);   // sidebar drawer on mobile

  /** Section name of the current page, taken from the route data in app.routes.ts. */
  section = toSignal(this.router.events.pipe(
    filter((e) => e instanceof NavigationEnd),
    map(() => {
      let r = this.route.snapshot;
      while (r.firstChild) r = r.firstChild;
      return (r.data['section'] as string) ?? 'Executive Dashboard';
    }),
  ), { initialValue: 'Executive Dashboard' });

  initials = computed(() => (this.auth.user()?.name ?? '?').split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase());

  ngOnInit() { this.api.health(); }
}
