/**
 * <bouncing-logo>: the home page's second "wow", the old DVD screensaver.
 *
 * The logo glides diagonally across the screen, bounces off the edges and
 * switches to the next ink colour on every bounce. Hitting a corner exactly
 * earns a short flash. It never blocks clicks (pointer-events: none in CSS)
 * and is decorative (aria-hidden in the markup).
 *
 * Off for prefers-reduced-motion. Moves with transform only, one rAF loop,
 * which the browser pauses in background tabs.
 */

/** Ink colours it cycles through on each bounce. */
const COLORS = ['#ffe500', '#e2427f', '#2c9fd0', '#ff5a1f', '#1fb46a', '#7b4dff'];

/** Speed in px per second (phones a little slower). */
const SPEED_DESKTOP = 150;
const SPEED_PHONE = 95;

/** How close (px) to a corner counts as "hitting the corner". */
const CORNER_TOLERANCE = 6;

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

class BouncingLogo extends HTMLElement {
  #frame = 0;
  #last = 0;
  #x = 0;
  #y = 0;
  #vx = 1;
  #vy = 1;
  #colorIndex = 0;

  /** @type {AbortController | null} */
  #listeners = null;

  /** @type {number | undefined} */
  #flashTimer;

  connectedCallback() {
    if (reducedMotion.matches) return;

    this.#listeners = new AbortController();
    const { signal } = this.#listeners;
    window.addEventListener('resize', this.#keepInside, { signal });
    reducedMotion.addEventListener('change', this.#onMotionChange, { signal });

    // Random start spot and direction, so it's never the same twice.
    const { maxX, maxY } = this.#bounds();
    this.#x = Math.random() * maxX;
    this.#y = Math.random() * maxY;
    const speed = matchMedia('(min-width: 750px)').matches ? SPEED_DESKTOP : SPEED_PHONE;
    this.#vx = speed * (Math.random() < 0.5 ? -1 : 1);
    this.#vy = speed * (Math.random() < 0.5 ? -1 : 1);
    this.#colorIndex = Math.floor(Math.random() * COLORS.length);
    this.#paint();
    this.#place();
    this.setAttribute('data-ready', '');

    this.#frame = requestAnimationFrame(this.#tick);
  }

  disconnectedCallback() {
    cancelAnimationFrame(this.#frame);
    clearTimeout(this.#flashTimer);
    this.#listeners?.abort();
    this.#listeners = null;
    this.#frame = 0;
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

    const { maxX, maxY } = this.#bounds();
    this.#x += this.#vx * dt;
    this.#y += this.#vy * dt;

    let bouncedX = false;
    let bouncedY = false;
    if (this.#x <= 0 || this.#x >= maxX) {
      this.#x = Math.min(Math.max(this.#x, 0), maxX);
      this.#vx *= -1;
      bouncedX = true;
    }
    if (this.#y <= 0 || this.#y >= maxY) {
      this.#y = Math.min(Math.max(this.#y, 0), maxY);
      this.#vy *= -1;
      bouncedY = true;
    }

    if (bouncedX || bouncedY) {
      this.#colorIndex = (this.#colorIndex + 1) % COLORS.length;
      this.#paint();
      if (this.#nearCorner(maxX, maxY)) this.#flash();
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

  #paint() {
    this.style.setProperty('--logo-color', COLORS[this.#colorIndex] ?? COLORS[0] ?? '#000');
  }

  #place() {
    this.style.transform = `translate3d(${this.#x}px, ${this.#y}px, 0)`;
  }

  #keepInside = () => {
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
