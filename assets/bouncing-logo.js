/**
 * <bouncing-logo>: the home page's second "wow", the old DVD screensaver.
 *
 * The logo glides diagonally across the screen and bounces off the edges.
 * Every bounce switches to the next version of the logo (the <img>s inside,
 * in order; the first is the main logo, shown when the page opens). Hitting a
 * corner exactly earns a short flash. It never blocks clicks (pointer-events:
 * none in CSS) and is decorative (aria-hidden in the markup).
 *
 * Sizing: every version gets the same visual AREA, so a wide wordmark and a
 * square badge read as roughly the same size (wide ones wider and shorter,
 * square ones more compact). The box always matches the current logo's shape,
 * so each version touches the walls exactly.
 *
 * Only the main logo loads with the page; the others (data-src) are fetched
 * LOAD_OTHERS_AFTER_MS later (Dec 16, 2026: they used to wait for the whole page,
 * videos included, so on phones the logo didn't change for a long time). A bounce
 * switches to the next version that has finished loading. Off for prefers-reduced-motion. Moves with
 * transform only, one rAF loop, which the browser pauses in background tabs.
 */

/** Speed in px per second (phones a little slower). */
const SPEED_DESKTOP = 150;
const SPEED_PHONE = 76; // was 95 (20% slower, Dec 16, 2026)

/** Side of a square with the area every logo version gets, in px. */
const LOGO_AREA_SIDE_DESKTOP = 324; // was 400, then 360 (Dec 16, 2026: two rounds of "smaller")
const LOGO_AREA_SIDE_PHONE = 144; // was 200, then 180 (Dec 16, 2026: 20% smaller)

/** Shortest time between two version switches, in ms. */
const MIN_SWITCH_MS = 250;

/** When the other versions start downloading, after the logo appears (ms). */
const LOAD_OTHERS_AFTER_MS = 500;

/** How close (px) to a corner counts as "hitting the corner". */
const CORNER_TOLERANCE = 6;

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const desktop = matchMedia('(min-width: 750px)');

class BouncingLogo extends HTMLElement {
  #frame = 0;
  #last = 0;
  #lastSwitch = -Infinity;
  #loadTimer = 0;
  #x = 0;
  #y = 0;
  #vx = 1;
  #vy = 1;
  #index = 0;

  /** @type {HTMLImageElement[]} */
  #logos = [];

  /** @type {AbortController | null} */
  #listeners = null;

  /** @type {number | undefined} */
  #flashTimer;

  connectedCallback() {
    if (reducedMotion.matches) return;

    this.#logos = [...this.querySelectorAll('img')];
    if (!this.#logos.length) return;

    this.#listeners = new AbortController();
    const { signal } = this.#listeners;
    window.addEventListener('resize', this.#onResize, { signal });
    reducedMotion.addEventListener('change', this.#onMotionChange, { signal });

    // The other versions load just after, so they don't slow the first view down.
    this.#loadTimer = window.setTimeout(() => this.#loadOthers(), LOAD_OTHERS_AFTER_MS);

    // Start with the main logo, at a random spot and direction.
    this.#show(0);
    const { maxX, maxY } = this.#bounds();
    this.#x = Math.random() * maxX;
    this.#y = Math.random() * maxY;
    const speed = desktop.matches ? SPEED_DESKTOP : SPEED_PHONE;
    this.#vx = speed * (Math.random() < 0.5 ? -1 : 1);
    this.#vy = speed * (Math.random() < 0.5 ? -1 : 1);
    this.#place();
    this.setAttribute('data-ready', '');

    this.#frame = requestAnimationFrame(this.#tick);
  }

  disconnectedCallback() {
    cancelAnimationFrame(this.#frame);
    clearTimeout(this.#flashTimer);
    clearTimeout(this.#loadTimer);
    this.#listeners?.abort();
    this.#listeners = null;
    this.#frame = 0;
  }

  #loadOthers() {
    for (const logo of this.#logos) {
      if (logo.dataset.src && !logo.getAttribute('src')) logo.src = logo.dataset.src;
    }
  }

  /**
   * Shows one version and sizes the box to its shape (same area for every version).
   *
   * @param {number} index
   */
  #show(index) {
    this.#index = index;
    this.#logos.forEach((logo, i) => (logo.hidden = i !== index));

    const logo = this.#logos[index];
    const ratio = logo ? (Number(logo.getAttribute('width')) || 1) / (Number(logo.getAttribute('height')) || 1) : 2;
    const side = desktop.matches ? LOGO_AREA_SIDE_DESKTOP : LOGO_AREA_SIDE_PHONE;
    // Very wide wordmarks would get long and thin; cap the stretch a little.
    const stretch = Math.sqrt(Math.min(ratio, 3.2));
    this.style.width = `${Math.round(side * stretch)}px`;
    this.style.height = `${Math.round((side * stretch) / ratio)}px`;
  }

  /** The next version that's ready; skips any still loading or that failed. */
  #next() {
    for (let step = 1; step <= this.#logos.length; step++) {
      const index = (this.#index + step) % this.#logos.length;
      const logo = this.#logos[index];
      if (logo && logo.complete && logo.naturalWidth > 0) return this.#show(index);
    }
  }

  #bounds() {
    return {
      maxX: Math.max(0, window.innerWidth - this.offsetWidth),
      maxY: Math.max(0, window.innerHeight - this.offsetHeight),
    };
  }

  /** @param {number} now */
  #tick = (now) => {
    // Cap the step so returning to a background tab doesn't teleport the logo.
    const dt = this.#last ? Math.min(0.05, (now - this.#last) / 1000) : 0;
    this.#last = now;

    let { maxX, maxY } = this.#bounds();
    this.#x += this.#vx * dt;
    this.#y += this.#vy * dt;

    // Bounce only when moving INTO a wall (Dec 16, 2026 flicker fix). Before, a logo
    // left touching a wall after a version switch (new shape) or after the phone's
    // address bar resized the screen bounced again on the next frame, and again...,
    // flicking through the versions.
    let bounced = false;
    if ((this.#x <= 0 && this.#vx < 0) || (this.#x >= maxX && this.#vx > 0)) {
      this.#vx *= -1;
      bounced = true;
    }
    if ((this.#y <= 0 && this.#vy < 0) || (this.#y >= maxY && this.#vy > 0)) {
      this.#vy *= -1;
      bounced = true;
    }
    this.#x = Math.min(Math.max(this.#x, 0), maxX);
    this.#y = Math.min(Math.max(this.#y, 0), maxY);

    // At most one version switch per MIN_SWITCH_MS, as a second guard against flicker.
    if (bounced && now - this.#lastSwitch >= MIN_SWITCH_MS) {
      this.#lastSwitch = now;
      const corner = this.#nearCorner(maxX, maxY);
      this.#next();
      // The new version may be a different shape: keep it inside the screen.
      ({ maxX, maxY } = this.#bounds());
      this.#x = Math.min(Math.max(this.#x, 0), maxX);
      this.#y = Math.min(Math.max(this.#y, 0), maxY);
      // The corner flash (an invert) only on computers: on a small phone screen corners
      // come round often and it read as a black/white flicker (Dec 16, 2026).
      if (corner && desktop.matches) this.#flash();
    }

    this.#place();
    this.#frame = requestAnimationFrame(this.#tick);
  };

  /**
   * @param {number} maxX
   * @param {number} maxY
   */
  #nearCorner(maxX, maxY) {
    const nearX = this.#x <= CORNER_TOLERANCE || this.#x >= maxX - CORNER_TOLERANCE;
    const nearY = this.#y <= CORNER_TOLERANCE || this.#y >= maxY - CORNER_TOLERANCE;
    return nearX && nearY;
  }

  /** The famous corner hit: a short flash. */
  #flash() {
    this.classList.add('is-corner');
    clearTimeout(this.#flashTimer);
    this.#flashTimer = window.setTimeout(() => this.classList.remove('is-corner'), 900);
  }

  #place() {
    this.style.transform = `translate3d(${this.#x}px, ${this.#y}px, 0)`;
  }

  #onResize = () => {
    this.#show(this.#index); // phone ↔ desktop size
    const { maxX, maxY } = this.#bounds();
    this.#x = Math.min(this.#x, maxX);
    this.#y = Math.min(this.#y, maxY);
    this.#place();
  };

  #onMotionChange = () => {
    if (!reducedMotion.matches) return;
    cancelAnimationFrame(this.#frame);
    this.#frame = 0;
    this.removeAttribute('data-ready');
  };
}

if (!customElements.get('bouncing-logo')) {
  customElements.define('bouncing-logo', BouncingLogo);
}
