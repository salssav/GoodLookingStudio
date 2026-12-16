/**
 * <mobile-menu>: small upgrades for the phone menu in sections/studio-header.liquid.
 *
 * The menu itself is a native <details>/<summary>, so it opens and closes
 * without JavaScript and announces its expanded state to screen readers.
 * This element only adds what <details> can't do on its own:
 *
 * - Moves itself to the end of <body> (Dec 16, 2026, garment-tag menu): the header
 *   blends with the page (mix-blend-mode), and everything inside it would blend too, so
 *   the paper tag and sheet would come out inverted. Copies left behind by the theme
 *   editor re-rendering the header are removed.
 * - Escape closes it and returns focus to the menu button.
 * - The page behind can't scroll while it's open.
 * - It closes when a link inside is used (same-page anchors included), on a tap
 *   on the veil behind the sheet, and when the window grows to the desktop layout.
 */

const desktop = matchMedia('(min-width: 750px)');

class MobileMenu extends HTMLElement {
  /** @type {AbortController | null} */
  #listeners = null;

  connectedCallback() {
    // Out of the blending header first; this callback runs again once it's in <body>.
    if (this.parentElement !== document.body) {
      document.querySelectorAll('body > mobile-menu').forEach((old) => old !== this && old.remove());
      document.body.append(this);
      return;
    }

    const details = this.#details;
    if (!details) return;

    this.#listeners = new AbortController();
    const { signal } = this.#listeners;

    details.addEventListener('toggle', this.#onToggle, { signal });
    this.addEventListener('keydown', this.#onKeydown, { signal });
    this.addEventListener('click', this.#onClick, { signal });
    desktop.addEventListener('change', this.#onBreakpoint, { signal });
  }

  disconnectedCallback() {
    this.#listeners?.abort();
    this.#listeners = null;
    this.#lockScroll(false);
  }

  get #details() {
    return this.querySelector('details');
  }

  /** Closes the menu; optionally sends focus back to the menu button. */
  close(returnFocus = false) {
    const details = this.#details;
    if (!details?.open) return;
    details.open = false;
    if (returnFocus) details.querySelector('summary')?.focus();
  }

  #onToggle = () => {
    this.#lockScroll(Boolean(this.#details?.open));
  };

  /** @param {KeyboardEvent} event */
  #onKeydown = (event) => {
    if (event.key !== 'Escape' || !this.#details?.open) return;
    event.preventDefault();
    this.close(true);
  };

  /** @param {MouseEvent} event */
  #onClick = (event) => {
    if (event.target instanceof Element && event.target.closest('a, [data-menu-veil]')) this.close();
  };

  #onBreakpoint = () => {
    if (desktop.matches) this.close();
  };

  /** @param {boolean} locked */
  #lockScroll(locked) {
    document.documentElement.classList.toggle('mobile-menu-open', locked);
  }
}

if (!customElements.get('mobile-menu')) {
  customElements.define('mobile-menu', MobileMenu);
}
