/**
 * <mobile-menu>: small upgrades for the phone menu in sections/studio-header.liquid
 * (Dec 16, 2026: concept E "big type", a white full screen of huge bold words).
 *
 * The menu itself is a native <details>/<summary>, so it opens and closes
 * without JavaScript and announces its expanded state to screen readers.
 * This element only adds what <details> can't do on its own:
 *
 * - The words get MIXED sizes, like a poster (Dec 16, 2026; before, every word filled
 *   the width, so the sizes just went from small to big): each position in the menu
 *   has its own size from SIZE_PATTERN, short words (Shop, About) are scaled down a
 *   bit so they never tower over long ones, and no word gets wider than the screen.
 *   Without JS every word gets the same size from the CSS.
 * - The page behind doesn't scroll while it's open (html.mobile-menu-open).
 * - Escape closes it and returns focus to the menu button.
 * - It closes when a link inside is used (same-page anchors included) and when
 *   the window grows to the desktop layout.
 */

const desktop = matchMedia('(min-width: 750px)');

/** Size of the biggest word, as a share of the screen width (0.2 = 78px on a 390px phone). */
const BASE_VW = 0.2;

/** Size of each word by its position in the menu (1st, 2nd...), x BASE_VW; repeats if the menu is longer. */
const SIZE_PATTERN = [0.85, 1, 1.3, 0.65, 0.95, 0.7];

/**
 * The Shop link (its address goes to a collection, or its text is "Shop") is sized on its
 * own: this much of the AVERAGE size of the other words, whatever its place in the menu
 * (Dec 16, 2026: 0.65 still looked too small; now 1 = "the same size as the rest").
 */
const SHOP_SHARE = 1;

/** Words shorter than this many letters are scaled down (letters / SHORT_WORD), but never below SHORT_MIN. */
const SHORT_WORD = 8;
const SHORT_MIN = 0.7;

/** No word gets wider than this share of the space between the page margins. */
const FIT_SHARE = 0.95;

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
   * Gives every link its own font size (--fit-size): BASE_VW x its SIZE_PATTERN step x the
   * short-word factor (Shop: SHOP_SHARE of the others' average), but never wider than
   * FIT_SHARE of the room (measured at MEASURE_SIZE px).
   */
  #fitWords() {
    const panel = this.querySelector('.studio-nav__panel');
    if (!(panel instanceof HTMLElement)) return;

    const style = getComputedStyle(panel);
    const room = FIT_SHARE * (panel.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight));
    if (room <= 0) return;
    const base = window.innerWidth * BASE_VW;

    const links = /** @type {NodeListOf<HTMLElement>} */ (panel.querySelectorAll('.studio-nav__link'));
    for (const link of links) link.style.setProperty('--fit-size', `${MEASURE_SIZE}px`);
    // Read all widths in one go (one layout), then write all sizes.
    const widths = Array.from(links, (link) => link.getBoundingClientRect().width);
    const fits = widths.map((width) => (width ? (MEASURE_SIZE * room) / width : 0));
    const isShop = Array.from(links, (link) => {
      const href = link.getAttribute('href') ?? '';
      return /\/collections(\/|$)/.test(href) || (link.textContent ?? '').trim().toLowerCase() === 'shop';
    });

    // Everything but Shop: BASE_VW x its position step x the short-word factor.
    const sizes = Array.from(links, (link, index) => {
      if (!fits[index] || isShop[index]) return 0;
      const letters = (link.textContent ?? '').trim().length;
      const short = Math.max(SHORT_MIN, Math.min(1, letters / SHORT_WORD));
      return Math.min(base * SIZE_PATTERN[index % SIZE_PATTERN.length] * short, fits[index]);
    });

    // Shop: SHOP_SHARE of the others' average.
    const others = sizes.filter(Boolean);
    const average = others.length ? others.reduce((sum, size) => sum + size, 0) / others.length : base;
    links.forEach((link, index) => {
      if (isShop[index] && fits[index]) sizes[index] = Math.min(average * SHOP_SHARE, fits[index]);
    });

    links.forEach((link, index) => {
      if (!sizes[index]) return link.style.removeProperty('--fit-size');
      link.style.setProperty('--fit-size', `${Math.floor(sizes[index] * 100) / 100}px`);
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
