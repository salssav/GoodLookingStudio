/**
 * <mobile-menu>: small upgrades for the phone menu in sections/studio-header.liquid
 * (Dec 16, 2026: "inline words", the links unfold under the name; no overlay).
 *
 * The menu itself is a native <details>/<summary>, so it opens and closes
 * without JavaScript and announces its expanded state to screen readers.
 * This element only adds what <details> can't do on its own:
 *
 * - Escape closes it and returns focus to the menu button.
 * - It closes when a link inside is used (same-page anchors included), on a tap
 *   anywhere outside it, and when the window grows to the desktop layout.
 * The page keeps scrolling while it's open: nothing covers it.
 */

const desktop = matchMedia('(min-width: 750px)');

class MobileMenu extends HTMLElement {
  /** @type {AbortController | null} */
  #listeners = null;

  connectedCallback() {
    const details = this.#details;
    if (!details) return;

    this.#listeners = new AbortController();
    const { signal } = this.#listeners;

    this.addEventListener('keydown', this.#onKeydown, { signal });
    this.addEventListener('click', this.#onClick, { signal });
    document.addEventListener('pointerdown', this.#onOutside, { signal });
    desktop.addEventListener('change', this.#onBreakpoint, { signal });
  }

  disconnectedCallback() {
    this.#listeners?.abort();
    this.#listeners = null;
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

  /** @param {KeyboardEvent} event */
  #onKeydown = (event) => {
    if (event.key !== 'Escape' || !this.#details?.open) return;
    event.preventDefault();
    this.close(true);
  };

  /** @param {MouseEvent} event */
  #onClick = (event) => {
    if (event.target instanceof Element && event.target.closest('a')) this.close();
  };

  /** A tap or click anywhere outside the menu (and its button) closes it. @param {PointerEvent} event */
  #onOutside = (event) => {
    if (!this.#details?.open) return;
    if (event.target instanceof Node && this.contains(event.target)) return;
    this.close();
  };

  #onBreakpoint = () => {
    if (desktop.matches) this.close();
  };
}

if (!customElements.get('mobile-menu')) {
  customElements.define('mobile-menu', MobileMenu);
}
