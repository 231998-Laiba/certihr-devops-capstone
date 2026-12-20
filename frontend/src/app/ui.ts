import { Component, computed, input } from '@angular/core';

/** Line icons (24x24, stroke). Each entry is the SVG path data of one icon. */
const ICONS: Record<string, string> = {
  dashboard: 'M3 3h7v9H3zM14 3h7v5h-7zM14 12h7v9h-7zM3 16h7v5H3z',
  users: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75',
  activity: 'M22 12h-4l-3 9L9 3l-3 9H2',
  wallet: 'M20 7H5a2 2 0 0 1 0-4h13v4M3 5v14a2 2 0 0 0 2 2h15V7M16 14h.01',
  chart: 'M3 3v18h18M7 15l4-4 3 3 5-6',
  target: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 18a6 6 0 1 0 0-12 6 6 0 0 0 0 12zM12 14a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
  server: 'M2 3h20v8H2zM2 13h20v8H2zM6 7h.01M6 17h.01',
  logout: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9',
  search: 'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.35-4.35',
  plus: 'M12 5v14M5 12h14',
  menu: 'M3 6h18M3 12h18M3 18h18',
  check: 'M20 6 9 17l-5-5',
  alert: 'M12 9v4M12 17h.01M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z',
  trash: 'M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6',
  download: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3',
  upload: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12',
  shield: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z',
  layers: 'M12 2 2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5',
  git: 'M6 3v12M18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM18 9a9 9 0 0 1-9 9',
  box: 'M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16zM3.3 7 12 12l8.7-5M12 22V12',
  cloud: 'M18 10h-1.26A8 8 0 1 0 9 20h9a5 5 0 0 0 0-10z',
  cpu: 'M4 4h16v16H4zM9 9h6v6H9zM9 1v3M15 1v3M9 20v3M15 20v3M20 9h3M20 14h3M1 9h3M1 14h3',
  arrow: 'M5 12h14M12 5l7 7-7 7',
  back: 'M19 12H5M12 19l-7-7 7-7',
};

/** <app-icon name="users" />: a small line icon. */
@Component({
  selector: 'app-icon',
  host: { class: 'ico' },
  template: `<svg [attr.width]="size()" [attr.height]="size()" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path [attr.d]="path()" /></svg>`,
  styles: [':host { display: inline-flex; flex: none; }'],
})
export class Icon {
  name = input.required<string>();
  size = input(18);
  path = computed(() => ICONS[this.name()] ?? ICONS['alert']);
}

/** Coloured risk pill: High / Medium / Low. */
@Component({
  selector: 'risk-pill',
  template: `<span [class]="'pill ' + level().toLowerCase()">{{ level() }}</span>`,
})
export class RiskPill {
  level = input.required<string>();
}

/** Horizontal bar list (simple bar chart). */
@Component({
  selector: 'bar-list',
  template: `
    @for (r of rows(); track r.label) {
      <div class="bar-row">
        <span class="bar-label" [title]="r.label">{{ r.label }}</span>
        <span class="bar-track"><span class="bar-fill" [style.width.%]="(r.value / max()) * 100" [style.background]="r.color ?? 'var(--accent)'"></span></span>
        <span class="bar-value">{{ r.text ?? r.value }}</span>
      </div>
    } @empty { <p class="hint">No data yet.</p> }
  `,
})
export class BarList {
  rows = input.required<{ label: string; value: number; text?: string; color?: string }[]>();
  max = computed(() => Math.max(1e-9, ...this.rows().map((r) => r.value)));
}

/** Donut chart drawn with SVG circles; each part is a share of the total. */
@Component({
  selector: 'donut-chart',
  template: `
    <div class="donut-wrap">
      <svg [attr.width]="size()" [attr.height]="size()" viewBox="0 0 42 42" role="img" [attr.aria-label]="title()">
        <circle cx="21" cy="21" r="15.9" fill="none" stroke="#eef2f7" stroke-width="5.5" />
        @for (s of slices(); track s.label) {
          <circle cx="21" cy="21" r="15.9" fill="none" [attr.stroke]="s.color" stroke-width="5.5"
            [attr.stroke-dasharray]="s.dash" [attr.stroke-dashoffset]="s.offset" transform="rotate(-90 21 21)" />
        }
        <text x="21" y="21" text-anchor="middle" font-size="7" font-weight="700" fill="#0f172a">{{ total() }}</text>
        <text x="21" y="27" text-anchor="middle" font-size="3.2" fill="#64748b">{{ caption() }}</text>
      </svg>
      <div class="legend">
        @for (s of slices(); track s.label) {
          <span><i [style.background]="s.color"></i>{{ s.label }} · <b>{{ s.value }}</b> ({{ s.share }}%)</span>
        }
      </div>
    </div>
  `,
})
export class DonutChart {
  parts = input.required<{ label: string; value: number; color: string }[]>();
  size = input(150);
  caption = input('employees');
  title = input('Distribution');
  total = computed(() => this.parts().reduce((a, p) => a + p.value, 0));
  slices = computed(() => {
    const total = Math.max(1, this.total());
    let used = 0;
    return this.parts().map((p) => {
      const share = (p.value / total) * 100;              // the circle's circumference is ~100 units
      const slice = { ...p, share: share.toFixed(0), dash: `${share} ${100 - share}`, offset: `${-used}` };
      used += share;
      return slice;
    });
  });
}

/** Friendly empty state with an icon. */
@Component({
  selector: 'empty-state',
  imports: [Icon],
  template: `<div class="empty"><div class="ico-box"><app-icon [name]="icon()" [size]="22" /></div><b>{{ title() }}</b><p class="hint">{{ text() }}</p><ng-content /></div>`,
})
export class EmptyState {
  icon = input('layers');
  title = input.required<string>();
  text = input('');
}
