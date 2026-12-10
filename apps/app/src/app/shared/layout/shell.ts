// App shell — Epic 13
// Spec: PRD-UI-SHELL.md §4

import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  signal,
} from '@angular/core';
import { ActivatedRoute, Router, RouterOutlet } from '@angular/router';
import { Button } from '../../primitives';
import { LeaderHint, ShortcutsDialog, registerShortcuts } from '../keyboard';
import { ALL_NAV_ITEMS } from './nav-items';
import { ListSortMemory } from './list-sort-memory';
import { Fullscreen } from './fullscreen';
import { BackNavigation } from './back-navigation';
import { DocumentTitle } from './document-title';
import { ModuleSwitcher } from './module-switcher';
import { Panes } from './panes';
import { Rail } from './rail';
import { StageBar } from './stage-bar';
import { StageSession } from './stage-session';
import { AudienceBar } from './audience-bar';
import { AudienceSession } from './audience-session';
import { Viewport } from './viewport';

/**
 * The application frame: rail on the left above the breakpoint, a bottom bar
 * below it, and the module in between.
 *
 * The bottom bar is the **shell's** (nav + pane switching); the action bar above
 * pane A is the **feature's**. That split is why the shell never enumerates a
 * module's actions.
 *
 * **Every route gets the frame.** Performing without chrome is a *mode*
 * (`Fullscreen`), not a property of a route — the frame comes back the moment you
 * move the pointer, wherever you are. An earlier draft made it a route flag; that
 * could not express "hidden right now, back on the next tap".
 */
@Component({
  selector: 'app-shell',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterOutlet,
    Rail,
    ModuleSwitcher,
    StageBar,
    AudienceBar,
    Button,
    LeaderHint,
    ShortcutsDialog,
  ],
  // While performing, mouse movement or a key brings the bars back. Touch is
  // deliberately excluded here: a swipe to change song must NOT reveal the
  // chrome — the perform view itself reveals on a genuine tap (a pointerup that
  // did not travel far enough to be a swipe).
  host: {
    '(document:pointermove)': 'onPointerActivity($event)',
    '(document:pointerdown)': 'onPointerActivity($event)',
    '(document:keydown)': 'onActivity()',
  },
  template: `
    <div class="shell" data-testid="shell">
      @if (isChrome() && !viewport.isCompact()) {
        <app-rail class="rail-slot" />
      }

      <main class="module" data-testid="module-outlet">
        <router-outlet />
      </main>

      @if (isChrome() && viewport.isCompact()) {
        <div class="bottom-bar" data-testid="bottom-bar">
          <app-module-switcher />
          <div class="bar-slot">
            <!-- Performing takes the slot: the stage controls live in the
                 shell's one bar so a phone never shows a second bar of the
                 feature's (spec). Reached through StageSession, the same way the
                 pane switcher is reached through Panes. -->
            @if (session.isMounted()) {
              <app-stage-bar />
            }
            <!-- The audience viewer's controls take the slot the same way, so a
                 phone shows one bar, not the feature's stacked on the shell's. -->
            @else if (audienceSession.isMounted()) {
              <app-audience-bar />
            }
            <!-- The pane switcher: segmented, and only in split modules (§4).
                 It is the shell's, because the bar is; which panes exist is the
                 feature's, and reaches us through the Panes service. -->
            @else if (panes.isSplit()) {
              <div
                class="switcher"
                role="group"
                [attr.aria-label]="paneGroupLabel"
                data-testid="pane-switcher"
              >
                @for (option of paneOptions; track option.pane) {
                  <button
                    appButton
                    type="button"
                    variant="ghost"
                    [class.is-active]="panes.active() === option.pane"
                    [attr.aria-pressed]="panes.active() === option.pane"
                    [attr.data-testid]="'pane-' + option.value"
                    (pointerdown)="keepFocus($event)"
                    (click)="showPane(option.value)"
                  >
                    {{ option.label }}
                  </button>
                }
              </div>
            }
          </div>
        </div>
      }

      <!-- The two things the shortcuts need drawn, and the shell is the one
           component that is always mounted: what an armed leader is waiting
           for, and the list of everything (ADR-0015). -->
      <app-leader-hint />
      @if (isHelpOpen()) {
        <app-shortcuts-dialog (closed)="isHelpOpen.set(false)" />
      }
    </div>
  `,
  styles: `
    :host {
      display: block;
      block-size: 100%;
    }

    .shell {
      display: grid;
      block-size: 100%;
      grid-template-columns: auto 1fr;
      grid-template-rows: 1fr;
    }

    /* Compact: no rail column, and a bar row underneath. */
    .shell:has(.bottom-bar) {
      grid-template-columns: 1fr;
      grid-template-rows: 1fr auto;
    }

    /* Fullscreen with the chrome hidden: the module is the whole window. */
    .shell:not(:has(.rail-slot)):not(:has(.bottom-bar)) {
      grid-template-columns: 1fr;
    }

    .rail-slot {
      grid-row: 1;
    }

    .module {
      min-inline-size: 0;
      min-block-size: 0;
      overflow: hidden;
    }

    .bottom-bar {
      display: flex;
      align-items: center;
      gap: var(--space-2);
      padding-inline: var(--space-1);
      min-block-size: var(--bar-height);
      background: var(--surface-raised);
      border-block-start: 1px solid var(--border);
      /* Home-indicator / gesture bar on iOS. */
      padding-block-end: env(safe-area-inset-bottom, 0);
    }

    /* Takes the bar's leftover width rather than hugging its own content. The
       module switcher keeps its natural size on the left; everything after it is
       the pane switcher's. */
    .bar-slot {
      flex: 1;
      min-inline-size: 0;
      display: flex;
      align-items: center;
      gap: var(--space-1);
    }

    .switcher {
      flex: 1;
      display: flex;
      gap: 2px;
      padding: 2px;
      border: 1px solid var(--border);
      border-radius: var(--radius-md);
      background: var(--surface);
    }

    /* Source and Render are the primary act on a small screen — this bar is how
       you get between writing the song and looking at it, and there is nothing
       else competing for the space. Two shrink-to-fit labels made a pair of
       ~60px targets floating at one end of an otherwise empty bar; an even split
       of the full width is both easier to hit and easier to read as a toggle. */
    .switcher > button {
      flex: 1;
      min-inline-size: 0;
      block-size: 36px;
    }
  `,
})
export class Shell {
  protected readonly viewport = inject(Viewport);
  protected readonly panes = inject(Panes);
  protected readonly session = inject(StageSession);
  protected readonly audienceSession = inject(AudienceSession);
  private readonly fullscreen = inject(Fullscreen);
  /**
   * Injected for its side effect, not for anything the shell draws: it counts
   * navigations, so it has to be alive from boot, and the shell is the one thing
   * that always is. See `BackNavigation`.
   */
  private readonly backNavigation = inject(BackNavigation);
  /**
   * Injected for its side effect too: it writes `document.title` from an effect,
   * so it has to be alive from boot. Same reasoning as `BackNavigation` — a
   * root-scoped service nobody injects is a service that never runs.
   */
  private readonly documentTitle = inject(DocumentTitle);
  private readonly router = inject(Router);
  private readonly sortMemory = inject(ListSortMemory);
  private readonly route = inject(ActivatedRoute);

  protected readonly isChrome = this.fullscreen.isChromeVisible;

  protected readonly paneGroupLabel = $localize`:@@shell.panes:Show`;

  /** `?pane=source|render` (§7). The URL's words are the user's words; `a`/`b`
   * is the split's internal vocabulary and stays out of the address bar. */
  protected readonly paneOptions = [
    {
      pane: 'a' as const,
      value: 'source',
      label: $localize`:@@shell.paneSource:Source`,
    },
    {
      pane: 'b' as const,
      value: 'render',
      label: $localize`:@@shell.paneRender:Render`,
    },
  ];

  /** Into the URL, so it survives a reload and a rotation, and so a link can
   * land straight on the render (§7). */
  protected showPane(value: string): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { pane: value },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  protected readonly isHelpOpen = signal(false);

  protected readonly anywhereLabel = $localize`:@@shell.shortcutsGroup:Anywhere`;
  protected readonly helpLabel = $localize`:@@shell.shortcutsHelp:Keyboard shortcuts`;

  constructor() {
    // The bottom of the stack: every screen's own layer goes on top of this
    // one, so a module can shadow a key it needs and everything it does not
    // touch still works from anywhere.
    //
    // Navigation is a leader chord — `g`, released, then the letter naming the
    // destination — because the browser owns every modifier map that would be
    // more obvious (ADR-0015). The letters come from the nav items themselves,
    // so a new module cannot arrive without one.
    registerShortcuts({
      name: this.anywhereLabel,
      actions: computed(() => [
        ...ALL_NAV_ITEMS.map((item) => ({
          id: `nav.${item.id}`,
          label: item.label,
          keys: [`KeyG ${item.key}`],
          // With the sort of the list it opens, as the rail's links carry it.
          run: () =>
            void this.router.navigate([item.route], {
              queryParams: this.sortMemory.navParams(item.route),
            }),
        })),
        {
          id: 'shell.shortcuts',
          label: this.helpLabel,
          // **Three keys, because this is the one action that has to be
          // findable.** Every other shortcut can afford to be learned from this
          // dialog; this dialog cannot.
          //
          // - `?` is the convention, and it is a *character*, so it is whatever
          //   key produces one. On a US layout that is Shift+/; on a Czech one it
          //   is Shift+comma, which nobody guesses.
          // - `g` then `h` is the one that always works: both halves are physical
          //   positions, so they sit under the same fingers on every layout — and
          //   an armed `g` puts this in the leader hint, which is the only place
          //   in the app where a shortcut advertises itself unprompted.
          // - `alt + h` for the same reason, while you are typing, where the bare
          //   tier is dead.
          //
          // The previous `Alt+/` was a bug of exactly the kind ADR-0015 warns
          // about: `Slash` is a *position*, and on a Czech keyboard that position
          // is the dash.
          keys: ['?', 'KeyG KeyH', 'Alt+KeyH'],
          run: () => this.isHelpOpen.set(true),
        },
      ]),
    });
  }

  protected onActivity(): void {
    if (this.fullscreen.isActive()) {
      this.fullscreen.reveal();
    }
  }

  /** Mouse and pen reveal; touch does not (a swipe would otherwise reveal). */
  protected onPointerActivity(event: PointerEvent): void {
    if (event.pointerType === 'touch') return;
    this.onActivity();
  }

  /**
   * Switch tab without stealing focus.
   *
   * A button takes focus on press, which blurs the editor's textarea and drops
   * the on-screen keyboard. Preventing the pointerdown default keeps focus where
   * it is — combined with the covered (not removed) inactive pane, the keyboard
   * survives the flip to the render and back. The `click` still fires, so the
   * switch itself is unaffected.
   */
  protected keepFocus(event: Event): void {
    event.preventDefault();
  }
}
