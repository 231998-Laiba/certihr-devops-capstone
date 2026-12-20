import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, Router } from '@angular/router';
import { AuthService } from '../auth';
import { errorText } from '../api.service';
import { Icon } from '../ui';

/** Sign in / create account. Accounts are stored by the PHP backend (passwords hashed with bcrypt). */
@Component({
  selector: 'page-login',
  imports: [FormsModule, Icon],
  template: `
    <div class="auth-page">
      <section class="auth-hero">
        <div class="brand"><span class="logo"><app-icon name="shield" [size]="20" /></span><div><b>CERTIHR</b><small>Intelligent Employee Retention &amp; Workforce Decisions</small></div></div>
        <div>
          <h1>Know who may leave, why, and what it will cost.</h1>
          <p>CertiHR scores every employee with a trained attrition model, explains the main risk factors and plans next year's
            budget: money to keep the right people plus a hiring reserve for the people who still leave.</p>
          <ul>
            <li><app-icon name="activity" />Attrition risk from a model tested on 294 unseen employees</li>
            <li><app-icon name="wallet" />Keep-or-Replace budget planner with a confidence level</li>
            <li><app-icon name="server" />PHP API, Python ML service and Angular UI in Docker</li>
          </ul>
        </div>
        <small>IBM HR Analytics dataset · research prototype for HR decision support</small>
      </section>

      <section class="auth-form">
        <div class="auth-card">
          <h1>{{ mode() === 'login' ? 'Welcome back' : 'Create your HR account' }}</h1>
          <p class="hint">{{ mode() === 'login' ? 'Sign in to open the CertiHR workspace.' : 'Use at least 8 characters for your password.' }}</p>
          <div class="tabs">
            <button type="button" [class.on]="mode() === 'login'" (click)="switch('login')">Sign in</button>
            <button type="button" [class.on]="mode() === 'register'" (click)="switch('register')">Create account</button>
          </div>
          @if (expired) { <div class="notice">Your session ended. Please sign in again.</div> }
          @if (errors().length) { <div class="alert">@for (e of errors(); track e) { <div>{{ e }}</div> }</div> }
          <form (ngSubmit)="submit()">
            @if (mode() === 'register') {
              <label class="field">Full name<input name="name" [(ngModel)]="name" autocomplete="name" required /></label>
            }
            <label class="field">Work email<input name="email" type="email" [(ngModel)]="email" autocomplete="email" required /></label>
            <label class="field">Password<input name="password" type="password" [(ngModel)]="password" [autocomplete]="mode() === 'login' ? 'current-password' : 'new-password'" required /></label>
            <button class="primary" type="submit" [disabled]="busy()">{{ busy() ? 'Please wait…' : mode() === 'login' ? 'Sign in' : 'Create account' }}</button>
          </form>
        </div>
      </section>
    </div>
  `,
})
export class Login {
  private auth = inject(AuthService);
  private router = inject(Router);
  mode = signal<'login' | 'register'>('login');
  busy = signal(false);
  errors = signal<string[]>([]);
  expired = !!inject(ActivatedRoute).snapshot.queryParamMap.get('expired');
  name = '';
  email = '';
  password = '';

  constructor() { if (this.auth.loggedIn()) this.router.navigate(['/']); }

  switch(m: 'login' | 'register') { this.mode.set(m); this.errors.set([]); }

  submit() {
    this.busy.set(true);
    this.errors.set([]);
    const call = this.mode() === 'login'
      ? this.auth.login(this.email, this.password)
      : this.auth.register(this.name, this.email, this.password);
    call.subscribe({
      next: () => this.router.navigate(['/']),
      error: (e: HttpErrorResponse) => { this.errors.set(errorText(e)); this.busy.set(false); },
    });
  }
}
