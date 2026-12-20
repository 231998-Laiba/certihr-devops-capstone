import { HttpClient, HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { Observable, catchError, tap, throwError } from 'rxjs';

export interface User { id: number; name: string; email: string; }
interface Session { token: string; user: User; }

const KEY = 'certihr.session';   // where the login is kept in the browser (localStorage)

/** Login state for the whole app. The PHP API issues the token; we only store it. */
@Injectable({ providedIn: 'root' })
export class AuthService {
  private http = inject(HttpClient);
  private router = inject(Router);
  private session = signal<Session | null>(this.restore());
  readonly user = computed(() => this.session()?.user ?? null);
  readonly token = computed(() => this.session()?.token ?? null);
  readonly loggedIn = computed(() => this.session() !== null);

  /** Reads a saved login from the browser (if the page was reloaded). */
  private restore(): Session | null {
    try { return JSON.parse(localStorage.getItem(KEY) ?? 'null'); } catch { return null; }
  }
  private save(s: Session | null) {
    this.session.set(s);
    if (s) localStorage.setItem(KEY, JSON.stringify(s)); else localStorage.removeItem(KEY);
  }

  login(email: string, password: string): Observable<Session> {
    return this.http.post<Session>('/api/auth/login', { email, password }).pipe(tap((s) => this.save(s)));
  }
  register(name: string, email: string, password: string): Observable<Session> {
    return this.http.post<Session>('/api/auth/register', { name, email, password }).pipe(tap((s) => this.save(s)));
  }
  logout() {
    if (this.token()) this.http.post('/api/auth/logout', {}).subscribe({ error: () => undefined });  // best effort
    this.save(null);
    this.router.navigate(['/login']);
  }
  /** Called when the API says the token is no longer valid. */
  expired() { this.save(null); this.router.navigate(['/login'], { queryParams: { expired: 1 } }); }
}

/** Adds "Authorization: Bearer <token>" to every API call; logs out if the API answers 401. */
export const authInterceptor: HttpInterceptorFn = (req, next) => {
  const auth = inject(AuthService);
  const token = auth.token();
  const isAuthCall = req.url.includes('/api/auth/login') || req.url.includes('/api/auth/register');
  const request = token && !isAuthCall ? req.clone({ setHeaders: { Authorization: `Bearer ${token}` } }) : req;
  return next(request).pipe(catchError((e: HttpErrorResponse) => {
    if (e.status === 401 && !isAuthCall && token) auth.expired();
    return throwError(() => e);
  }));
};

/** Pages behind this guard need a login. */
export const authGuard: CanActivateFn = () => {
  const auth = inject(AuthService);
  return auth.loggedIn() ? true : inject(Router).createUrlTree(['/login']);
};
