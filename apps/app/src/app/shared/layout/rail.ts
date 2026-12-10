// Rail — Epic 13
// Spec: PRD-UI-SHELL.md §4 (desktop)

import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
} from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { DialogStack, Icon, Tooltip } from '../../primitives';
import { KeyboardLayout, ariaKeyShortcuts, withKeyHint } from '../keyboard';
import { NAV_ITEMS, NAV_SETTINGS, type NavItem } from './nav-items';
import { ListSortMemory } from './list-sort-memory';

/**
 * The full-height icon rail: the four nav modules, with Settings pinned to the
 * bottom in its own group.
 *
 * A `<nav>` of `<a routerLink>`, **not** an Aria toolbar. Two reasons: the
 * router is already the source of truth for "which module", so a toolbar's own
 * selection model would fight it; and the WAI-ARIA APG is explicit that
 * `role="menu"`/toolbar semantics are for application commands, not site
 * navigation. Links in a nav landmark are what a screen reader wants here.
 *
 * This is **not** the VSCode side bar — there is no collapsible explorer panel.
 * The explorer content *is* pane A in the modules that need it (§4).
 */
@Component({
  selector: 'app-rail',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, RouterLinkActive, Icon, Tooltip],
  template: `
    <!-- Following a rail link closes whatever is open (DialogStack.dismissAll).
         A modeless dialog dismisses itself when its own pane is clicked, but the
         rail is outside every pane and cannot be seen from in there — and going
         to another module with a settings panel still hanging over the screen
         you are leaving is the one outcome to avoid. On each link rather than on
         the nav, because the nav is not focusable: a handler there would be a
         mouse-only rule, where a link is activated by Enter and dispatches this
         same click. -->
    <nav
      class="rail"
      data-testid="rail"
      [attr.aria-label]="navLabel"
      i18n-aria-label="@@rail.label"
    >
      <ul class="group">
        @for (item of items(); track item.id) {
          <li>
            <a
              class="item"
              [routerLink]="item.route"
              [queryParams]="item.queryParams"
              routerLinkActive="is-active"
              [attr.data-testid]="'rail-' + item.id"
              [attr.aria-label]="item.label"
              [appTooltip]="item.tooltip"
              [attr.aria-keyshortcuts]="item.keyHint"
              (click)="dialogs.dismissAll()"
            >
              <app-icon [name]="item.icon" />
            </a>
          </li>
        }
      </ul>

      <ul class="group group-end">
        @let end = settings();
        <li>
          <a
            class="item"
            [routerLink]="end.route"
            routerLinkActive="is-active"
            [attr.data-testid]="'rail-' + end.id"
            [attr.aria-label]="end.label"
            [appTooltip]="end.tooltip"
            [attr.aria-keyshortcuts]="end.keyHint"
            (click)="dialogs.dismissAll()"
          >
            <app-icon [name]="end.icon" />
          </a>
        </li>
      </ul>
    </nav>
  `,
  styles: `
    :host {
      display: block;
      block-size: 100%;
    }

    .rail {
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      inline-size: var(--rail-width);
      block-size: 100%;
      background: var(--surface-raised);
      border-inline-end: 1px solid var(--border);
    }

    .group {
      list-style: none;
      margin: 0;
      padding: var(--space-1) 0;
      display: flex;
      flex-direction: column;
      gap: var(--space-1);
    }

    .group-end {
      border-block-start: 1px solid var(--border);
    }

    .item {
      position: relative;
      display: flex;
      align-items: center;
      justify-content: center;
      block-size: var(--rail-width);
      color: var(--text-muted);
      text-decoration: none;
      transition: color var(--duration-fast) var(--ease);
    }

    .item:hover {
      color: var(--text);
    }

    /* The active marker. On mobile this job falls to the module switcher's
       composite glyph, which is why that glyph wears the module icon (§4). */
    .item.is-active {
      color: var(--brand);
    }

    .item.is-active::before {
      content: '';
      position: absolute;
      inset-block: 6px;
      inset-inline-start: 0;
      inline-size: 2px;
      background: var(--brand);
      border-start-end-radius: var(--radius-sm);
      border-end-end-radius: var(--radius-sm);
    }
  `,
})
export class Rail {
  private readonly layout = inject(KeyboardLayout);

  /** Protected, not private: the template calls it — see the nav's comment. */
  protected readonly dialogs = inject(DialogStack);
  private readonly sortMemory = inject(ListSortMemory);

  /**
   * The nav items, each carrying the chord that reaches it — `g` then the
   * letter (ADR-0015). The rail is where somebody is already pointing when they
   * wonder whether there is a faster way, so it is where the chord should be
   * legible; the shortcuts dialog lists them all, but only for a user who
   * already knows to press `?`.
   */
  protected readonly items = computed(() => NAV_ITEMS.map(this.described));
  protected readonly settings = computed(() => this.described(NAV_SETTINGS));

  private readonly described = (item: NavItem) => {
    const key = `KeyG ${item.key}`;
    const labels = this.layout.labels();
    return {
      ...item,
      tooltip: withKeyHint(item.label, key, labels),
      keyHint: ariaKeyShortcuts(key, labels),
      // The sort of the list it opens (`ListSortMemory.navParams`).
      queryParams: this.sortMemory.navParams(item.route),
    };
  };

  protected readonly navLabel = $localize`:@@rail.label:Main`;
}
