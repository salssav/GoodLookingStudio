/**
 * <work-playground>: the Recent Work "table" (sections/work-playground.liquid), inspired
 * by quentinchambry.com.
 *
 * - The project photos are scattered across the screen at different sizes and slight
 *   tilts (spread out so they don't all pile up), popping in one after another.
 * - Drag a photo (mouse, pen or finger): it comes to the front, follows the pointer and
 *   tilts a little with the movement, then settles where it's dropped.
 * - Scroll (mouse wheel / trackpad) over a photo: it zooms in or out around the pointer,
 *   like quentinchambry.com's "scroll → resize".
 * - Click it (or Enter / Space on it): a panel slides in from the right with the
 *   project's info (copied from the photo's <template>): a photo carousel that moves
 *   on by itself every 2 s (arrows / left-right keys step it too), then the text. The tall bar on the
 *   panel's left edge (arrow pointing right), Escape or a click on the table slides it
 *   back out; clicking another photo swaps the project.
 * - prefers-reduced-motion: no pop-in, tilt or sliding.
 * Without JS the photos stay in a simple wrapping row.
 */

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const phone = matchMedia('(max-width: 749px)');

/**
 * Photo SIZES in px (one picked at random per photo). A size is the side of a square
 * with the same area as the photo, so wide, tall and square photos all read about
 * as big (sizing by width made wide photos thin strips). Dec 15, 2026: bigger, and
 * no small ones (was widths 220-390).
 */
const SIZES_DESKTOP = [300, 330, 360, 400, 440];
const SIZES_PHONE = [190, 210, 230, 250];
/** Desktop sizes are for a 1440px wide screen and grow / shrink with it, within these limits. */
const SIZE_SCREEN = 1440;
const SIZE_SCALE_MIN = 0.8;
const SIZE_SCALE_MAX = 1.35;
/** No photo starts wider or taller than this share of the table. */
const SIZE_MAX_SHARE = 0.55;
/** Resting tilts in degrees. */
const ROTATIONS = [-10, -6, -3, 0, 0, 3, 6, 10];
/** Pixels the pointer must move before a press becomes a drag (else it's a click). */
const DRAG_THRESHOLD = 5;
/** Zoom: size change per wheel pixel, and the smallest / biggest photo width. */
const ZOOM_SPEED = 0.0015;
const ZOOM_MIN_WIDTH = 90;
/** Biggest photo: this share of the table's width or height (whichever is hit first). */
const ZOOM_MAX_SHARE = 0.75;
/** The project carousel moves on to the next photo every this many ms. */
const GALLERY_INTERVAL = 2000;
/** Delay between photos popping in, ms. */
const POP_STAGGER = 60;

/** @param {number[]} list */
const pick = (list) => list[Math.floor(Math.random() * list.length)] ?? 0;
/** @param {number} value @param {number} min @param {number} max */
const clamp = (value, min, max) => Math.min(Math.max(value, min), Math.max(min, max));

/**
 * @typedef {{ el: HTMLElement, button: HTMLButtonElement, x: number, y: number, w: number,
 *   h: number, rot: number, ratio: number }} Item
 */

class WorkPlayground extends HTMLElement {
  /** @type {Item[]} */
  #items = [];
  #topZ = 1;
  #width = 0;
  #height = 0;

  /** @type {HTMLElement | null} */
  #panel = null;
  /** @type {HTMLElement | null} */
  #panelContent = null;
  /** @type {HTMLButtonElement | null} the photo whose project is open */
  #openFor = null;
  /** @type {number | undefined} */
  #closeTimer;
  /** @type {AbortController | null} the open project's gallery listeners */
  #gallery = null;

  /** @type {AbortController | null} */
  #listeners = null;
  /** @type {ResizeObserver | null} */
  #resize = null;

  connectedCallback() {
    this.#panel = document.getElementById(this.dataset.panel ?? '');
    this.#panelContent = this.#panel?.querySelector('[data-panel-content]') ?? null;
    // The panel goes over everything, menu included: as a direct child of <body> no
    // parent layer can keep it underneath.
    if (this.#panel && this.#panel.parentElement !== document.body) document.body.append(this.#panel);

    this.#listeners = new AbortController();
    const { signal } = this.#listeners;

    this.setAttribute('data-ready', '');
    this.#items = [...this.querySelectorAll('.playground-item')].flatMap((el) => {
      const button = el.querySelector('.playground-item__button');
      if (!(el instanceof HTMLElement) || !(button instanceof HTMLButtonElement)) return [];
      el.querySelectorAll('img').forEach((img) => (img.draggable = false));
      /** @type {Item} */
      const item = { el, button, x: 0, y: 0, w: 0, h: 0, rot: 0, ratio: 1 };
      this.#bindDrag(item, signal);
      this.#bindZoom(item, signal);
      return [item];
    });

    this.#alignToTop();
    this.#measure();
    this.#scatter();
    window.addEventListener('resize', () => this.#alignToTop(), { signal });

    this.#panel?.querySelector('.playground-panel__close')?.addEventListener('click', () => this.#close(true), { signal });
    document.addEventListener('keydown', this.#onKeydown, { signal });
    // A press anywhere outside the panel and the photos closes the panel. (Listened for on
    // the whole page: on computers the table lets clicks through to the menu below.)
    document.addEventListener(
      'pointerdown',
      (event) => {
        const target = event.target;
        if (!(target instanceof Element)) return;
        if (target.closest('.playground-item') || (this.#panel && this.#panel.contains(target))) return;
        this.#close(false);
      },
      { signal }
    );
    // Theme editor: selecting a project block opens its panel.
    document.addEventListener(
      'shopify:block:select',
      (event) => {
        const item = this.#items.find((i) => event.target instanceof Node && i.el.contains(event.target));
        if (item) this.#open(item);
      },
      { signal }
    );

    this.#resize = new ResizeObserver(() => this.#onResize());
    this.#resize.observe(this);
  }

  disconnectedCallback() {
    this.#listeners?.abort();
    this.#listeners = null;
    this.#resize?.disconnect();
    this.#resize = null;
    clearTimeout(this.#closeTimer);
    // The panel was moved to <body>: take it with us (e.g. the theme editor re-rendering
    // the section brings its own new panel).
    this.#panel?.remove();
    this.#panel = null;
  }

  /**
   * Pulls the table up to the very top of the page, under the see-through menu, so the
   * one-screen table fits the screen exactly and its bottom (the "Drag around..." hint)
   * is visible on arrival. Measured here (Dec 16, 2026): the CSS used
   * --header-group-height, which Horizon only sets for its own header, not ours, so the
   * table started below the menu and its bottom was off screen.
   */
  #alignToTop() {
    this.style.marginBlockStart = '0px';
    const top = this.getBoundingClientRect().top + window.scrollY;
    this.style.marginBlockStart = `${-Math.round(top)}px`;
  }

  /** Height of the menu (the header group), which the photos start below. */
  #headerHeight() {
    const group = document.getElementById('header-group');
    if (group) return group.offsetHeight;
    return parseFloat(getComputedStyle(document.body).getPropertyValue('--header-group-height')) || 0;
  }

  #measure() {
    this.#width = this.clientWidth;
    this.#height = this.clientHeight;
  }

  /** Sizes, tilts and spreads the photos over the table, then pops them in. */
  #scatter() {
    const sizes = phone.matches ? SIZES_PHONE : SIZES_DESKTOP;
    const margin = phone.matches ? 12 : 24;
    const scale = phone.matches ? 1 : clamp(this.#width / SIZE_SCREEN, SIZE_SCALE_MIN, SIZE_SCALE_MAX);
    // The table runs up under the menu: start the photos below it, so it stays readable.
    const top = this.#headerHeight() + margin;
    /** @type {{ x: number, y: number, w: number, h: number }[]} */
    const placed = [];

    this.#items.forEach((item, index) => {
      const ratio = parseFloat(getComputedStyle(item.el).getPropertyValue('--ratio')) || 1;
      item.ratio = ratio;
      // Same area whatever the shape, then kept inside the table.
      const size = pick(sizes) * scale;
      const maxWidth = phone.matches ? this.#width - margin * 2 : this.#width * SIZE_MAX_SHARE;
      const maxHeight = this.#height * SIZE_MAX_SHARE;
      item.w = Math.min(size * Math.sqrt(ratio), maxWidth, maxHeight * ratio);
      item.h = item.w / ratio;
      item.rot = pick(ROTATIONS);

      // Try a few random spots and keep the one that overlaps the others the least.
      let best = { x: margin, y: top, overlap: Infinity };
      for (let attempt = 0; attempt < 14; attempt++) {
        const x = margin + Math.random() * Math.max(0, this.#width - item.w - margin * 2);
        const y = top + Math.random() * Math.max(0, this.#height - item.h - top - margin);
        const overlap = placed.reduce((sum, p) => {
          const ox = Math.max(0, Math.min(x + item.w, p.x + p.w) - Math.max(x, p.x));
          const oy = Math.max(0, Math.min(y + item.h, p.y + p.h) - Math.max(y, p.y));
          return sum + ox * oy;
        }, 0);
        if (overlap < best.overlap) best = { x, y, overlap };
        if (overlap === 0) break;
      }
      item.x = best.x;
      item.y = best.y;
      placed.push({ x: item.x, y: item.y, w: item.w, h: item.h });

      item.el.style.setProperty('--item-width', `${item.w}px`);
      item.el.style.zIndex = String(index + 1);
      this.#place(item);

      if (!reducedMotion.matches) {
        item.el.classList.add('is-waiting');
        window.setTimeout(() => item.el.classList.remove('is-waiting'), 80 + index * POP_STAGGER);
      }
    });
    this.#topZ = this.#items.length + 1;
  }

  /**
   * @param {Item} item
   * @param {number} [tilt] - extra tilt while dragging
   */
  #place(item, tilt = 0) {
    item.el.style.setProperty('--x', `${item.x}px`);
    item.el.style.setProperty('--y', `${item.y}px`);
    item.el.style.setProperty('--rot', `${reducedMotion.matches ? 0 : item.rot + tilt}deg`);
  }

  /** The window changed size: keep every photo on the table. */
  #onResize() {
    const oldWidth = this.#width;
    const oldHeight = this.#height;
    this.#measure();
    if (!oldWidth || !oldHeight) return;
    for (const item of this.#items) {
      item.x = clamp(item.x, 0, this.#width - item.w);
      item.y = clamp(item.y, 0, this.#height - item.h);
      this.#place(item);
    }
  }

  /**
   * Press, drag and click on one photo.
   *
   * @param {Item} item
   * @param {AbortSignal} signal
   */
  #bindDrag(item, signal) {
    let pressed = false;
    let dragged = false;
    let suppressClick = false;
    let startX = 0;
    let startY = 0;
    let originX = 0;
    let originY = 0;
    let lastX = 0;
    let velocity = 0;

    item.button.addEventListener(
      'pointerdown',
      (event) => {
        if (event.button !== 0) return;
        pressed = true;
        dragged = false;
        // A new press: forget a drag whose click never came (e.g. ended by pointercancel),
        // or this press's click would be swallowed.
        suppressClick = false;
        startX = lastX = event.clientX;
        startY = event.clientY;
        originX = item.x;
        originY = item.y;
        velocity = 0;
        item.button.setPointerCapture(event.pointerId);
      },
      { signal }
    );

    item.button.addEventListener(
      'pointermove',
      (event) => {
        if (!pressed) return;
        const dx = event.clientX - startX;
        const dy = event.clientY - startY;
        if (!dragged) {
          if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
          dragged = true;
          item.el.classList.add('is-dragging');
          item.el.style.zIndex = String(++this.#topZ);
        }
        // Allowed to hang a third over the edges, never lost off the table.
        item.x = clamp(originX + dx, -item.w / 3, this.#width - (item.w * 2) / 3);
        item.y = clamp(originY + dy, -item.h / 3, this.#height - (item.h * 2) / 3);
        velocity = velocity * 0.7 + (event.clientX - lastX) * 0.3;
        lastX = event.clientX;
        this.#place(item, clamp(velocity * 0.6, -8, 8));
      },
      { signal }
    );

    const release = () => {
      if (!pressed) return;
      pressed = false;
      if (dragged) {
        suppressClick = true;
        item.el.classList.remove('is-dragging');
        this.#place(item);
      }
    };
    item.button.addEventListener('pointerup', release, { signal });
    item.button.addEventListener('pointercancel', release, { signal });

    // Click (also Enter / Space): open the project, unless the press was a drag.
    item.button.addEventListener(
      'click',
      (event) => {
        if (suppressClick) {
          suppressClick = false;
          event.preventDefault();
          return;
        }
        item.el.style.zIndex = String(++this.#topZ);
        this.#open(item);
      },
      { signal }
    );
  }

  /**
   * Wheel / trackpad scroll over a photo zooms it in (scroll up) or out (scroll down),
   * keeping the spot under the pointer in place. The page itself never scrolls from it.
   *
   * @param {Item} item
   * @param {AbortSignal} signal
   */
  #bindZoom(item, signal) {
    item.button.addEventListener(
      'wheel',
      (event) => {
        event.preventDefault();
        const delta = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY; // lines → px
        const maxWidth = Math.max(
          ZOOM_MIN_WIDTH,
          Math.min(this.#width * ZOOM_MAX_SHARE, this.#height * ZOOM_MAX_SHARE * item.ratio)
        );
        const width = clamp(item.w * Math.exp(-delta * ZOOM_SPEED), ZOOM_MIN_WIDTH, maxWidth);
        if (width === item.w) return;

        // The point under the pointer, as a share of the photo, stays under the pointer.
        const box = this.getBoundingClientRect();
        const px = event.clientX - box.left;
        const py = event.clientY - box.top;
        const fx = (px - item.x) / item.w;
        const fy = (py - item.y) / item.h;
        item.w = width;
        item.h = width / item.ratio;
        item.x = px - fx * item.w;
        item.y = py - fy * item.h;
        item.el.style.setProperty('--item-width', `${item.w}px`);
        item.el.style.zIndex = String(++this.#topZ);
        item.el.classList.add('is-zooming');
        clearTimeout(Number(item.el.dataset.zoomTimer));
        item.el.dataset.zoomTimer = String(window.setTimeout(() => item.el.classList.remove('is-zooming'), 150));
        this.#place(item);
      },
      { signal, passive: false }
    );
  }

  /** @param {Item} item */
  #open(item) {
    const panel = this.#panel;
    const content = this.#panelContent;
    const template = item.el.querySelector('template[data-project]');
    if (!panel || !content || !(template instanceof HTMLTemplateElement)) return;

    clearTimeout(this.#closeTimer);
    content.replaceChildren(template.content.cloneNode(true));
    panel.scrollTop = 0;
    this.#bindGallery(content);
    this.#openFor = item.button;
    if (panel.hidden) {
      panel.hidden = false;
      // Next frame, so the slide-in transition runs from off screen.
      requestAnimationFrame(() => requestAnimationFrame(() => panel.classList.add('is-open')));
    } else {
      // Already showing, or still sliding out after a close (its hide timer was just
      // cancelled above): slide it (back) in. Fix Dec 16, 2026: without this, a photo
      // clicked during the 480 ms slide-out left the panel out of view but never hidden,
      // and from then on no project opened until the page was reloaded.
      panel.classList.add('is-open');
    }
    panel.querySelector('.playground-panel__close')?.focus({ preventScroll: true });
  }

  /** @param {boolean} returnFocus - back to the photo (after X / Escape) */
  #close(returnFocus) {
    const panel = this.#panel;
    if (!panel || panel.hidden) return;
    panel.classList.remove('is-open');
    const opener = this.#openFor;
    this.#openFor = null;
    this.#closeTimer = window.setTimeout(
      () => {
        panel.hidden = true;
        this.#gallery?.abort();
        this.#panelContent?.replaceChildren();
      },
      reducedMotion.matches ? 0 : 480
    );
    if (returnFocus) opener?.focus({ preventScroll: true });
  }

  /**
   * The open project's photo carousel. It moves on by itself every GALLERY_INTERVAL ms,
   * forever: the next photo comes in from the right. The arrows and the keyboard step it too, and restart the clock.
   *
   * Seamless loop: a copy of the last photo sits before the first and a copy of the
   * first after the last; after sliding onto a copy, the row jumps (no animation) to
   * the real photo it shows, so the loop never rewinds across all the photos.
   * Reduced motion: no autoplay, and steps change photo without sliding.
   *
   * @param {HTMLElement} content
   */
  #bindGallery(content) {
    this.#gallery?.abort();
    this.#gallery = null;
    this.#galleryStep = null;
    const strip = content.querySelector('[data-gallery-strip]');
    const count = content.querySelector('[data-gallery-count]');
    const dots = [...content.querySelectorAll('.playground-gallery__dot')];
    if (!(strip instanceof HTMLElement)) return;
    const slides = [...strip.children];
    const total = slides.length;
    if (total < 2) return;

    const first = slides[0];
    const last = slides[total - 1];
    if (!first || !last) return;
    const copyOf = (/** @type {Element} */ slide) => {
      const copy = /** @type {Element} */ (slide.cloneNode(true));
      copy.setAttribute('aria-hidden', 'true');
      return copy;
    };
    strip.prepend(copyOf(last));
    strip.append(copyOf(first));

    this.#gallery = new AbortController();
    const { signal } = this.#gallery;
    let index = 0; // the real photo shown (-1 / total = on a copy, mid-loop)

    /** @param {number} at - which photo (-1 = the copy in front) @param {boolean} animate */
    const show = (at, animate) => {
      strip.classList.toggle('is-jumping', !animate);
      strip.style.setProperty('--slide', String(at + 1));
      if (!animate) void strip.offsetWidth; // apply the jump before animating again
      strip.classList.remove('is-jumping');
    };
    const updateCount = () => {
      const shown = ((index % total) + total) % total;
      if (count) count.textContent = `${shown + 1} / ${total}`;
      dots.forEach((dot, i) => dot.classList.toggle('is-current', i === shown));
    };

    /** @param {number} step */
    const go = (step) => {
      if (reducedMotion.matches) {
        index = (((index + step) % total) + total) % total;
        show(index, false);
      } else {
        index = Math.max(-1, Math.min(total, index + step));
        show(index, true);
      }
      updateCount();
    };

    // After sliding onto a copy, jump to the real photo it shows.
    strip.addEventListener(
      'transitionend',
      (event) => {
        if (event.target !== strip) return;
        if (index >= total) index = 0;
        else if (index < 0) index = total - 1;
        else return;
        show(index, false);
      },
      { signal }
    );

    let timer = 0;
    const restart = () => {
      clearInterval(timer);
      if (!reducedMotion.matches) timer = window.setInterval(() => go(1), GALLERY_INTERVAL);
    };
    signal.addEventListener('abort', () => clearInterval(timer));
    const step = (/** @type {number} */ amount) => {
      go(amount);
      restart();
    };

    content.querySelector('[data-gallery-prev]')?.addEventListener('click', () => step(-1), { signal });
    content.querySelector('[data-gallery-next]')?.addEventListener('click', () => step(1), { signal });
    this.#galleryStep = step;
    show(0, false);
    restart();
  }

  /** @type {((step: number) => void) | null} steps the open gallery (keyboard) */
  #galleryStep = null;

  /** @param {KeyboardEvent} event */
  #onKeydown = (event) => {
    if (!this.#panel || this.#panel.hidden) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      this.#close(true);
    } else if ((event.key === 'ArrowLeft' || event.key === 'ArrowRight') && this.#galleryStep) {
      event.preventDefault();
      this.#galleryStep(event.key === 'ArrowLeft' ? -1 : 1);
    }
  };
}

if (!customElements.get('work-playground')) {
  customElements.define('work-playground', WorkPlayground);
}
