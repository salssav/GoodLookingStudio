/**
 * <mobile-menu>: small upgrades for the phone menu in sections/studio-header.liquid
 * (Dec 16, 2026: concept E "big type", a white full screen of huge bold words).
 *
 * The menu itself is a native <details>/<summary>, so it opens and closes
 * without JavaScript and announces its expanded state to screen readers.
 * This element only adds what <details> can't do on its own:
 *
 * - Each word is sized to fill the screen width (like a poster): short words come
 *   out bigger than long ones, capped so a short word doesn't get absurdly tall.
 *   Without JS every word gets the same size from the CSS.
 * - The page behind doesn't scroll while it's open (html.mobile-menu-open).
 * - Escape closes it and returns focus to the menu button.
 * - It closes when a link inside is used (same-page anchors included) and when
 *   the window grows to the desktop layout.
 */

const desktop = matchMedia('(min-width: 750px)');

/** How much of the width the longest words fill (Dec 16: 1 = edge to edge was "a bit too huge"). */
const FIT_SHARE = 0.78;

/** Biggest a word may get, as a share of the screen width (short words like "Shop"). */
const FIT_MAX_VW = 0.22;

/** Font size used to measure a word before scaling it, in px. */
const MEASURE_SIZE = 100;

class MobileMenu extends HTMLElement {
  /** @type {AbortController | null} */
  #listeners = null;

  connectedCallback() {
    const details = this.#details;
    if (!details) return;

    this.#listeners = new AbortController();
    const { signal } = this.#listeners;

    details.addEventListener('toggle', this.#onToggle, { signal });
    this.addEventListener('keydown', this.#onKeydown, { signal });
    this.addEventListener('click', this.#onClick, { signal });
    desktop.addEventListener('change', this.#onBreakpoint, { signal });
    window.addEventListener('resize', this.#onResize, { signal });

    if (details.open) this.#onToggle();
  }

  disconnectedCallback() {
    this.#listeners?.abort();
    this.#listeners = null;
    document.documentElement.classList.remove('mobile-menu-open');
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

  /** Locks the page scroll and sizes the words while the menu is open. */
  #onToggle = () => {
    const open = Boolean(this.#details?.open);
    document.documentElement.classList.toggle('mobile-menu-open', open);
    if (open) this.#fitWords();
  };

  #onResize = () => {
    if (this.#details?.open) this.#fitWords();
  };

  /**
   * Gives every link its own font size (--fit-size) so its word fills FIT_SHARE of the width.
   * Measures each word at MEASURE_SIZE px, then scales: size = 100 * room / width.
   */
  #fitWords() {
    const panel = this.querySelector('.studio-nav__panel');
    if (!(panel instanceof HTMLElement)) return;

    const style = getComputedStyle(panel);
    const room = FIT_SHARE * (panel.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight));
    if (room <= 0) return;
    const maxSize = window.innerWidth * FIT_MAX_VW;

    const links = /** @type {NodeListOf<HTMLElement>} */ (panel.querySelectorAll('.studio-nav__link'));
    for (const link of links) link.style.setProperty('--fit-size', `${MEASURE_SIZE}px`);
    // Read all widths in one go (one layout), then write all sizes.
    const widths = Array.from(links, (link) => link.getBoundingClientRect().width);
    links.forEach((link, index) => {
      const width = widths[index];
      if (!width) return link.style.removeProperty('--fit-size');
      const size = Math.min((MEASURE_SIZE * room) / width, maxSize);
      link.style.setProperty('--fit-size', `${Math.floor(size * 100) / 100}px`);
    });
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

  #onBreakpoint = () => {
    if (desktop.matches) this.close();
  };
}

if (!customElements.get('mobile-menu')) {
  customElements.define('mobile-menu', MobileMenu);
}
