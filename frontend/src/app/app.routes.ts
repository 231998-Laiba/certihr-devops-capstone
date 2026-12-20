import { Routes } from '@angular/router';
import { authGuard } from './auth';

/** The 7 CertiHR sections (all need a login) plus the login page. Pages load only when opened (lazy). */
export const routes: Routes = [
  { path: 'login', title: 'Sign in · CertiHR', loadComponent: () => import('./pages/login').then((m) => m.Login) },
  {
    path: '',
    canActivate: [authGuard],
    children: [
      { path: '', title: 'Executive dashboard · CertiHR', data: { section: 'Executive Dashboard' }, loadComponent: () => import('./pages/dashboard').then((m) => m.Dashboard) },
      { path: 'employees', title: 'Employee intelligence · CertiHR', data: { section: 'Employee Intelligence' }, loadComponent: () => import('./pages/employees').then((m) => m.Employees) },
      { path: 'employees/:id', title: 'Employee profile · CertiHR', data: { section: 'Employee Intelligence' }, loadComponent: () => import('./pages/employee').then((m) => m.EmployeeProfile) },
      { path: 'risk', title: 'Attrition risk analysis · CertiHR', data: { section: 'Attrition Risk Analysis' }, loadComponent: () => import('./pages/risk').then((m) => m.RiskAnalysis) },
      { path: 'planner', title: 'Retention budget planner · CertiHR', data: { section: 'Retention Budget Planner' }, loadComponent: () => import('./pages/planner').then((m) => m.Planner) },
      { path: 'analytics', title: 'Team analytics · CertiHR', data: { section: 'Team Analytics' }, loadComponent: () => import('./pages/analytics').then((m) => m.TeamAnalytics) },
      { path: 'models', title: 'Model performance · CertiHR', data: { section: 'Model Performance' }, loadComponent: () => import('./pages/models').then((m) => m.Models) },
      { path: 'system', title: 'DevOps & system health · CertiHR', data: { section: 'DevOps & System Health' }, loadComponent: () => import('./pages/system').then((m) => m.SystemHealth) },
    ],
  },
  { path: '**', redirectTo: '' },
];
