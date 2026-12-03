/**
 * <halftone-image>: GoodLooking's signature effect, made to look screen-printed.
 *
 * Wraps a normal <img> (which always stays in the HTML for SEO, accessibility
 * and as the no-JS fallback) and adds a <canvas> layer on top.
 *
 * Instead of drawing perfect digital dots live, each image is "printed" once,
 * like at the workshop, into an offscreen sheet:
 *   1. The photo is separated into inks (cyan, magenta, yellow, black by default).
 *   2. Each ink gets its own halftone screen, rotated to a classic screen angle,
 *      so overlapping inks form the rosettes you see in real prints.
 *   3. Dots are hand-rough: irregular edges, uneven size, patchy coverage.
 *   4. Inks are layered with multiply on off-white paper, each slightly out of
 *      register, then speckled where the ink didn't fully transfer.
 *
 * Interactions then only reveal that sheet (cheap: one draw per frame):
 * - Hover (mouse/pen): the print shows through around the cursor, inside a
 *   rough, ink-spread edge; it eases away when the pointer leaves.
 * - Touch: press and move a finger; scrolling still works (the browser cancels
 *   the touch and the print fades).
 * - Reveal: images that start below the fold arrive as the print and get
 *   "squeegeed" away top to bottom, uncovering the photo.
 * - prefers-reduced-motion: nothing runs; the plain image is shown.
 *
 * Pixels come from a small CORS-enabled copy of the image (data-sample-src).
 * If the browser can't read it, the plain image simply stays.
 */

/** The print. Change it here; it applies to every image on the site. */
const LOOK = {
  paper: '#f2ede3', // warm off-white stock
  cell: 9, // px between dots on each screen (coarse, like a screen-print halftone)
  dotGain: 1.06, // >1 = dots spread a little, like ink on paper
  blackStart: 0.35, // black ink only comes in for the darker tones (0–1); colour inks carry the rest
  blotchiness: 0.3, // uneven ink coverage across a pull (0 = perfectly even)
  inks: [
    // Classic screen angles keep the four screens from clashing (no moiré).
    { channel: 'y', color: '#f7d21e', angle: 0 },
    { channel: 'c', color: '#2c9fd0', angle: 15 },
    { channel: 'm', color: '#e2427f', angle: 75 },
    { channel: 'k', color: '#26221f', angle: 45 },
  ],
  misregistration: 3, // px each ink layer can be off
  roughness: 0.22, // how ragged dot edges are (0 = perfect circles)
  speckle: 0.16, // share of tiny unprinted specks in the ink
  grain: 0.06, // paper grain strength
  radius: 150, // px the print shows around the pointer
  reveal: true, // images below the first screen arrive printed and get squeegeed off
  revealSeconds: 1.1,
};

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

/** Upper bound for canvas backing pixels, to keep memory and print time sane. */
const MAX_CANVAS_PIXELS = 2_500_000;

/** Smoothing factors for the lens (0–1, higher = snappier). */
const LENS_FOLLOW = 0.3;
const LENS_FADE = 0.16;

/** Shared, generated once per page: rough dot stamps per ink, grain and speckle tiles, lens mask. */
/** @type {ReturnType<typeof createPrintKit> | null} */
let kit = null;

class HalftoneImage extends HTMLElement {
  /** @type {HTMLImageElement | null} */
  #img = null;

  /** @type {HTMLCanvasElement | null} */
  #canvas = null;

  /** @type {CanvasRenderingContext2D | null} */
  #ctx = null;

  /** @type {HTMLImageElement | null} */
  #sample = null;

  /** The finished print, same size as the canvas. Built once per size. */
  /** @type {HTMLCanvasElement | null} */
  #print = null;

  /** @type {Promise<void> | null} */
  #printing = null;

  /** @type {AbortController | null} */
  #listeners = null;

  /** Fires when the image gets near the viewport: time to print it. */
  /** @type {IntersectionObserver | null} */
  #near = null;

  /** Fires when the image is really on screen: time to reveal it. */
  /** @type {IntersectionObserver | null} */
  #onScreenObserver = null;

  /** @type {ResizeObserver | null} */
  #resize = null;

  #frame = 0;
  #width = 0;
  #height = 0;
  #ratio = 1;
  #visible = false;
  #onScreen = false;
  #firstOnScreenCheck = true;

  /** Unique per image so registration and roughness differ from print to print. */
  #seed = Math.floor(Math.random() * 1e9);

  // Lens: where it is, where it's heading, how strong it is.
  #lens = { x: 0, y: 0, targetX: 0, targetY: 0, strength: 0, active: false };

  // Reveal: 'none', 'covered' (waiting off-screen), 'playing'.
  #reveal = { state: 'none', start: 0 };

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

    this.#near = new IntersectionObserver(this.#onNear, { rootMargin: '400px 0px' });
    this.#near.observe(this);
    this.#onScreenObserver = new IntersectionObserver(this.#onScreenChange, { rootMargin: '0px 0px -10% 0px' });
    this.#onScreenObserver.observe(this);

    this.#resize = new ResizeObserver(() => this.#measure());
    this.#resize.observe(this);

    this.#loadSample();
  }

  disconnectedCallback() {
    this.#listeners?.abort();
    this.#near?.disconnect();
    this.#onScreenObserver?.disconnect();
    this.#resize?.disconnect();
    cancelAnimationFrame(this.#frame);
    this.#canvas?.remove();

    this.#listeners = null;
    this.#near = null;
    this.#onScreenObserver = null;
    this.#resize = null;
    this.#canvas = null;
    this.#ctx = null;
    this.#print = null;
    this.#printing = null;
    this.#frame = 0;
  }

  // ---------------------------------------------------------------------------
  // Loading, measuring, printing
  // ---------------------------------------------------------------------------

  #loadSample() {
    const src = this.dataset.sampleSrc;
    if (!src) return this.#fail();

    const sample = new Image();
    sample.crossOrigin = 'anonymous';
    sample.decoding = 'async';
    sample.addEventListener('load', () => {
      this.#sample = sample;
      this.#measure();
    });
    sample.addEventListener('error', () => this.#fail());
    sample.src = src;
  }

  /** The canvas can't read the pixels (CORS) or the sample failed: keep the plain image. */
  #fail() {
    this.#reveal.state = 'none';
    this.#lens.active = false;
    this.#lens.strength = 0;
    cancelAnimationFrame(this.#frame);
    this.#frame = 0;
    this.#canvas?.remove();
    this.#canvas = null;
    this.#ctx = null;
    this.#print = null;
    this.#sample = null;
  }

  /** Sizes the canvas to the element; a new size means a new print. */
  #measure() {
    if (!this.#canvas) return;

    // Layout size (unaffected by CSS transforms on parents).
    const width = this.offsetWidth;
    const height = this.offsetHeight;
    if (!width || !height) return;
    if (width === this.#width && height === this.#height && this.#print) return;

    let ratio = Math.min(window.devicePixelRatio || 1, 2);
    if (width * height * ratio * ratio > MAX_CANVAS_PIXELS) {
      ratio = Math.sqrt(MAX_CANVAS_PIXELS / (width * height));
    }

    this.#width = width;
    this.#height = height;
    this.#ratio = ratio;
    this.#canvas.width = Math.round(width * ratio);
    this.#canvas.height = Math.round(height * ratio);
    this.#print = null;
    this.#printing = null;

    // Print now if it's on (or near) screen; otherwise wait until it is.
    if (this.#visible || this.#reveal.state === 'covered') this.#ensurePrint();
  }

  /** Builds the print once, in small slices so the page never stutters. */
  #ensurePrint() {
    if (this.#print || this.#printing || !this.#sample || !this.#canvas) return this.#printing;

    const width = this.#width;
    const height = this.#height;
    const ratio = this.#ratio;
    this.#printing = printImage(this.#sample, width, height, ratio, this.#seed)
      .then((print) => {
        // A resize may have started a newer print in the meantime.
        if (width !== this.#width || height !== this.#height || !this.#canvas) return;
        this.#print = print;
        this.#draw();
        if (this.#onScreen) this.#startReveal();
      })
      .catch(() => this.#fail());
    return this.#printing;
  }

  // ---------------------------------------------------------------------------
  // Events
  // ---------------------------------------------------------------------------

  /** @param {PointerEvent} event */
  #onPointerMove = (event) => {
    if (!this.#canvas || this.#reveal.state !== 'none') return;

    // offsetX/Y are in the element's own (untransformed) coordinates when the target
    // is the image or this element, which fill the same box.
    if (event.target !== this.#img && event.target !== this) return;

    this.#ensurePrint();

    const lens = this.#lens;
    lens.targetX = event.offsetX;
    lens.targetY = event.offsetY;
    if (!lens.active) {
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
  #onNear = (entries) => {
    for (const entry of entries) {
      this.#visible = entry.isIntersecting;
      if (entry.isIntersecting) this.#ensurePrint();
    }
  };

  /** @type {IntersectionObserverCallback} */
  #onScreenChange = (entries) => {
    for (const entry of entries) {
      this.#onScreen = entry.isIntersecting;

      if (this.#firstOnScreenCheck) {
        this.#firstOnScreenCheck = false;
        // On screen at load: never flash it back into the print. Below the fold:
        // cover it with the print (made ahead of time) and squeegee it off on arrival.
        if (!entry.isIntersecting && LOOK.reveal) {
          this.#reveal.state = 'covered';
          this.#ensurePrint();
        }
        continue;
      }

      if (entry.isIntersecting) this.#startReveal();
    }
  };

  /** Starts the squeegee pull if this image is waiting under its print. */
  #startReveal() {
    if (this.#reveal.state !== 'covered') return;
    if (!this.#print) {
      // Not printed in time: don't hold the photo back.
      this.#reveal.state = 'none';
      this.#draw();
      return;
    }
    this.#reveal.state = 'playing';
    this.#reveal.start = performance.now();
    this.#start();
  }

  #onMotionChange = () => {
    if (!reducedMotion.matches) return;
    cancelAnimationFrame(this.#frame);
    this.#frame = 0;
    this.#reveal.state = 'none';
    this.#lens.strength = 0;
    this.#clear();
  };

  // ---------------------------------------------------------------------------
  // Animation loop and drawing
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

    if (this.#reveal.state === 'playing' && now - this.#reveal.start >= LOOK.revealSeconds * 1000) {
      this.#reveal.state = 'none';
    }

    this.#draw(now);

    const busy = lens.active || lens.strength > 0 || this.#reveal.state === 'playing';
    if (busy && this.#visible) this.#start();
  };

  #clear() {
    if (!this.#ctx || !this.#canvas) return;
    this.#ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.#ctx.globalCompositeOperation = 'source-over';
    this.#ctx.globalAlpha = 1;
    this.#ctx.clearRect(0, 0, this.#canvas.width, this.#canvas.height);
  }

  /** @param {number} [now] */
  #draw(now = performance.now()) {
    const ctx = this.#ctx;
    const canvas = this.#canvas;
    const print = this.#print;
    this.#clear();
    if (!ctx || !canvas || !print || !kit) return;

    const { width, height } = canvas;

    if (this.#reveal.state === 'covered') {
      ctx.drawImage(print, 0, 0);
      return;
    }

    if (this.#reveal.state === 'playing') {
      // Squeegee pull: the print is wiped off top to bottom behind a ragged edge.
      const progress = easeInOutCubic(Math.min(1, (now - this.#reveal.start) / (LOOK.revealSeconds * 1000)));
      const edgeHeight = kit.edge.height * this.#ratio;
      const edge = progress * (height + edgeHeight) - edgeHeight;
      ctx.drawImage(print, 0, 0);
      ctx.globalCompositeOperation = 'destination-out';
      if (edge > 0) ctx.fillRect(0, 0, width, edge);
      ctx.drawImage(kit.edge, 0, edge, width, edgeHeight);
      ctx.globalCompositeOperation = 'source-over';
      return;
    }

    const lens = this.#lens;
    if (lens.strength <= 0) return;

    // The print shows through a rough-edged opening that grows with the lens strength.
    const ratio = this.#ratio;
    const size = LOOK.radius * 2 * (0.35 + 0.65 * lens.strength) * ratio;
    const x = lens.x * ratio - size / 2;
    const y = lens.y * ratio - size / 2;

    ctx.globalAlpha = Math.min(1, lens.strength * 1.4);
    ctx.drawImage(kit.mask, x, y, size, size);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-in';
    ctx.drawImage(print, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
  }
}

// -----------------------------------------------------------------------------
// The print shop
// -----------------------------------------------------------------------------

/**
 * Prints one image: paper, grain, then each ink screen, sliced across frames.
 *
 * @param {HTMLImageElement} sample - CORS-enabled small copy of the image
 * @param {number} width - Display width (CSS px)
 * @param {number} height - Display height (CSS px)
 * @param {number} ratio - Backing pixels per CSS px
 * @param {number} seed - Per-image randomness (registration, roughness)
 * @returns {Promise<HTMLCanvasElement>}
 */
async function printImage(sample, width, height, ratio, seed) {
  kit ??= createPrintKit();
  const random = mulberry32(seed);

  // 1. Read the photo, cropped like `object-fit: cover`, at half display resolution.
  const pixels = readCover(sample, Math.max(8, Math.round(width / 2)), Math.max(8, Math.round(height / 2)));

  // 2. Paper with grain.
  const print = makeCanvas(Math.round(width * ratio), Math.round(height * ratio));
  const ctx = /** @type {CanvasRenderingContext2D} */ (print.getContext('2d'));
  ctx.fillStyle = LOOK.paper;
  ctx.fillRect(0, 0, print.width, print.height);
  ctx.globalCompositeOperation = 'multiply';
  ctx.globalAlpha = LOOK.grain * 4;
  ctx.fillStyle = /** @type {CanvasPattern} */ (ctx.createPattern(kit.grain, 'repeat'));
  ctx.fillRect(0, 0, print.width, print.height);
  ctx.globalAlpha = 1;

  // 3. Inks, one screen at a time, each on its own sheet (white = no ink) multiplied onto the paper.
  const sheet = makeCanvas(print.width, print.height);
  const sheetCtx = /** @type {CanvasRenderingContext2D} */ (sheet.getContext('2d'));

  for (const [inkIndex, ink] of LOOK.inks.entries()) {
    await nextFrame();

    sheetCtx.globalCompositeOperation = 'source-over';
    sheetCtx.fillStyle = '#fff';
    sheetCtx.fillRect(0, 0, sheet.width, sheet.height);
    sheetCtx.setTransform(ratio, 0, 0, ratio, 0, 0);

    const offsetX = (random() * 2 - 1) * LOOK.misregistration;
    const offsetY = (random() * 2 - 1) * LOOK.misregistration;
    screenInk(sheetCtx, pixels, width, height, ink, inkIndex, offsetX, offsetY, random);

    // Speckle: tiny spots where the ink didn't transfer.
    sheetCtx.setTransform(1, 0, 0, 1, 0, 0);
    sheetCtx.globalAlpha = 1;
    sheetCtx.fillStyle = /** @type {CanvasPattern} */ (sheetCtx.createPattern(kit.speckle, 'repeat'));
    sheetCtx.translate(random() * 128, random() * 128);
    sheetCtx.fillRect(-128, -128, sheet.width + 256, sheet.height + 256);
    sheetCtx.setTransform(1, 0, 0, 1, 0, 0);

    ctx.globalCompositeOperation = 'multiply';
    ctx.drawImage(sheet, 0, 0);
  }

  ctx.globalCompositeOperation = 'source-over';
  return print;
}

/**
 * Draws one ink's halftone screen: a rotated grid of rough dots, each sized by
 * how much of this ink the photo needs at that spot.
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {{ data: Uint8ClampedArray, width: number, height: number }} pixels
 * @param {number} width
 * @param {number} height
 * @param {{ channel: string, color: string, angle: number }} ink
 * @param {number} inkIndex
 * @param {number} offsetX
 * @param {number} offsetY
 * @param {() => number} random
 */
function screenInk(ctx, pixels, width, height, ink, inkIndex, offsetX, offsetY, random) {
  if (!kit) return;
  const stamps = kit.stamps[inkIndex] ?? [];
  if (!stamps.length) return;

  const cell = LOOK.cell;
  const angle = (ink.angle * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);

  // Bounds of the image in the rotated screen's coordinates.
  const corners = [
    [0, 0],
    [width, 0],
    [0, height],
    [width, height],
  ].map(([x = 0, y = 0]) => [x * cos + y * sin, -x * sin + y * cos]);
  const us = corners.map((c) => c[0] ?? 0);
  const vs = corners.map((c) => c[1] ?? 0);
  const uStart = Math.floor(Math.min(...us) / cell) - 1;
  const uEnd = Math.ceil(Math.max(...us) / cell) + 1;
  const vStart = Math.floor(Math.min(...vs) / cell) - 1;
  const vEnd = Math.ceil(Math.max(...vs) / cell) + 1;

  const maxRadius = cell * 0.5 * LOOK.dotGain;
  const blotch = valueNoise(random, width, height, 90);

  for (let v = vStart; v <= vEnd; v++) {
    for (let u = uStart; u <= uEnd; u++) {
      // Lattice point back in image space, with a touch of hand-made wobble.
      const ux = u * cell + (random() - 0.5) * cell * 0.18;
      const vy = v * cell + (random() - 0.5) * cell * 0.18;
      const x = ux * cos - vy * sin;
      const y = ux * sin + vy * cos;
      if (x < -cell || y < -cell || x > width + cell || y > height + cell) continue;

      const amount = inkAmount(pixels, x, y, width, height, ink.channel);
      if (amount < 0.035) continue;

      // Area-true dot size, with uneven ink: some dots fat, some starved.
      const coverage = 1 + (blotch(x, y) - 0.5) * 2 * LOOK.blotchiness;
      const radius = maxRadius * Math.sqrt(amount) * coverage * (0.88 + random() * 0.24);
      if (radius < 0.35) continue;

      ctx.globalAlpha = 0.78 + random() * 0.22;
      const stamp = stamps[Math.floor(random() * stamps.length)] ?? stamps[0];
      if (!stamp) continue;
      const size = radius * 2;
      ctx.drawImage(stamp, x + offsetX - radius, y + offsetY - radius, size, size);
    }
  }
  ctx.globalAlpha = 1;
}

/**
 * How much of one ink (0–1) the photo needs at a point (simple CMYK separation).
 *
 * @param {{ data: Uint8ClampedArray, width: number, height: number }} pixels
 * @param {number} x
 * @param {number} y
 * @param {number} width
 * @param {number} height
 * @param {string} channel
 */
function inkAmount(pixels, x, y, width, height, channel) {
  const px = Math.min(pixels.width - 1, Math.max(0, Math.floor((x / width) * pixels.width)));
  const py = Math.min(pixels.height - 1, Math.max(0, Math.floor((y / height) * pixels.height)));
  const index = (py * pixels.width + px) * 4;
  const r = (pixels.data[index] ?? 255) / 255;
  const g = (pixels.data[index + 1] ?? 255) / 255;
  const b = (pixels.data[index + 2] ?? 255) / 255;

  // Grey component replacement, the print-shop way: black only takes over in the
  // shadows, so midtones are built from coloured dots (and rosettes), not black ones.
  const c = 1 - r;
  const m = 1 - g;
  const yellow = 1 - b;
  const grey = Math.min(c, m, yellow);
  const k = grey <= LOOK.blackStart ? 0 : ((grey - LOOK.blackStart) / (1 - LOOK.blackStart)) * grey;
  if (channel === 'k') return k;
  const value = channel === 'c' ? c : channel === 'm' ? m : yellow;
  return Math.max(0, value - k);
}

/**
 * Reads the image's pixels, cropped like `object-fit: cover` to the display ratio.
 *
 * @param {HTMLImageElement} image
 * @param {number} width
 * @param {number} height
 */
function readCover(image, width, height) {
  const boxRatio = width / height;
  const imageRatio = image.naturalWidth / image.naturalHeight;
  let sx = 0;
  let sy = 0;
  let sw = image.naturalWidth;
  let sh = image.naturalHeight;
  if (imageRatio > boxRatio) {
    sw = sh * boxRatio;
    sx = (image.naturalWidth - sw) / 2;
  } else {
    sh = sw / boxRatio;
    sy = (image.naturalHeight - sh) / 2;
  }

  const canvas = makeCanvas(width, height);
  const ctx = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d', { willReadFrequently: true }));
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, sx, sy, sw, sh, 0, 0, width, height);
  // Throws on a tainted canvas (no CORS); the caller falls back to the plain image.
  return { data: ctx.getImageData(0, 0, width, height).data, width, height };
}

/**
 * Generates the shared materials once: rough dot stamps for each ink, paper
 * grain, ink speckle, the lens mask and the squeegee edge.
 */
function createPrintKit() {
  const random = mulberry32(20261215);

  // Rough dots: a wobbly outline plus a few nicks, so no two look machine-made.
  const stamps = LOOK.inks.map((ink) =>
    Array.from({ length: 8 }, () => {
      const size = 48;
      const canvas = makeCanvas(size, size);
      const ctx = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
      ctx.fillStyle = ink.color;
      ctx.beginPath();
      const points = 18;
      const phase = random() * Math.PI * 2;
      for (let i = 0; i <= points; i++) {
        const t = (i / points) * Math.PI * 2;
        const wobble = 1 - LOOK.roughness * (0.5 * Math.sin(t * 3 + phase) * 0.5 + random() * 0.6);
        const r = (size / 2 - 1) * wobble;
        const px = size / 2 + Math.cos(t) * r;
        const py = size / 2 + Math.sin(t) * r;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
      // Little bleed specks around the edge.
      for (let i = 0; i < 4; i++) {
        const t = random() * Math.PI * 2;
        const r = size / 2 - 2 + random() * 2;
        ctx.beginPath();
        ctx.arc(size / 2 + Math.cos(t) * r, size / 2 + Math.sin(t) * r, 0.8 + random() * 1.6, 0, Math.PI * 2);
        ctx.fill();
      }
      return canvas;
    })
  );

  // Paper grain: soft grey noise, multiplied onto the paper.
  const grain = makeCanvas(160, 160);
  const grainCtx = /** @type {CanvasRenderingContext2D} */ (grain.getContext('2d'));
  const grainData = grainCtx.createImageData(160, 160);
  for (let i = 0; i < grainData.data.length; i += 4) {
    const value = 255 - Math.floor(random() * random() * 120);
    grainData.data[i] = value;
    grainData.data[i + 1] = value;
    grainData.data[i + 2] = value - 4;
    grainData.data[i + 3] = 255;
  }
  grainCtx.putImageData(grainData, 0, 0);

  // Speckle: scattered white specks laid over each ink sheet (white = no ink there).
  const speckle = makeCanvas(128, 128);
  const speckleCtx = /** @type {CanvasRenderingContext2D} */ (speckle.getContext('2d'));
  speckleCtx.fillStyle = '#fff';
  const specks = Math.round(128 * 128 * LOOK.speckle * 0.012);
  for (let i = 0; i < specks; i++) {
    speckleCtx.globalAlpha = 0.5 + random() * 0.5;
    speckleCtx.beginPath();
    speckleCtx.arc(random() * 128, random() * 128, 0.4 + random() * 1.1, 0, Math.PI * 2);
    speckleCtx.fill();
  }
  speckleCtx.globalAlpha = 1;

  // Lens mask: a solid blob whose edge breaks up into ink spatter, not a soft blur.
  const maskSize = 256;
  const mask = makeCanvas(maskSize, maskSize);
  const maskCtx = /** @type {CanvasRenderingContext2D} */ (mask.getContext('2d'));
  const center = maskSize / 2;
  maskCtx.fillStyle = '#000';
  maskCtx.beginPath();
  for (let i = 0; i <= 40; i++) {
    const t = (i / 40) * Math.PI * 2;
    const r = center * (0.62 + random() * 0.1);
    if (i === 0) maskCtx.moveTo(center + Math.cos(t) * r, center + Math.sin(t) * r);
    else maskCtx.lineTo(center + Math.cos(t) * r, center + Math.sin(t) * r);
  }
  maskCtx.fill();
  for (let i = 0; i < 900; i++) {
    const t = random() * Math.PI * 2;
    const r = center * (0.6 + Math.pow(random(), 1.6) * 0.38);
    const dot = (1 - (r / center - 0.6) / 0.38) * 5 + 0.6;
    maskCtx.beginPath();
    maskCtx.arc(center + Math.cos(t) * r, center + Math.sin(t) * r, dot, 0, Math.PI * 2);
    maskCtx.fill();
  }

  // Squeegee edge: a strip that's solid on top and breaks into drag marks below.
  const edge = makeCanvas(512, 40);
  const edgeCtx = /** @type {CanvasRenderingContext2D} */ (edge.getContext('2d'));
  edgeCtx.fillStyle = '#000';
  for (let x = 0; x < 512; x += 2) {
    const depth = 10 + random() * 26;
    edgeCtx.globalAlpha = 0.6 + random() * 0.4;
    edgeCtx.fillRect(x, 0, 2 + random() * 2, depth);
  }
  edgeCtx.globalAlpha = 1;

  return { stamps, grain, speckle, mask, edge };
}

/**
 * Smooth random field (0–1) with features about `scale` px wide, for uneven ink.
 *
 * @param {() => number} random
 * @param {number} width
 * @param {number} height
 * @param {number} scale
 * @returns {(x: number, y: number) => number}
 */
function valueNoise(random, width, height, scale) {
  const columns = Math.ceil(width / scale) + 2;
  const rows = Math.ceil(height / scale) + 2;
  const grid = Array.from({ length: columns * rows }, () => random());
  const at = (/** @type {number} */ cx, /** @type {number} */ cy) => grid[cy * columns + cx] ?? 0.5;
  return (x, y) => {
    const gx = Math.max(0, x) / scale;
    const gy = Math.max(0, y) / scale;
    const x0 = Math.min(columns - 2, Math.floor(gx));
    const y0 = Math.min(rows - 2, Math.floor(gy));
    const tx = smooth(gx - x0);
    const ty = smooth(gy - y0);
    const top = at(x0, y0) * (1 - tx) + at(x0 + 1, y0) * tx;
    const bottom = at(x0, y0 + 1) * (1 - tx) + at(x0 + 1, y0 + 1) * tx;
    return top * (1 - ty) + bottom * ty;
  };
}

/** @param {number} t */
function smooth(t) {
  return t * t * (3 - 2 * t);
}

/**
 * @param {number} width
 * @param {number} height
 */
function makeCanvas(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, width);
  canvas.height = Math.max(1, height);
  return canvas;
}

/** Waits a frame, so printing an image never blocks scrolling. */
function nextFrame() {
  return new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
}

/**
 * Small seeded random generator, so each print is stable while you look at it.
 *
 * @param {number} seed
 */
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** @param {number} t */
function easeInOutCubic(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

if (!customElements.get('halftone-image')) {
  customElements.define('halftone-image', HalftoneImage);
}
