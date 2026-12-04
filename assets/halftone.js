/**
 * GoodLooking halftone: a raw screen-print patch over the site's images.
 * ===========================================================================
 *
 * WHAT IT LOOKS LIKE
 * A rectangular patch with a rough, inky border shows the image underneath
 * printed as a coarse halftone: ONE solid ink on paper. Tone comes only from
 * dot size (big dots = dark, small = light, none = paper). The dot screen is
 * rotated 45°, dots have noisy edges and slightly random sizes, small dots
 * break up or drop out, dark areas merge into each other (ink spread), large
 * soft noise makes some areas print patchier (uneven squeegee pressure), and
 * a paper/fabric grain is multiplied over everything. No anti-aliasing: the
 * edges are deliberately crunchy. It redraws in steps (~11 fps) with a small
 * "boil", like stop-motion, instead of smooth 60 fps.
 *
 * HOW IT BEHAVES
 * - Desktop (hover + fine pointer): the patch follows the mouse over images.
 * - Touch (no hover): every ~1–1.5 s the patch jumps to a random spot on a
 *   random image that's on screen; tapping an image moves it to the tap. It
 *   never blocks scrolling (listeners are passive, nothing is prevented).
 * - prefers-reduced-motion: nothing runs; the plain images show.
 *
 * HOW IT WORKS
 * 1. Every studio image is wrapped in <halftone-image data-sample-src="…">
 *    (snippets/studio-image.liquid). The <img> stays in the HTML for SEO,
 *    accessibility and the no-JS fallback; the wrapper only registers it.
 * 2. ONE WebGL canvas is fixed over the viewport (pointer-events: none). Each
 *    step it is cleared and, if the patch sits on a visible image, a
 *    full-screen triangle is drawn with the scissor test limited to the patch,
 *    so the fragment shader only runs inside the patch.
 * 3. The shader maps each pixel to the 45° dot lattice, samples the image's
 *    luminance at the centres of the nearest 3×3 dots (so big dots can grow
 *    into each other), turns that into dot radii, adds noise, and combines the
 *    dots with a smooth union (ink spread). Hard threshold: ink or paper.
 * 4. Textures load lazily (first hover, or when visible on touch) from the
 *    Shopify CDN with crossOrigin = "anonymous". An image that can't be read
 *    is skipped; the rest keep working.
 * 5. Rendering stops whenever the patch is hidden or its image is off screen,
 *    and while the tab is hidden. Phones render at a lower resolution.
 *
 * SETTINGS come from Theme settings → Halftone, passed in as JSON
 * (#halftone-config, written in layout/theme.liquid): on/off, ink colour,
 * paper colour, dot spacing, roughness, patch size, mobile jump interval.
 */

const DEFAULTS = {
  ink: '#1b1b1b',
  paper: '#f3eee4',
  spacing: 10, // px between dot centres
  roughness: 0.6, // 0–1
  patchSize: 280, // px, side of the patch
  jumpInterval: 1.2, // seconds between jumps on touch screens
};

/** Stop-motion frame rate. */
const FPS = 11;

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const canHover = matchMedia('(hover: hover) and (pointer: fine)');

// -----------------------------------------------------------------------------
// Shaders
// -----------------------------------------------------------------------------

const VERTEX_SHADER = `
attribute vec2 a_position;
void main() {
  gl_Position = vec4(a_position, 0.0, 1.0);
}
`;

const FRAGMENT_SHADER = `
precision highp float;

uniform sampler2D u_tex;
uniform vec2 u_res;      // canvas size (backing px)
uniform vec4 u_img;      // image box: x, y (top-left), width, height (backing px)
uniform vec4 u_crop;     // texture uv = u_crop.xy + local * u_crop.zw (object-fit: cover)
uniform vec4 u_patch;    // patch centre x, y and half width, half height (backing px)
uniform float u_cell;    // dot spacing (backing px)
uniform float u_rough;   // roughness 0–1
uniform float u_step;    // stop-motion frame number (drives the "boil")
uniform vec3 u_ink;
uniform vec3 u_paper;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1.0, 0.0)), u.x),
             mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), u.x), u.y);
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 3; i++) {
    v += a * vnoise(p);
    p *= 2.07;
    a *= 0.5;
  }
  return v;
}

// Smooth union of two signed distances: dots that get close melt together (ink spread).
float smin(float a, float b, float k) {
  float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
  return mix(b, a, h) - k * h * (1.0 - h);
}

// Image darkness (0 = paper, 1 = full ink) at a canvas pixel. Transparent = paper.
float darknessAt(vec2 px) {
  vec2 local = clamp((px - u_img.xy) / u_img.zw, 0.0, 1.0);
  vec4 c = texture2D(u_tex, u_crop.xy + local * u_crop.zw);
  float lum = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
  return 1.0 - mix(1.0, lum, c.a);
}

void main() {
  vec2 p = vec2(gl_FragCoord.x, u_res.y - gl_FragCoord.y);

  // Only on the image itself.
  if (p.x < u_img.x || p.y < u_img.y || p.x > u_img.x + u_img.z || p.y > u_img.y + u_img.w) discard;

  // Rough, inky patch border: a noisy edge with a little spatter just outside it.
  vec2 d = abs(p - u_patch.xy) / u_patch.zw;
  float box = max(d.x, d.y);
  float edge = 0.94 + (fbm(p * 0.035 + u_step * 0.31) - 0.5) * 0.22 * (0.4 + u_rough);
  if (box > edge) {
    // Ink flecks just past the edge: soft noise blobs, not square pixels.
    float fleck = vnoise(p * 0.55 + u_step * 3.1);
    if (box > edge + 0.06 || fleck < 0.72) discard;
  }

  // 45° halftone screen.
  const float C = 0.70710678;
  mat2 toScreen = mat2(C, C, -C, C);   // lattice → canvas
  mat2 toLattice = mat2(C, -C, C, C);  // canvas → lattice
  vec2 q = (toLattice * p) / u_cell;
  vec2 id = floor(q);

  float sd = 1e5;
  float k = u_cell * (0.06 + 0.18 * u_rough); // how readily neighbouring dots merge

  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 cid = id + vec2(float(i), float(j));
      vec2 centre = toScreen * ((cid + 0.5) * u_cell);

      // Uneven squeegee pressure: large, soft patches print lighter.
      float pressure = mix(1.0, 0.45 + 1.0 * vnoise(centre / (u_cell * 14.0) + 7.3), u_rough);
      float dark = clamp(darknessAt(centre) * pressure, 0.0, 1.0);

      // Area-true dot size + a little random size variation that "boils" per frame.
      float jitter = hash12(cid + vec2(u_step * 1.7, u_step * 0.37)) - 0.5;
      float r = sqrt(dark) * u_cell * 0.6 * (1.0 + u_rough * 0.5 * jitter);

      // Small dots break up / drop out.
      if (r < u_cell * (0.07 + 0.13 * u_rough * hash12(cid * 1.31 + u_step))) continue;

      // Rough, noisy dot edge: a broad wobble plus a fine, gritty one.
      float wobble = (vnoise(p * (2.2 / u_cell) + u_step * 1.9) - 0.5) * u_cell * 0.42 * u_rough
                   + (vnoise(p * (7.0 / u_cell) - u_step * 2.3) - 0.5) * u_cell * 0.2 * u_rough;
      sd = smin(sd, length(p - centre) - r + wobble, k);
    }
  }

  // Hard threshold: solid ink or bare paper, no grey, no anti-aliasing.
  vec3 colour = sd < 0.0 ? u_ink : u_paper;

  // Paper / fabric grain, multiplied over ink and paper alike.
  float grain = 0.88 + 0.12 * hash12(floor(p));
  float weave = 0.97 + 0.03 * sin(p.x * 0.8) * sin(p.y * 0.8);
  colour *= mix(1.0, grain * weave, 0.55);

  gl_FragColor = vec4(colour, 1.0);
}
`;

// -----------------------------------------------------------------------------
// The renderer (one per page)
// -----------------------------------------------------------------------------

/**
 * @typedef {{
 *   element: HTMLElement,
 *   img: HTMLImageElement | null,
 *   texture: WebGLTexture | null,
 *   width: number,
 *   height: number,
 *   status: 'idle' | 'loading' | 'ready' | 'failed',
 *   visible: boolean,
 * }} Entry
 */

class HalftoneRenderer {
  /** @type {Map<HTMLElement, Entry>} */
  entries = new Map();

  settings = readSettings();

  /** @type {HTMLCanvasElement} */
  canvas;

  /** @type {WebGLRenderingContext} */
  gl;

  /** @type {Record<string, WebGLUniformLocation | null>} */
  uniforms = {};

  /** Where the patch is: an image plus an offset inside it (CSS px), so it moves with scrolling. */
  patch = { entry: /** @type {Entry | null} */ (null), x: 0, y: 0, shown: false };

  ratio = 1;
  step = 0;
  frame = 0;
  lastDraw = 0;
  drawnSomething = false;

  /** @type {number | undefined} */
  jumpTimer;

  /** @type {IntersectionObserver} */
  visibility;

  listeners = new AbortController();

  /**
   * @param {HTMLCanvasElement} canvas
   * @param {WebGLRenderingContext} gl
   */
  constructor(canvas, gl) {
    this.canvas = canvas;
    this.gl = gl;
    this.#setupGL();
    this.resize();

    const { signal } = this.listeners;
    window.addEventListener('resize', () => this.resize(), { signal, passive: true });
    document.addEventListener('visibilitychange', () => (document.hidden ? this.stop() : this.wake()), { signal });
    reducedMotion.addEventListener('change', () => reducedMotion.matches && this.destroy(), { signal });

    this.visibility = new IntersectionObserver((records) => {
      for (const record of records) {
        const entry = this.entries.get(/** @type {HTMLElement} */ (record.target));
        if (!entry) continue;
        entry.visible = record.isIntersecting;
        // On touch screens, get visible images ready to jump onto.
        if (entry.visible && !canHover.matches) this.#load(entry);
      }
    });

    if (canHover.matches) {
      document.addEventListener('pointermove', this.#onPointerMove, { signal, passive: true });
      window.addEventListener('scroll', this.#onScroll, { signal, passive: true });
    } else {
      document.addEventListener('click', this.#onTap, { signal, capture: true, passive: true });
      this.#scheduleJump();
    }
  }

  /** @param {HTMLElement} element */
  register(element) {
    if (this.entries.has(element)) return;
    this.entries.set(element, {
      element,
      img: element.querySelector('img'),
      texture: null,
      width: 0,
      height: 0,
      status: 'idle',
      visible: false,
    });
    this.visibility.observe(element);
  }

  /** @param {HTMLElement} element */
  unregister(element) {
    const entry = this.entries.get(element);
    if (!entry) return;
    this.visibility.unobserve(element);
    if (entry.texture) this.gl.deleteTexture(entry.texture);
    if (this.patch.entry === entry) this.#hide();
    this.entries.delete(element);
  }

  resize() {
    // Phones render coarser: cheaper, and the print is chunky anyway.
    const ratio = canHover.matches ? Math.min(window.devicePixelRatio || 1, 1.5) : 1;
    this.ratio = ratio;
    // clientWidth/Height = the visible viewport without scrollbars, same space as getBoundingClientRect().
    const { clientWidth, clientHeight } = document.documentElement;
    this.canvas.width = Math.round(clientWidth * ratio);
    this.canvas.height = Math.round(clientHeight * ratio);
    this.gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    this.wake();
  }

  destroy() {
    this.stop();
    clearTimeout(this.jumpTimer);
    this.listeners.abort();
    this.visibility.disconnect();
    for (const entry of this.entries.values()) if (entry.texture) this.gl.deleteTexture(entry.texture);
    this.canvas.remove();
    renderer = null;
  }

  // ---------------------------------------------------------------------------
  // Interaction
  // ---------------------------------------------------------------------------

  /** Desktop: the patch follows the mouse while it's over an image. @param {PointerEvent} event */
  #onPointerMove = (event) => {
    if (event.pointerType !== 'mouse' && event.pointerType !== 'pen') return;
    this.#placeAt(event.clientX, event.clientY);
  };

  /** Desktop: scrolling under a still mouse can bring a different image under it. */
  #onScroll = () => {
    if (this.lastPointer) this.#placeAt(this.lastPointer.x, this.lastPointer.y);
  };

  /** @type {{ x: number, y: number } | null} */
  lastPointer = null;

  /**
   * @param {number} clientX
   * @param {number} clientY
   */
  #placeAt(clientX, clientY) {
    this.lastPointer = { x: clientX, y: clientY };
    const target = document.elementFromPoint(clientX, clientY)?.closest('halftone-image');
    const entry = target instanceof HTMLElement ? this.entries.get(target) : undefined;
    if (!entry || entry.status === 'failed') return this.#hide();

    this.#load(entry);
    const rect = entry.element.getBoundingClientRect();
    this.patch = { entry, x: clientX - rect.left, y: clientY - rect.top, shown: true };
    this.wake();
  }

  /** Touch: a tap on an image moves the patch there (and restarts the jump timer). @param {MouseEvent} event */
  #onTap = (event) => {
    const target = event.target instanceof Element ? event.target.closest('halftone-image') : null;
    const entry = target instanceof HTMLElement ? this.entries.get(target) : undefined;
    if (!entry || entry.status === 'failed') return;
    this.#load(entry);
    const rect = entry.element.getBoundingClientRect();
    this.patch = { entry, x: event.clientX - rect.left, y: event.clientY - rect.top, shown: true };
    this.#scheduleJump();
    this.wake();
  };

  /** Touch: jump to a random spot on a random visible image, then schedule the next jump. */
  #scheduleJump() {
    clearTimeout(this.jumpTimer);
    const base = this.settings.jumpInterval * 1000;
    this.jumpTimer = window.setTimeout(() => {
      const candidates = [...this.entries.values()].filter((entry) => entry.visible && entry.status === 'ready');
      const entry = candidates[Math.floor(Math.random() * candidates.length)];
      if (entry && !document.hidden) {
        const rect = entry.element.getBoundingClientRect();
        this.patch = { entry, x: Math.random() * rect.width, y: Math.random() * rect.height, shown: true };
        this.wake();
      }
      this.#scheduleJump();
    }, base * (0.85 + Math.random() * 0.4));
  }

  #hide() {
    if (!this.patch.shown) return;
    this.patch = { entry: null, x: 0, y: 0, shown: false };
    this.wake();
  }

  // ---------------------------------------------------------------------------
  // Textures
  // ---------------------------------------------------------------------------

  /** @param {Entry} entry */
  #load(entry) {
    if (entry.status !== 'idle') return;
    const src = entry.element.dataset.sampleSrc;
    if (!src) {
      entry.status = 'failed';
      return;
    }
    entry.status = 'loading';

    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.decoding = 'async';
    image.addEventListener('load', () => {
      const gl = this.gl;
      const texture = gl.createTexture();
      try {
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      } catch {
        // Tainted (no CORS): skip this image, keep the rest working.
        gl.deleteTexture(texture);
        entry.status = 'failed';
        return;
      }
      entry.texture = texture;
      entry.width = image.naturalWidth;
      entry.height = image.naturalHeight;
      entry.status = 'ready';
      this.wake();
    });
    image.addEventListener('error', () => {
      entry.status = 'failed';
    });
    image.src = src;
  }

  // ---------------------------------------------------------------------------
  // Stop-motion loop
  // ---------------------------------------------------------------------------

  /** Starts the loop if there's something to draw (or a leftover patch to clear). */
  wake() {
    if (!this.frame && !document.hidden) this.frame = requestAnimationFrame(this.#tick);
  }

  stop() {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
  }

  /** @param {number} now */
  #tick = (now) => {
    this.frame = 0;
    const entry = this.patch.entry;
    const active = this.patch.shown && entry?.status === 'ready' && entry.visible;

    if (!active) {
      // Nothing to show: clear once and go to sleep until something wakes us.
      if (this.drawnSomething) this.#clear();
      return;
    }

    // Draw on a ~11 fps beat, not every display frame.
    if (now - this.lastDraw >= 1000 / FPS) {
      this.lastDraw = now;
      this.step = (this.step + 1) % 997;
      this.#draw(/** @type {Entry} */ (entry));
    }
    this.frame = requestAnimationFrame(this.#tick);
  };

  #clear() {
    const gl = this.gl;
    gl.disable(gl.SCISSOR_TEST);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    this.drawnSomething = false;
  }

  /** @param {Entry} entry */
  #draw(entry) {
    const gl = this.gl;
    const { settings, ratio, uniforms: u } = this;
    this.#clear();

    const rect = entry.element.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2 || !entry.texture) return;

    // Patch: never bigger than ~85% of the image it sits on (small images on phones).
    const size = Math.min(settings.patchSize, rect.width * 0.85, rect.height * 0.85);
    const cx = rect.left + this.patch.x;
    const cy = rect.top + this.patch.y;

    // object-fit: cover, so the dots line up with what the <img> shows.
    const boxRatio = rect.width / rect.height;
    const imageRatio = entry.width / entry.height || boxRatio;
    let crop = [0, 0, 1, 1];
    if (imageRatio > boxRatio) {
      const w = boxRatio / imageRatio;
      crop = [(1 - w) / 2, 0, w, 1];
    } else if (imageRatio < boxRatio) {
      const h = imageRatio / boxRatio;
      crop = [0, (1 - h) / 2, 1, h];
    }

    // Scissor to the patch (plus room for the ragged border) and the image.
    const pad = size * 0.08;
    const left = Math.max(rect.left, cx - size / 2 - pad);
    const top = Math.max(rect.top, cy - size / 2 - pad);
    const right = Math.min(rect.right, cx + size / 2 + pad);
    const bottom = Math.min(rect.bottom, cy + size / 2 + pad);
    if (right <= left || bottom <= top) return;

    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(
      Math.floor(left * ratio),
      Math.floor(this.canvas.height - bottom * ratio),
      Math.ceil((right - left) * ratio),
      Math.ceil((bottom - top) * ratio)
    );

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, entry.texture);
    gl.uniform1i(u.u_tex ?? null, 0);
    gl.uniform2f(u.u_res ?? null, this.canvas.width, this.canvas.height);
    gl.uniform4f(u.u_img ?? null, rect.left * ratio, rect.top * ratio, rect.width * ratio, rect.height * ratio);
    gl.uniform4f(u.u_crop ?? null, crop[0] ?? 0, crop[1] ?? 0, crop[2] ?? 1, crop[3] ?? 1);
    gl.uniform4f(u.u_patch ?? null, cx * ratio, cy * ratio, (size / 2) * ratio, (size / 2) * ratio);
    gl.uniform1f(u.u_cell ?? null, settings.spacing * ratio);
    gl.uniform1f(u.u_rough ?? null, settings.roughness);
    gl.uniform1f(u.u_step ?? null, this.step);
    gl.uniform3fv(u.u_ink ?? null, settings.inkRGB);
    gl.uniform3fv(u.u_paper ?? null, settings.paperRGB);

    gl.drawArrays(gl.TRIANGLES, 0, 3);
    this.drawnSomething = true;
  }

  #setupGL() {
    const gl = this.gl;
    const program = gl.createProgram();
    const vertex = compile(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
    const fragment = compile(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
    if (!program || !vertex || !fragment) throw new Error('halftone: shader setup failed');
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? 'link failed');
    gl.useProgram(program);

    // One triangle that covers the whole canvas; the scissor limits it to the patch.
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const position = gl.getAttribLocation(program, 'a_position');
    gl.enableVertexAttribArray(position);
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);

    for (const name of ['u_tex', 'u_res', 'u_img', 'u_crop', 'u_patch', 'u_cell', 'u_rough', 'u_step', 'u_ink', 'u_paper']) {
      this.uniforms[name] = gl.getUniformLocation(program, name);
    }
  }
}

/**
 * @param {WebGLRenderingContext} gl
 * @param {number} type
 * @param {string} source
 */
function compile(gl, type, source) {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    console.warn('halftone shader:', gl.getShaderInfoLog(shader));
    return null;
  }
  return shader;
}

/** Reads Theme settings → Halftone from the JSON the layout prints. */
function readSettings() {
  /** @type {Partial<typeof DEFAULTS>} */
  let raw = {};
  try {
    raw = JSON.parse(document.getElementById('halftone-config')?.textContent ?? '{}');
  } catch {
    raw = {};
  }
  const settings = { ...DEFAULTS, ...raw };
  return {
    ...settings,
    spacing: clamp(Number(settings.spacing) || DEFAULTS.spacing, 4, 40),
    roughness: clamp(Number(settings.roughness), 0, 1),
    patchSize: clamp(Number(settings.patchSize) || DEFAULTS.patchSize, 80, 800),
    jumpInterval: clamp(Number(settings.jumpInterval) || DEFAULTS.jumpInterval, 0.4, 5),
    inkRGB: hexToRGB(settings.ink, DEFAULTS.ink),
    paperRGB: hexToRGB(settings.paper, DEFAULTS.paper),
  };
}

/**
 * @param {string} hex
 * @param {string} fallback
 * @returns {[number, number, number]}
 */
function hexToRGB(hex, fallback) {
  const match = /^#?([0-9a-f]{6})$/i.exec(String(hex).trim()) ?? /^#?([0-9a-f]{6})$/i.exec(fallback);
  const value = Number.parseInt(match?.[1] ?? '000000', 16);
  return [((value >> 16) & 255) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255];
}

/**
 * @param {number} value
 * @param {number} min
 * @param {number} max
 */
function clamp(value, min, max) {
  return Math.min(Math.max(Number.isFinite(value) ? value : min, min), max);
}

// -----------------------------------------------------------------------------
// Boot: one renderer, created by the first <halftone-image> on the page
// -----------------------------------------------------------------------------

/** @type {HalftoneRenderer | null} */
let renderer = null;
let unavailable = false;

function getRenderer() {
  if (renderer || unavailable || reducedMotion.matches) return renderer;
  const canvas = document.createElement('canvas');
  canvas.className = 'halftone-layer';
  canvas.setAttribute('aria-hidden', 'true');
  const gl = canvas.getContext('webgl', { alpha: true, antialias: false, premultipliedAlpha: false });
  if (!gl) {
    unavailable = true; // no WebGL: plain images
    return null;
  }
  document.body.append(canvas);
  try {
    renderer = new HalftoneRenderer(canvas, gl);
  } catch (error) {
    console.warn(error);
    canvas.remove();
    unavailable = true;
  }
  return renderer;
}

/** Marks an image for the halftone patch. The <img> inside stays untouched. */
class HalftoneImage extends HTMLElement {
  connectedCallback() {
    getRenderer()?.register(this);
  }

  disconnectedCallback() {
    renderer?.unregister(this);
  }
}

if (!customElements.get('halftone-image')) {
  customElements.define('halftone-image', HalftoneImage);
}
