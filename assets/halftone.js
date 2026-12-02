/**
 * <halftone-image>: GoodLooking's signature effect.
 *
 * Wraps a normal <img> (which always stays in the HTML for SEO, accessibility
 * and as the no-JS fallback) and draws a <canvas> layer on top:
 *
 * - Hover (mouse/pen): around the cursor the photo turns into print dots,
 *   like a magnifier showing the screen print underneath; it eases back when
 *   the pointer leaves.
 * - Touch: pressing and moving a finger shows the dots under the finger;
 *   scrolling still works (the browser cancels the touch and the dots fade).
 * - Reveal: an image that scrolls into view starts as coarse dots on paper,
 *   which shrink and fade until the full photo appears.
 * - prefers-reduced-motion: nothing runs; the plain image is shown.
 *
 * How it draws: a small CORS-enabled copy of the image (data-sample-src) is
 * drawn into a tiny canvas with one pixel per halftone cell. That gives each
 * cell's average colour in a single getImageData call. Each cell then becomes
 * a dot whose size follows its darkness.
 *
 * The look is fixed here in LOOK (design decision, not an editor setting).
 * Any data attribute on an element (data-dot, data-shape, data-mode,
 * data-radius, data-reveal, data-speed) overrides it for that one image.
 */

/** The halftone look. Change it here; it applies to every image on the site. */
const LOOK = {
  dotSize: 9, // px between dot centres
  shape: 'circle', // 'circle' | 'square'
  mode: 'full', // 'full' = dots take the photo's colours, 'ink' = one ink colour (--halftone-ink)
  radius: 160, // px the dots spread around the pointer
  reveal: true, // images below the first screen print in from coarse dots
  revealSeconds: 1.2,
};

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

/** Upper bound for canvas backing pixels, to keep memory and fill cost sane. */
const MAX_CANVAS_PIXELS = 3_000_000;

/** Reveal starts with dots this many times bigger than the normal dot size. */
const REVEAL_START_SCALE = 4;

/** Smoothing factors for the lens (0–1, higher = snappier). */
const LENS_FOLLOW = 0.28;
const LENS_FADE = 0.14;

class HalftoneImage extends HTMLElement {
  /** @type {HTMLImageElement | null} */
  #img = null;

  /** @type {HTMLCanvasElement | null} */
  #canvas = null;

  /** @type {CanvasRenderingContext2D | null} */
  #ctx = null;

  /** Cover-cropped copy of the sample image, matching the displayed box's aspect ratio. */
  /** @type {HTMLCanvasElement | null} */
  #source = null;

  /** @type {HTMLImageElement | null} */
  #sample = null;

  /** Per-cell colour grids, cached by cell size. */
  /** @type {Map<number, { columns: number, rows: number, data: Uint8ClampedArray }>} */
  #grids = new Map();

  /** @type {AbortController | null} */
  #listeners = null;

  /** @type {IntersectionObserver | null} */
  #intersection = null;

  /** @type {ResizeObserver | null} */
  #resize = null;

  #frame = 0;
  #width = 0;
  #height = 0;
  #ratio = 1;
  #visible = false;
  #ready = false;

  // Lens state: where it is, where it's heading, how strong it is.
  #lens = { x: 0, y: 0, targetX: 0, targetY: 0, strength: 0, active: false };

  // Reveal state: 'none' (already seen or disabled), 'covered' (waiting off-screen), 'playing'.
  #reveal = { state: 'none', start: 0 };
  #firstIntersection = true;

  connectedCallback() {
    if (reducedMotion.matches) return;

    this.#img = this.querySelector('img');
    if (!this.#img) return;

    this.#canvas = document.createElement('canvas');
    this.#canvas.className = 'halftone__canvas';
    this.#canvas.setAttribute('aria-hidden', 'true');
    this.append(this.#canvas);
    this.#ctx = this.#canvas.getContext('2d');

    this.#listeners = new AbortController();
    const { signal } = this.#listeners;

    this.addEventListener('pointermove', this.#onPointerMove, { signal });
    this.addEventListener('pointerdown', this.#onPointerMove, { signal });
    this.addEventListener('pointerleave', this.#onPointerEnd, { signal });
    this.addEventListener('pointerup', this.#onTouchEnd, { signal });
    this.addEventListener('pointercancel', this.#onPointerEnd, { signal });
    reducedMotion.addEventListener('change', this.#onMotionChange, { signal });

    this.#intersection = new IntersectionObserver(this.#onIntersect, { rootMargin: '0px 0px -10% 0px' });
    this.#intersection.observe(this);

    this.#resize = new ResizeObserver(() => this.#measure());
    this.#resize.observe(this);

    this.#loadSample();
  }

  disconnectedCallback() {
    this.#listeners?.abort();
    this.#intersection?.disconnect();
    this.#resize?.disconnect();
    cancelAnimationFrame(this.#frame);
    this.#canvas?.remove();

    this.#listeners = null;
    this.#intersection = null;
    this.#resize = null;
    this.#canvas = null;
    this.#ctx = null;
    this.#ready = false;
    this.#grids.clear();
  }

  // ---------------------------------------------------------------------------
  // Settings (data attributes)
  // ---------------------------------------------------------------------------

  get #dotSize() {
    return Math.max(3, Number(this.dataset.dot) || LOOK.dotSize);
  }

  get #radius() {
    return Math.max(30, Number(this.dataset.radius) || LOOK.radius);
  }

  get #revealDuration() {
    return Math.max(200, (Number(this.dataset.speed) || LOOK.revealSeconds) * 1000);
  }

  get #squareDots() {
    return (this.dataset.shape ?? LOOK.shape) === 'square';
  }

  get #singleInk() {
    return (this.dataset.mode ?? LOOK.mode) === 'ink';
  }

  get #revealEnabled() {
    return this.dataset.reveal ? this.dataset.reveal === 'true' : LOOK.reveal;
  }

  // ---------------------------------------------------------------------------
  // Loading and measuring
  // ---------------------------------------------------------------------------

  #loadSample() {
    const src = this.dataset.sampleSrc;
    if (!src) return this.#fail();

    const sample = new Image();
    sample.crossOrigin = 'anonymous';
    sample.decoding = 'async';
    sample.addEventListener('load', () => {
      this.#sample = sample;
      this.#ready = true;
      this.#measure();
      // Images below the fold get covered with dots now, so they can be revealed later.
      if (this.#reveal.state === 'covered') this.#draw();
    });
    sample.addEventListener('error', () => this.#fail());
    sample.src = src;
  }

  /** The canvas can't read the pixels (CORS) or the sample failed: keep the plain image. */
  #fail() {
    this.#reveal.state = 'none';
    this.#ready = false;
    this.#lens.active = false;
    this.#lens.strength = 0;
    cancelAnimationFrame(this.#frame);
    this.#frame = 0;
    this.#canvas?.remove();
    this.#canvas = null;
    this.#ctx = null;
    this.#source = null;
    this.#grids.clear();
  }

  /** Sizes the canvas to the element and rebuilds the cover-cropped source. */
  #measure() {
    if (!this.#canvas || !this.#ctx) return;

    // Layout size (unaffected by CSS rotation on parents).
    const width = this.offsetWidth;
    const height = this.offsetHeight;
    if (!width || !height) return;

    let ratio = Math.min(window.devicePixelRatio || 1, 2);
    if (width * height * ratio * ratio > MAX_CANVAS_PIXELS) {
      ratio = Math.sqrt(MAX_CANVAS_PIXELS / (width * height));
    }

    this.#width = width;
    this.#height = height;
    this.#ratio = ratio;
    this.#canvas.width = Math.round(width * ratio);
    this.#canvas.height = Math.round(height * ratio);
    this.#grids.clear();
    this.#source = this.#ready ? this.#buildSource() : null;

    if (this.#reveal.state === 'covered' || this.#lens.strength > 0) this.#draw();
  }

  /**
   * Crops the sample like `object-fit: cover` would, so dots line up with the photo.
   *
   * @returns {HTMLCanvasElement | null}
   */
  #buildSource() {
    const sample = this.#sample;
    if (!sample || !sample.naturalWidth) return null;

    const boxRatio = this.#width / this.#height;
    const imageRatio = sample.naturalWidth / sample.naturalHeight;

    let sx = 0;
    let sy = 0;
    let sw = sample.naturalWidth;
    let sh = sample.naturalHeight;
    if (imageRatio > boxRatio) {
      sw = sh * boxRatio;
      sx = (sample.naturalWidth - sw) / 2;
    } else {
      sh = sw / boxRatio;
      sy = (sample.naturalHeight - sh) / 2;
    }

    const source = document.createElement('canvas');
    source.width = Math.max(1, Math.round(sw));
    source.height = Math.max(1, Math.round(sh));
    source.getContext('2d')?.drawImage(sample, sx, sy, sw, sh, 0, 0, source.width, source.height);
    return source;
  }

  /**
   * Average colour of every cell for a given cell size (one getImageData per size).
   *
   * @param {number} cell
   */
  #grid(cell) {
    const key = Math.round(cell * 10) / 10;
    const cached = this.#grids.get(key);
    if (cached) return cached;
    if (!this.#source) return null;

    const columns = Math.ceil(this.#width / cell);
    const rows = Math.ceil(this.#height / cell);
    const tiny = document.createElement('canvas');
    tiny.width = columns;
    tiny.height = rows;
    const tinyCtx = tiny.getContext('2d', { willReadFrequently: true });
    if (!tinyCtx) return null;

    tinyCtx.imageSmoothingQuality = 'high';
    tinyCtx.drawImage(this.#source, 0, 0, columns, rows);

    try {
      const grid = { columns, rows, data: tinyCtx.getImageData(0, 0, columns, rows).data };
      this.#grids.set(key, grid);
      return grid;
    } catch {
      // Tainted canvas: the CDN didn't send CORS headers. Fall back to the plain image.
      this.#fail();
      return null;
    }
  }

  // ---------------------------------------------------------------------------
  // Events
  // ---------------------------------------------------------------------------

  /** @param {PointerEvent} event */
  #onPointerMove = (event) => {
    if (!this.#ready || this.#reveal.state === 'playing') return;

    // offsetX/Y are in the element's own (unrotated) coordinates when the target is the
    // image or this element, which fill the same box.
    if (event.target !== this.#img && event.target !== this) return;

    const lens = this.#lens;
    lens.targetX = event.offsetX;
    lens.targetY = event.offsetY;
    if (!lens.active) {
      // Start the lens where the pointer is, instead of sliding in from the last spot.
      if (lens.strength < 0.05) {
        lens.x = lens.targetX;
        lens.y = lens.targetY;
      }
      lens.active = true;
    }
    this.#start();
  };

  #onPointerEnd = () => {
    this.#lens.active = false;
    this.#start();
  };

  /** @param {PointerEvent} event */
  #onTouchEnd = (event) => {
    if (event.pointerType !== 'mouse') this.#onPointerEnd();
  };

  /** @type {IntersectionObserverCallback} */
  #onIntersect = (entries) => {
    for (const entry of entries) {
      this.#visible = entry.isIntersecting;

      if (this.#firstIntersection) {
        this.#firstIntersection = false;
        // Already on screen when the page loaded: never flash it back into dots.
        // Off screen: cover it with dots now and reveal it when it arrives.
        this.#reveal.state = !entry.isIntersecting && this.#revealEnabled ? 'covered' : 'none';
        if (this.#reveal.state === 'covered' && this.#ready) this.#draw();
        continue;
      }

      if (entry.isIntersecting && this.#reveal.state === 'covered') {
        if (!this.#ready) {
          this.#reveal.state = 'none';
          continue;
        }
        this.#reveal.state = 'playing';
        this.#reveal.start = performance.now();
        this.#start();
      }
    }
  };

  #onMotionChange = () => {
    if (!reducedMotion.matches) return;
    // Visitor switched on reduced motion: stop everything and show the plain image.
    cancelAnimationFrame(this.#frame);
    this.#reveal.state = 'none';
    this.#lens.strength = 0;
    this.#clear();
  };

  // ---------------------------------------------------------------------------
  // Animation loop
  // ---------------------------------------------------------------------------

  #start() {
    if (!this.#frame) this.#frame = requestAnimationFrame(this.#tick);
  }

  /** @param {number} now */
  #tick = (now) => {
    this.#frame = 0;
    const lens = this.#lens;

    lens.x += (lens.targetX - lens.x) * LENS_FOLLOW;
    lens.y += (lens.targetY - lens.y) * LENS_FOLLOW;
    lens.strength += ((lens.active ? 1 : 0) - lens.strength) * LENS_FADE;
    if (lens.strength < 0.01 && !lens.active) lens.strength = 0;

    let revealProgress = 1;
    if (this.#reveal.state === 'playing') {
      revealProgress = Math.min(1, (now - this.#reveal.start) / this.#revealDuration);
      if (revealProgress >= 1) this.#reveal.state = 'none';
    }

    this.#draw(revealProgress);

    const settling = lens.active || lens.strength > 0 || this.#reveal.state === 'playing';
    if (settling && this.#visible) this.#start();
  };

  // ---------------------------------------------------------------------------
  // Drawing
  // ---------------------------------------------------------------------------

  #clear() {
    if (!this.#ctx || !this.#canvas) return;
    this.#ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.#ctx.clearRect(0, 0, this.#canvas.width, this.#canvas.height);
  }

  /**
   * @param {number} [revealProgress] - 0 = fully covered in coarse dots, 1 = plain photo.
   */
  #draw(revealProgress = 1) {
    const ctx = this.#ctx;
    if (!ctx || !this.#source) return this.#clear();

    this.#clear();
    ctx.setTransform(this.#ratio, 0, 0, this.#ratio, 0, 0);

    const styles = getComputedStyle(this);
    const paper = styles.getPropertyValue('--color-background').trim() || '#fff';
    const ink = styles.getPropertyValue('--halftone-ink').trim() || '#000';

    if (this.#reveal.state === 'covered') {
      this.#drawCells({ cell: this.#dotSize * REVEAL_START_SCALE, paper, ink, weight: () => 1 });
      return;
    }

    if (this.#reveal.state === 'playing' || revealProgress < 1) {
      const eased = easeOutCubic(revealProgress);
      const cell = this.#dotSize * (REVEAL_START_SCALE - (REVEAL_START_SCALE - 1) * eased);
      const cover = 1 - eased;
      this.#drawCells({ cell, paper, ink, weight: () => cover });
      return;
    }

    const lens = this.#lens;
    if (lens.strength <= 0) return;

    const radius = this.#radius;
    this.#drawCells({
      cell: this.#dotSize,
      paper,
      ink,
      bounds: { x: lens.x - radius, y: lens.y - radius, size: radius * 2 },
      weight: (cx, cy) => {
        const distance = Math.hypot(cx - lens.x, cy - lens.y) / radius;
        if (distance >= 1) return 0;
        // Soft edge: full dots in the middle, feathering out toward the rim.
        const t = 1 - distance;
        return t * t * (3 - 2 * t) * lens.strength;
      },
    });
  }

  /**
   * Paints paper + one dot per cell, each faded by `weight(cellCenterX, cellCenterY)`.
   *
   * @param {{
   *   cell: number,
   *   paper: string,
   *   ink: string,
   *   weight: (x: number, y: number) => number,
   *   bounds?: { x: number, y: number, size: number },
   * }} options
   */
  #drawCells({ cell, paper, ink, weight, bounds }) {
    const ctx = this.#ctx;
    const grid = this.#grid(cell);
    if (!ctx || !grid) return;

    const { columns, rows, data } = grid;
    const firstColumn = bounds ? Math.max(0, Math.floor(bounds.x / cell)) : 0;
    const lastColumn = bounds ? Math.min(columns - 1, Math.ceil((bounds.x + bounds.size) / cell)) : columns - 1;
    const firstRow = bounds ? Math.max(0, Math.floor(bounds.y / cell)) : 0;
    const lastRow = bounds ? Math.min(rows - 1, Math.ceil((bounds.y + bounds.size) / cell)) : rows - 1;
    const singleInk = this.#singleInk;
    const square = this.#squareDots;
    const maxRadius = cell * 0.62; // slightly over half a cell, so dark areas merge like real ink

    for (let row = firstRow; row <= lastRow; row++) {
      for (let column = firstColumn; column <= lastColumn; column++) {
        const x = column * cell;
        const y = row * cell;
        const alpha = weight(x + cell / 2, y + cell / 2);
        if (alpha <= 0.01) continue;

        const index = (row * columns + column) * 4;
        const r = data[index] ?? 255;
        const g = data[index + 1] ?? 255;
        const b = data[index + 2] ?? 255;
        const luminance = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;

        // Paper hides the photo inside the lens.
        ctx.globalAlpha = alpha;
        ctx.fillStyle = paper;
        ctx.fillRect(x, y, cell + 0.5, cell + 0.5);

        // Single ink: size follows darkness. Full colour: keep light colours visible too.
        const darkness = singleInk ? 1 - luminance : 0.25 + 0.75 * (1 - luminance);
        const dot = maxRadius * Math.sqrt(darkness);
        if (dot < 0.3) continue;

        ctx.fillStyle = singleInk ? ink : `rgb(${r} ${g} ${b})`;
        if (square) {
          ctx.fillRect(x + cell / 2 - dot, y + cell / 2 - dot, dot * 2, dot * 2);
        } else {
          ctx.beginPath();
          ctx.arc(x + cell / 2, y + cell / 2, dot, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
    ctx.globalAlpha = 1;
  }
}

/** @param {number} t */
function easeOutCubic(t) {
  return 1 - Math.pow(1 - t, 3);
}

if (!customElements.get('halftone-image')) {
  customElements.define('halftone-image', HalftoneImage);
}
