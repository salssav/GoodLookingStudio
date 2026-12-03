/**
 * <halftone-image>: GoodLooking's signature effect, a screen-print window.
 *
 * Wraps a normal <img> (which always stays in the HTML for SEO, accessibility
 * and as the no-JS fallback) and adds a <canvas> on top. Around the pointer, a
 * square "screen" shows the same picture, same size and place, printed out of
 * halftone dots the way it could be screen-printed:
 *
 * - Max 4 inks per image: its 4 main colours are separated out (k-means), like
 *   spot colours on a screen-print job. White is the paper, never an ink.
 * - Each dot uses the nearest of those inks, sized by how much of that ink the
 *   spot needs (a light pink spot = a small red dot), so the dots match what's
 *   under them. Where the image is white, no ink: the paper stays white.
 * - Transparent PNGs are laid on white paper first, so they never print black.
 * - The dot screen is anchored to the image; the window has crisp square edges.
 * - Mouse/pen: on hover. Touch: tap to place the square where you tap, drag
 *   sideways to move it (vertical swipes still scroll the page); it stays put
 *   until you scroll or tap outside the image.
 * - prefers-reduced-motion: nothing runs; the plain image is shown.
 *
 * Pixels come from a CORS-enabled copy of the image (data-sample-src). If the
 * browser can't read it, the plain image simply stays.
 */

/** The look. Change it here; it applies to every image on the site. */
const LOOK = {
  inks: 4, // max ink colours per image, like a 4-colour screen-print job
  cell: 5, // px between dot centres (finer = more detail survives; real halftones lose sub-dot detail too)
  angle: 45, // screen angle in degrees
  size: 260, // px, side of the square screen around the pointer
  paper: '#ffffff', // paper = the image's white
  paperThreshold: 232, // pixels lighter than this on every channel count as paper (no ink)
  dotGain: 1.22, // >1 lets dark dots touch and merge, like ink spreading on paper
  wobble: 0.08, // tiny, stable size/position variation per dot (0 = machine-perfect)
};

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

/** Upper bound for canvas backing pixels. */
const MAX_CANVAS_PIXELS = 2_500_000;

/** Smoothing (0–1, higher = snappier). */
const FOLLOW = 0.32;
const FADE = 0.22;

/**
 * @typedef {{ data: Uint8ClampedArray, width: number, height: number }} Pixels
 * @typedef {{ r: number, g: number, b: number, luminance: number }} Ink
 */

class HalftoneImage extends HTMLElement {
  /** @type {HTMLImageElement | null} */
  #img = null;

  /** @type {HTMLCanvasElement | null} */
  #canvas = null;

  /** @type {CanvasRenderingContext2D | null} */
  #ctx = null;

  /** @type {HTMLImageElement | null} */
  #sample = null;

  /** Image pixels at display size, on white paper, cover-cropped like the <img>. */
  /** @type {Pixels | null} */
  #pixels = null;

  /** This image's inks (max LOOK.inks), separated from its own colours. */
  /** @type {Ink[]} */
  #inks = [];

  /** @type {AbortController | null} */
  #listeners = null;

  /** @type {ResizeObserver | null} */
  #resize = null;

  #frame = 0;
  #width = 0;
  #height = 0;
  #ratio = 1;

  // The screen window: where it is, where it's heading, how open it is.
  #lens = { x: 0, y: 0, targetX: 0, targetY: 0, open: 0, active: false };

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
    this.addEventListener('pointercancel', this.#onTouchCancel, { signal });
    reducedMotion.addEventListener('change', this.#onMotionChange, { signal });

    this.#resize = new ResizeObserver(() => this.#measure());
    this.#resize.observe(this);
  }

  disconnectedCallback() {
    this.#listeners?.abort();
    this.#touchListeners?.abort();
    this.#touchListeners = null;
    this.#resize?.disconnect();
    cancelAnimationFrame(this.#frame);
    this.#canvas?.remove();
    this.#listeners = null;
    this.#resize = null;
    this.#canvas = null;
    this.#ctx = null;
    this.#pixels = null;
    this.#frame = 0;
  }

  // ---------------------------------------------------------------------------
  // Loading and measuring
  // ---------------------------------------------------------------------------

  /** Loads the pixel source the first time someone actually points at the image. */
  #loadSample() {
    if (this.#sample) return;
    const src = this.dataset.sampleSrc;
    if (!src) return this.#fail();

    const sample = new Image();
    sample.crossOrigin = 'anonymous';
    sample.decoding = 'async';
    sample.addEventListener('load', () => {
      this.#readPixels();
      this.#start();
    });
    sample.addEventListener('error', () => this.#fail());
    sample.src = src;
    this.#sample = sample;
  }

  /** The canvas can't read the pixels (CORS) or the sample failed: keep the plain image. */
  #fail() {
    this.#lens.active = false;
    this.#lens.open = 0;
    cancelAnimationFrame(this.#frame);
    this.#frame = 0;
    this.#canvas?.remove();
    this.#canvas = null;
    this.#ctx = null;
    this.#pixels = null;
  }

  #measure() {
    if (!this.#canvas) return;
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
    if (this.#sample?.complete) this.#readPixels();
  }

  /** Reads the sample at display size on white paper, cropped like `object-fit: cover`. */
  #readPixels() {
    const sample = this.#sample;
    if (!sample?.naturalWidth || !this.#width || !this.#height) return;

    const width = Math.round(this.#width);
    const height = Math.round(this.#height);
    const boxRatio = width / height;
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

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;

    // Paper first: transparent areas of PNGs become white, never black.
    ctx.fillStyle = LOOK.paper;
    ctx.fillRect(0, 0, width, height);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(sample, sx, sy, sw, sh, 0, 0, width, height);
    try {
      this.#pixels = { data: ctx.getImageData(0, 0, width, height).data, width, height };
      this.#inks = separateInks(this.#pixels, LOOK.inks);
    } catch {
      // Tainted canvas: the image host didn't allow CORS.
      this.#fail();
    }
  }

  // ---------------------------------------------------------------------------
  // Events
  // ---------------------------------------------------------------------------

  /** @param {PointerEvent} event */
  #onPointerMove = (event) => {
    if (!this.#canvas) return;
    // offsetX/Y are in the element's own coordinates when the target is the image or this element.
    if (event.target !== this.#img && event.target !== this) return;

    this.#loadSample();

    const lens = this.#lens;
    lens.targetX = event.offsetX;
    lens.targetY = event.offsetY;
    if (!lens.active && lens.open < 0.05) {
      lens.x = lens.targetX;
      lens.y = lens.targetY;
    }
    lens.active = true;
    this.#start();
  };

  /** @param {PointerEvent} event */
  #onPointerEnd = (event) => {
    // On touch, pointerleave fires as the finger lifts: keep the square where it was tapped.
    if (event.pointerType === 'touch') {
      this.#closeOnScrollOrTapOutside();
      return;
    }
    this.#close();
  };

  /** The browser took the touch for a scroll: close. */
  #onTouchCancel = () => {
    this.#close();
  };

  #close() {
    this.#touchListeners?.abort();
    this.#touchListeners = null;
    this.#lens.active = false;
    this.#start();
  }

  /** @type {AbortController | null} */
  #touchListeners = null;

  /** After a tap the square stays; the next scroll, or a tap anywhere else, closes it. */
  #closeOnScrollOrTapOutside() {
    if (this.#touchListeners) return;
    this.#touchListeners = new AbortController();
    const { signal } = this.#touchListeners;
    window.addEventListener('scroll', () => this.#close(), { signal, passive: true, once: true });
    document.addEventListener(
      'pointerdown',
      (event) => {
        if (!(event.target instanceof Node) || !this.contains(event.target)) this.#close();
      },
      { signal, capture: true }
    );
  }

  #onMotionChange = () => {
    if (!reducedMotion.matches) return;
    this.#lens.active = false;
    this.#lens.open = 0;
    cancelAnimationFrame(this.#frame);
    this.#frame = 0;
    this.#clear();
  };

  // ---------------------------------------------------------------------------
  // Animation and drawing
  // ---------------------------------------------------------------------------

  #start() {
    if (!this.#frame) this.#frame = requestAnimationFrame(this.#tick);
  }

  #tick = () => {
    this.#frame = 0;
    const lens = this.#lens;
    lens.x += (lens.targetX - lens.x) * FOLLOW;
    lens.y += (lens.targetY - lens.y) * FOLLOW;
    lens.open += ((lens.active ? 1 : 0) - lens.open) * FADE;
    if (!lens.active && lens.open < 0.01) lens.open = 0;

    this.#draw();

    const moving = Math.abs(lens.targetX - lens.x) + Math.abs(lens.targetY - lens.y) > 0.3;
    if (lens.active ? moving || lens.open < 0.99 : lens.open > 0) this.#start();
  };

  #clear() {
    if (!this.#ctx || !this.#canvas) return;
    this.#ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.#ctx.globalAlpha = 1;
    this.#ctx.clearRect(0, 0, this.#canvas.width, this.#canvas.height);
  }

  #draw() {
    const ctx = this.#ctx;
    const pixels = this.#pixels;
    this.#clear();
    if (!ctx || !pixels || !this.#inks.length || this.#lens.open <= 0) return;

    const { x: cx, y: cy, open } = this.#lens;
    const cell = LOOK.cell;
    // The square opens from its centre.
    const half = (LOOK.size / 2) * (0.7 + 0.3 * open);
    const left = cx - half;
    const top = cy - half;

    ctx.setTransform(this.#ratio, 0, 0, this.#ratio, 0, 0);
    ctx.globalAlpha = Math.min(1, open * 1.6);

    // The screen: a crisp square of paper; dots are clipped to it.
    ctx.save();
    ctx.beginPath();
    ctx.rect(left, top, half * 2, half * 2);
    ctx.clip();
    ctx.fillStyle = LOOK.paper;
    ctx.fillRect(left, top, half * 2, half * 2);

    // Dots on a rotated lattice anchored to the image, so they line up with what's under them.
    const angle = (LOOK.angle * Math.PI) / 180;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const cu = (cx * cos + cy * sin) / cell;
    const cv = (-cx * sin + cy * cos) / cell;
    const span = Math.ceil((half * Math.SQRT2) / cell) + 1;
    const maxDot = (cell / 2) * LOOK.dotGain;

    for (let v = Math.floor(cv) - span; v <= Math.ceil(cv) + span; v++) {
      for (let u = Math.floor(cu) - span; u <= Math.ceil(cu) + span; u++) {
        const x = (u * cos - v * sin) * cell;
        const y = (u * sin + v * cos) * cell;
        if (x < left - cell || x > left + half * 2 + cell || y < top - cell || y > top + half * 2 + cell) continue;

        const color = pixelAt(pixels, x, y);
        if (!color) continue;
        const [r, g, b] = color;
        const threshold = LOOK.paperThreshold;
        if (r >= threshold && g >= threshold && b >= threshold) continue; // paper: no ink

        const ink = nearestInk(this.#inks, r, g, b);
        if (!ink) continue;

        // How much of this ink the spot needs: the ink's own darkness = full coverage,
        // lighter tints of it = smaller dots, white = none.
        const luminance = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
        const coverage = Math.min(1, Math.max(0, (1 - luminance) / Math.max(0.08, 1 - ink.luminance)));
        if (coverage < 0.04) continue;

        // Stable per-dot variation (same dot, same wobble), so nothing flickers while moving.
        const dot = maxDot * Math.sqrt(coverage) * (1 + (hash(u, v) - 0.5) * 2 * LOOK.wobble);
        const nudge = (hash(v, u) - 0.5) * cell * LOOK.wobble;

        ctx.fillStyle = `rgb(${ink.r} ${ink.g} ${ink.b})`;
        ctx.beginPath();
        ctx.arc(x + nudge, y - nudge, dot, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
    ctx.globalAlpha = 1;
  }
}

/**
 * Separates an image into at most `count` ink colours (k-means on a sample of
 * its non-paper pixels), like choosing spot colours for a screen-print job.
 *
 * @param {Pixels} pixels
 * @param {number} count
 * @returns {Ink[]}
 */
function separateInks(pixels, count) {
  const { data } = pixels;
  const total = pixels.width * pixels.height;
  const stride = Math.max(1, Math.floor(total / 4000));
  const threshold = LOOK.paperThreshold;

  /** @type {[number, number, number][]} */
  const samples = [];
  for (let i = 0; i < total; i += stride) {
    const r = data[i * 4] ?? 255;
    const g = data[i * 4 + 1] ?? 255;
    const b = data[i * 4 + 2] ?? 255;
    if (r >= threshold && g >= threshold && b >= threshold) continue; // paper
    samples.push([r, g, b]);
  }
  if (!samples.length) return [];

  // Start from the most DISTINCT colours (darkest first, then each time the colour
  // furthest from the ones already picked), so a small but striking colour, like an
  // orange in a brown photo, still gets its own ink.
  const lum = (/** @type {[number, number, number]} */ c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  const distance = (/** @type {number[]} */ a, /** @type {number[]} */ b) =>
    ((a[0] ?? 0) - (b[0] ?? 0)) ** 2 + ((a[1] ?? 0) - (b[1] ?? 0)) ** 2 + ((a[2] ?? 0) - (b[2] ?? 0)) ** 2;
  const darkest = samples.reduce((a, b) => (lum(b) < lum(a) ? b : a));
  /** @type {number[][]} */
  let centers = [[...darkest]];
  while (centers.length < Math.min(count, samples.length)) {
    let far = samples[0] ?? [0, 0, 0];
    let farDistance = -1;
    for (const sample of samples) {
      const nearest = Math.min(...centers.map((c) => distance(c, sample)));
      if (nearest > farDistance) {
        farDistance = nearest;
        far = sample;
      }
    }
    if (farDistance <= 0) break; // fewer distinct colours than inks
    centers.push([...far]);
  }

  // Only a light refinement: more rounds would pull a small striking colour back into the
  // big neutral areas (an orange swallowed by browns).
  for (let iteration = 0; iteration < 3; iteration++) {
    const sums = centers.map(() => [0, 0, 0, 0]);
    for (const [r, g, b] of samples) {
      let best = 0;
      let bestDistance = Infinity;
      centers.forEach((c, index) => {
        const d = ((c[0] ?? 0) - r) ** 2 + ((c[1] ?? 0) - g) ** 2 + ((c[2] ?? 0) - b) ** 2;
        if (d < bestDistance) {
          bestDistance = d;
          best = index;
        }
      });
      const sum = sums[best];
      if (!sum) continue;
      sum[0] = (sum[0] ?? 0) + r;
      sum[1] = (sum[1] ?? 0) + g;
      sum[2] = (sum[2] ?? 0) + b;
      sum[3] = (sum[3] ?? 0) + 1;
    }
    centers = centers.map((c, index) => {
      const sum = sums[index];
      const n = sum?.[3] ?? 0;
      return n ? [(sum?.[0] ?? 0) / n, (sum?.[1] ?? 0) / n, (sum?.[2] ?? 0) / n] : c;
    });
  }

  // Inks print as solid colour: push each a little toward full strength (darker, richer).
  return centers.map(([r = 0, g = 0, b = 0]) => {
    const deepen = (/** @type {number} */ value) => Math.round(value * 0.9);
    const ink = { r: deepen(r), g: deepen(g), b: deepen(b), luminance: 0 };
    ink.luminance = (0.2126 * ink.r + 0.7152 * ink.g + 0.0722 * ink.b) / 255;
    return ink;
  });
}

/**
 * The ink closest to a colour.
 *
 * @param {Ink[]} inks
 * @param {number} r
 * @param {number} g
 * @param {number} b
 */
function nearestInk(inks, r, g, b) {
  let best = inks[0];
  let bestDistance = Infinity;
  for (const ink of inks) {
    const d = (ink.r - r) ** 2 + (ink.g - g) ** 2 + (ink.b - b) ** 2;
    if (d < bestDistance) {
      bestDistance = d;
      best = ink;
    }
  }
  return best;
}

/**
 * Average colour of a 3×3 neighbourhood around an image-space point, or null outside the image.
 *
 * @param {Pixels} pixels
 * @param {number} x
 * @param {number} y
 * @returns {[number, number, number] | null}
 */
function pixelAt(pixels, x, y) {
  const px = Math.round(x);
  const py = Math.round(y);
  if (px < 0 || py < 0 || px >= pixels.width || py >= pixels.height) return null;

  let r = 0;
  let g = 0;
  let b = 0;
  let count = 0;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const qx = Math.min(pixels.width - 1, Math.max(0, px + dx));
      const qy = Math.min(pixels.height - 1, Math.max(0, py + dy));
      const index = (qy * pixels.width + qx) * 4;
      r += pixels.data[index] ?? 0;
      g += pixels.data[index + 1] ?? 0;
      b += pixels.data[index + 2] ?? 0;
      count++;
    }
  }
  return [Math.round(r / count), Math.round(g / count), Math.round(b / count)];
}

/**
 * Cheap, stable pseudo-random value (0–1) for a lattice point.
 *
 * @param {number} a
 * @param {number} b
 */
function hash(a, b) {
  const n = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return n - Math.floor(n);
}

if (!customElements.get('halftone-image')) {
  customElements.define('halftone-image', HalftoneImage);
}
