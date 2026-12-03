/**
 * <halftone-image>: GoodLooking's signature effect.
 *
 * Wraps a normal <img> (which always stays in the HTML for SEO, accessibility
 * and as the no-JS fallback) and adds a <canvas> on top. Around the pointer,
 * the same picture, at the same size and in the same place, turns into small
 * halftone dots, as if the image were screen-printed out of dots:
 *
 * - Each dot takes the image's own colour at exactly that spot; its size
 *   follows how much ink that spot needs (darker = bigger), on paper.
 * - The dot screen is anchored to the image, so the dots line up with what's
 *   under them and stay put as the pointer moves.
 * - The edge fades softly back into the photo (no hard circle, no splash).
 * - Mouse/pen: on hover. Touch: press and move a finger; scrolling still works
 *   (the browser cancels the touch and the lens closes).
 * - prefers-reduced-motion: nothing runs; the plain image is shown.
 *
 * Pixels come from a CORS-enabled copy of the image (data-sample-src). If the
 * browser can't read it, the plain image simply stays.
 */

/** The look. Change it here; it applies to every image on the site. */
const LOOK = {
  zoom: 1, // 1 = the dots sit exactly on the picture (no magnifying)
  cell: 7, // px between dot centres
  angle: 45, // screen angle in degrees, like a print's halftone screen
  radius: 140, // px around the pointer that turns into dots
  feather: 0.45, // share of the radius that fades back into the photo
  paper: '#f8f5ef', // paper between the dots
  minInk: 0.4, // even the lightest colours keep a solid dot, so the image keeps its tone
  dotGain: 1.22, // >1 lets dark dots touch and merge, like ink spreading on paper
  inkBoost: 1.15, // printing inks are richer than screen pixels: a little extra saturation
  wobble: 0.08, // tiny, stable size/position variation per dot, like real print (0 = machine-perfect)
};

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

/** Upper bound for canvas backing pixels. */
const MAX_CANVAS_PIXELS = 2_500_000;

/** Smoothing (0–1, higher = snappier). */
const FOLLOW = 0.32;
const FADE = 0.2;

class HalftoneImage extends HTMLElement {
  /** @type {HTMLImageElement | null} */
  #img = null;

  /** @type {HTMLCanvasElement | null} */
  #canvas = null;

  /** @type {CanvasRenderingContext2D | null} */
  #ctx = null;

  /** @type {HTMLImageElement | null} */
  #sample = null;

  /** Image pixels at display size, cover-cropped like the <img>. */
  /** @type {{ data: Uint8ClampedArray, width: number, height: number } | null} */
  #pixels = null;

  /** @type {AbortController | null} */
  #listeners = null;

  /** @type {ResizeObserver | null} */
  #resize = null;

  #frame = 0;
  #width = 0;
  #height = 0;
  #ratio = 1;

  // Lens: where it is, where it's heading, how open it is.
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
    this.addEventListener('pointerup', this.#onTouchEnd, { signal });
    this.addEventListener('pointercancel', this.#onPointerEnd, { signal });
    reducedMotion.addEventListener('change', this.#onMotionChange, { signal });

    this.#resize = new ResizeObserver(() => this.#measure());
    this.#resize.observe(this);
  }

  disconnectedCallback() {
    this.#listeners?.abort();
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

  /** Reads the sample at display size, cropped like `object-fit: cover`. */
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
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(sample, sx, sy, sw, sh, 0, 0, width, height);
    try {
      this.#pixels = { data: ctx.getImageData(0, 0, width, height).data, width, height };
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

  #onPointerEnd = () => {
    this.#lens.active = false;
    this.#start();
  };

  /** @param {PointerEvent} event */
  #onTouchEnd = (event) => {
    if (event.pointerType !== 'mouse') this.#onPointerEnd();
  };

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
    this.#ctx.clearRect(0, 0, this.#canvas.width, this.#canvas.height);
  }

  #draw() {
    const ctx = this.#ctx;
    const pixels = this.#pixels;
    this.#clear();
    if (!ctx || !pixels || this.#lens.open <= 0) return;

    const { x: cx, y: cy, open } = this.#lens;
    const radius = LOOK.radius * (0.6 + 0.4 * open);
    const zoom = LOOK.zoom;
    const cell = LOOK.cell;

    ctx.setTransform(this.#ratio, 0, 0, this.#ratio, 0, 0);
    ctx.globalAlpha = Math.min(1, open * 1.5);

    // Paper under the dots, fading softly back into the photo at the edge.
    ctx.save();
    const solid = radius * (1 - LOOK.feather);
    const paper = ctx.createRadialGradient(cx, cy, solid, cx, cy, radius);
    paper.addColorStop(0, LOOK.paper);
    paper.addColorStop(1, withAlpha(LOOK.paper, 0));
    ctx.fillStyle = paper;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fill();

    // Dots live on a rotated lattice in IMAGE space (spacing cell / zoom), so they're
    // anchored to the picture and slide past as the lens moves.
    const angle = (LOOK.angle * Math.PI) / 180;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const step = cell / zoom; // lattice spacing in image px
    const reach = radius / zoom + step; // image-space radius the lens covers

    // Lens centre in lattice coordinates.
    const cu = (cx * cos + cy * sin) / step;
    const cv = (-cx * sin + cy * cos) / step;
    const span = Math.ceil(reach / step);
    const maxDot = (cell / 2) * LOOK.dotGain;

    for (let v = Math.floor(cv) - span; v <= Math.ceil(cv) + span; v++) {
      for (let u = Math.floor(cu) - span; u <= Math.ceil(cu) + span; u++) {
        // Lattice point in image space…
        const ix = (u * cos - v * sin) * step;
        const iy = (u * sin + v * cos) * step;
        // …and where it lands on screen, magnified around the lens centre.
        const sx = cx + (ix - cx) * zoom;
        const sy = cy + (iy - cy) * zoom;
        const distance = Math.hypot(sx - cx, sy - cy);
        if (distance > radius) continue;
        // Dots fade with the paper toward the edge.
        const fade = distance <= solid ? 1 : 1 - (distance - solid) / (radius - solid);

        const color = pixelAt(pixels, ix, iy);
        if (!color) continue;
        const [r, g, b] = inkColor(color);
        const luminance = (0.2126 * color[0] + 0.7152 * color[1] + 0.0722 * color[2]) / 255;
        const ink = LOOK.minInk + (1 - LOOK.minInk) * (1 - luminance);

        // Stable per-dot variation (same dot, same wobble), so nothing flickers while moving.
        const noise = hash(u, v);
        const dot = maxDot * Math.sqrt(ink) * (1 + (noise - 0.5) * 2 * LOOK.wobble);
        const nudge = (hash(v, u) - 0.5) * cell * LOOK.wobble;

        ctx.globalAlpha = Math.min(1, open * 1.5) * fade;
        ctx.fillStyle = `rgb(${r} ${g} ${b})`;
        ctx.beginPath();
        ctx.arc(sx + nudge, sy - nudge, dot, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
    ctx.globalAlpha = 1;
  }
}

/**
 * Average colour of a 3×3 neighbourhood around an image-space point, or null outside the image.
 *
 * @param {{ data: Uint8ClampedArray, width: number, height: number }} pixels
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
 * A hex colour (#rrggbb) with an alpha, for the paper's soft edge.
 *
 * @param {string} hex
 * @param {number} alpha
 */
function withAlpha(hex, alpha) {
  const value = Number.parseInt(hex.slice(1), 16);
  return `rgb(${(value >> 16) & 255} ${(value >> 8) & 255} ${value & 255} / ${alpha})`;
}

/**
 * Pushes a screen colour toward a printing ink: more saturated, same hue.
 *
 * @param {[number, number, number]} color
 * @returns {[number, number, number]}
 */
function inkColor([r, g, b]) {
  const grey = (r + g + b) / 3;
  const boost = (/** @type {number} */ channel) => Math.max(0, Math.min(255, Math.round(grey + (channel - grey) * LOOK.inkBoost)));
  return [boost(r), boost(g), boost(b)];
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
