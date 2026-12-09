/**
 * <halftone-image>: GoodLooking's signature effect, a screen-print window.
 *
 * Wraps a normal <img> (which always stays in the HTML for SEO, accessibility
 * and as the no-JS fallback) and adds a <canvas> on top. Around the pointer, a
 * rectangular "screen" (LOOK.windowWidth × windowHeight) shows the same picture, same size and place, printed out of
 * halftone dots the way it could be screen-printed:
 *
 * - Max 4 inks per image: its 4 main colours are separated out (k-means), like
 *   spot colours on a screen-print job. White is the paper, never an ink.
 * - Each dot uses the nearest of those inks, sized by how much of that ink the
 *   spot needs (a light pink spot = a small red dot), so the dots match what's
 *   under them. Where the image is white, no ink: the paper stays white.
 * - Transparent PNGs are laid on white paper first, so they never print black.
 * - Raw, imperfect dots (fixed in place, derived from position, never time):
 *   round but uneven dots, small dots dropping out, softly patchy coverage.
 * - Touch screens (no hover) also get a SCROLL-LINKED REVEAL: an image coming
 *   up from the bottom of the screen starts as a coarse print (big dots on
 *   every 3rd point of the screen), the dots shrink and new ones fill in
 *   between (every 2nd point, then every point; no dot ever moves), and the
 *   print lifts off into the photo as its centre reaches the middle. It follows the scroll, so
 *   scrolling back down prints it again.
 * - The dot screen is anchored to the image; the window has crisp square edges.
 * - Mouse/pen: on hover. Touch screens get the scroll reveal below instead
 *   (no tap square: a finger starting to scroll would open it by accident).
 * - prefers-reduced-motion: nothing runs; the plain image is shown.
 *
 * Pixels are read straight from the <img> on screen (loaded with
 * crossorigin="anonymous"; Shopify's image server allows it), so there's no
 * second download, and animated GIFs are re-read so the dots follow their
 * frames (browsers only give canvas a GIF's first frame, so GIFs are decoded
 * with ImageDecoder, or by GifFrames at the bottom of this file where the
 * browser has no ImageDecoder, e.g. Safari on iPhone, and their frames played
 * in the square). Fallback: a
 * separate CORS copy (data-sample-src). If neither can be
 * read, the plain image simply stays.
 *
 * Videos (snippets/studio-video.liquid) work the same way: the <video> takes the
 * <img>'s place and the dots follow the frame that's playing (re-read ~8 times
 * a second while the square or the phone reveal is showing). If the video host
 * doesn't allow reading frames, the plain video stays.
 */

/** The look. Change it here; it applies to every image on the site. */
const LOOK = {
  inks: 4, // max ink colours per image, like a 4-colour screen-print job
  cell: 4.5, // px between dot centres (tight, like a real printed photo)
  angle: 45, // screen angle in degrees
  // The hover window around the pointer (mouse/pen), in px. Same values = a square.
  windowWidth: 170, // px wide
  windowHeight: 180, // px tall
  paper: '#ffffff', // paper = the image's white
  paperThreshold: 232, // pixels lighter than this on every channel count as paper (no ink)
  dotGain: 1.3, // >1 lets dark dots touch and merge, like ink spreading on paper
  wobble: 0.2, // stable size/position variation per dot (0 = machine-perfect)
  roughness: 0.12, // how out-of-round each dot is (0 = perfect circles); kept low so dots read round
  dropout: 0.5, // chance that a small dot doesn't print at all
  pressure: 0.45, // uneven squeegee pressure: how much lighter some soft patches print
  revealCoarseUntil: [0.25, 0.5], // phone reveal: every 3rd dot until 25% of the way, every 2nd until 50%
  revealSteps: 14, // the scroll reveal redraws in this many steps (cheaper, slightly print-like)
  revealExtraLast: 2, // extra in-between layers inside the very last step, so the print doesn't jump to the photo
  revealDoneAt: 0.6, // phone reveal: the photo is fully clear once the image's centre is 60% down the screen (before the middle)
  revealDoneAtEnd: 0.7, // ...or 70% down for media the page can't scroll that far (the last ones): they clear sooner

};

/** Touch screens (no hover) get the scroll reveal instead of the hover square. */
const canHover = matchMedia('(hover: hover) and (pointer: fine)');

/**
 * The phone layout (same breakpoint as the theme's CSS). Phone-sized screens get the
 * scroll reveal even with a mouse, e.g. the theme editor's phone preview on a computer.
 */
const phoneLayout = matchMedia('(max-width: 749px)');

// Every imperfection below is derived from the dot's position on the image, never from
// time, so the print is still: moving the pointer only reveals more of the same print.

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
  /** The picture on screen: an <img>, or a <video> (studio-video). @type {HTMLImageElement | HTMLVideoElement | null} */
  #img = null;

  /** Set while the element is on (or near) the screen (phones; see #setUpReveal). */
  #onScreen = false;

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

  // Touch reveal: linked = this image follows the scroll; level 0 = coarse print, 1 = photo.
  #reveal = { linked: false, level: 1 };

  /** Watches for the image coming near the screen, to start/stop following the scroll. */
  /** @type {IntersectionObserver | null} */
  #near = null;

  /** @type {AbortController | null} */
  #scrollListeners = null;

  #scrollFrame = 0;

  connectedCallback() {
    if (reducedMotion.matches) return;

    this.#img = this.querySelector('img, video');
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

    // The MOBILE version (scroll reveal) for touch screens AND phone-sized screens, except
    // the home gallery's FIRST image: it shows the plain photo straight away (decided
    // Dec 9, 2026). With a mouse, the hover window works too once an image is revealed.
    const mobile = !canHover.matches || phoneLayout.matches;
    if (mobile && !this.#isFirstGalleryImage) this.#setUpReveal();
  }

  /** The first image (or video) of the home gallery (sections/work-collage). */
  get #isFirstGalleryImage() {
    const item = this.closest('.gallery-item');
    return Boolean(item && item.parentElement?.closest('.off-gallery__list') && !item.previousElementSibling);
  }

  /**
   * Touch screens: while the image is near the screen, follow the scroll and set how far
   * it has resolved from print to photo.
   */
  #setUpReveal() {
    this.#reveal.linked = true;
    this.#near = new IntersectionObserver(
      ([entry]) => {
        if (!entry) return;
        this.#onScreen = entry.isIntersecting;
        if (entry.isIntersecting) {
          this.#loadSample();
          this.#followScroll();
        } else {
          this.#scrollListeners?.abort();
          this.#scrollListeners = null;
        }
      },
      { rootMargin: '200px 0px' }
    );
    this.#near.observe(this);
  }

  #followScroll() {
    if (this.#scrollListeners) return;
    this.#scrollListeners = new AbortController();
    const { signal } = this.#scrollListeners;
    window.addEventListener('scroll', this.#onScroll, { signal, passive: true });
    window.addEventListener('resize', this.#onScroll, { signal, passive: true });
    this.#updateLevel();
  }

  #onScroll = () => {
    if (!this.#scrollFrame) {
      this.#scrollFrame = requestAnimationFrame(() => {
        this.#scrollFrame = 0;
        this.#updateLevel();
      });
    }
  };

  /**
   * 0 while the image's centre is at the bottom edge of the screen, 1 once it reaches the
   * "done" line (LOOK.revealDoneAt, a bit below the middle, so an image sitting in the
   * middle of the screen is always clear). Media near the end of the page, whose centre
   * can't scroll up that far, use a lower line (LOOK.revealDoneAtEnd) and always clear
   * just before the page bottoms out. Stepped, and only redrawn when the step changes.
   *
   * @param {boolean} [force] - redraw even if the step didn't change (e.g. pixels just arrived)
   */
  #updateLevel(force = false) {
    const rect = this.getBoundingClientRect();
    // The visible height right now (phones: changes as the address bar shows/hides).
    const viewport = window.visualViewport?.height || window.innerHeight || 1;
    const centre = rect.top + rect.height / 2;

    // Where the centre must get to (px from the top of the screen) for the photo to be clear.
    let doneY = viewport * LOOK.revealDoneAt;
    // How high the centre can still go: the page may end first (the last images).
    const root = document.documentElement;
    const scrollLeft = Math.max(0, root.scrollHeight - window.innerHeight - window.scrollY);
    const highestCentre = centre - scrollLeft;
    if (highestCentre > doneY - viewport * 0.02) {
      // Can't reach the normal line: clear at the lower one, and always a little before the
      // page bottoms out.
      doneY = Math.max(viewport * LOOK.revealDoneAtEnd, highestCentre + viewport * 0.05);
      // Never below the screen (that would keep the print on for good).
      doneY = Math.min(doneY, viewport * 0.9);
    }
    const travel = Math.max(1, viewport - doneY);
    // Media whose centre can never come up past the cap: just show the plain photo.
    const unreachable = highestCentre >= viewport * 0.9;
    const raw = unreachable ? 1 : Math.min(1, Math.max(0, (viewport - centre) / travel));
    const steps = LOOK.revealSteps;
    let level = Math.round(raw * steps) / steps;
    // The last step (faint print → photo) is split into finer layers, so the print
    // fades out gently instead of jumping straight to the photo.
    const lastPrint = (steps - 1) / steps;
    if (raw > lastPrint && raw < 1) {
      const parts = LOOK.revealExtraLast + 1;
      level = lastPrint + Math.round((raw - lastPrint) * steps * parts) / (steps * parts);
    }
    if (level === this.#reveal.level && !force) return;
    this.#reveal.level = level;
    if (this.#gif) this.#readGifFrame();
    else if (this.#video) this.#readPixels();
    if (this.#pixels) this.#draw();
    // A video keeps moving under the print: keep the dots following it while it prints.
    if (this.#video && level < 1) this.#start();
  }

  disconnectedCallback() {
    this.#near?.disconnect();
    this.#near = null;
    this.#scrollListeners?.abort();
    this.#scrollListeners = null;
    cancelAnimationFrame(this.#scrollFrame);
    this.#scrollFrame = 0;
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

  /** The <video>, when this wraps one (studio-video) instead of an image. */
  get #video() {
    return this.#img instanceof HTMLVideoElement ? this.#img : null;
  }

  /** Loads the pixel source the first time someone actually points at the image. */
  #loadSample() {
    if (this.#sample) return;

    // Video: read the frame that's playing, straight from the <video> on screen.
    const video = this.#video;
    if (video) {
      this.#sample = video;
      const ready = () => {
        this.#readRefused = false;
        this.#readPixels();
        // The video host doesn't allow reading frames: keep the plain video.
        if (this.#readRefused) return this.#fail();
        if (this.#reveal.linked) this.#updateLevel(true);
        this.#start();
      };
      // HAVE_CURRENT_DATA: a frame is there to read.
      if (video.readyState >= 2) return ready();
      video.addEventListener('loadeddata', ready, { once: true });
      // Until then, print the video's preview image (data-sample-src). Phones may never
      // play the video (e.g. iPhone Low Power Mode): the reveal still prints its picture.
      this.#printPosterWhileWaiting(video);
      return;
    }

    // Animated GIF: browsers only hand canvas code a GIF's FIRST frame (often blank), so
    // decode its frames ourselves and play them in the square (ImageDecoder).
    const gifSrc = this.#img?.currentSrc || this.#img?.src || '';
    if (/\.gif(\?|$)/i.test(gifSrc) && !this.#gifFailed) {
      this.#sample = this.#img;
      this.#gifPending = true;
      this.#setUpGif(gifSrc).catch(() => {
        // No luck (old browser quirk, network): fall back to reading the image as a still.
        this.#gifFailed = true;
        this.#gifPending = false;
        this.#gif = null;
        this.#sample = null;
        this.#loadSample();
      });
      return;
    }

    // Preferred: read the pixels straight from the <img> on screen (it's loaded with
    // crossorigin="anonymous"). No second download (Shopify doesn't resize GIFs, so a
    // "small copy" of a GIF is the whole file again), and for animated GIFs the dots can
    // follow the frame that's actually showing.
    const img = this.#img;
    if (img && img.crossOrigin === 'anonymous') {
      this.#sample = img;
      const ready = () => {
        this.#readPixels();
        // The browser refused to share the pixels (image host stopped allowing it): use
        // the copy. (No pixels just because the size isn't known yet is fine: #measure
        // reads them as soon as the image has a size.)
        if (this.#readRefused) return this.#loadCopy();
        if (this.#reveal.linked) this.#updateLevel(true);
        this.#start();
      };
      if (img.complete && img.naturalWidth) ready();
      else img.addEventListener('load', ready, { once: true });
      return;
    }
    this.#loadCopy();
  }

  /**
   * Prints a video's preview image (data-sample-src) until the video has a frame to read.
   *
   * @param {HTMLVideoElement} video
   */
  #printPosterWhileWaiting(video) {
    const src = this.dataset.sampleSrc;
    if (!src) return;
    const poster = new Image();
    poster.crossOrigin = 'anonymous';
    poster.decoding = 'async';
    poster.addEventListener('load', () => {
      // The video got there first: its frames win.
      if (video.readyState >= 2 && this.#pixels) return;
      this.#readFrom(poster, poster.naturalWidth, poster.naturalHeight);
      if (this.#reveal.linked) this.#updateLevel(true);
      this.#start();
    });
    poster.src = src;
  }

  /** Fallback: a separate CORS-enabled copy of the image (data-sample-src). */
  #loadCopy() {
    const src = this.dataset.sampleSrc;
    if (!src) return this.#fail();

    const sample = new Image();
    sample.crossOrigin = 'anonymous';
    sample.decoding = 'async';
    sample.addEventListener('load', () => {
      this.#readPixels();
      if (this.#reveal.linked) this.#updateLevel(true);
      this.#start();
    });
    sample.addEventListener('error', () => this.#fail());
    sample.src = src;
    this.#sample = sample;
  }

  /** The canvas can't read the pixels (CORS) or the sample failed: keep the plain image. */
  #fail() {
    this.#reveal = { linked: false, level: 1 };
    this.#scrollListeners?.abort();
    this.#scrollListeners = null;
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
    if (this.#gif) {
      this.#readGifFrame(true);
    } else if (this.#video ? this.#sample && this.#video.readyState >= 2 : this.#sample?.complete) {
      this.#readPixels();
      if (this.#reveal.linked) this.#updateLevel(true);
      if (this.#lens.active) this.#start();
    }
  }

  /** Reads the sample at display size on white paper, cropped like `object-fit: cover`. */
  #readPixels() {
    // Animated GIFs are read frame by frame by the GIF player instead (see #readGifFrame).
    if (this.#gif || this.#gifPending) return;
    const sample = this.#sample;
    if (sample instanceof HTMLVideoElement) {
      if (sample.readyState < 2 || !sample.videoWidth) return;
      this.#readFrom(sample, sample.videoWidth, sample.videoHeight);
      return;
    }
    if (!sample?.naturalWidth) return;
    this.#readFrom(sample, sample.naturalWidth, sample.naturalHeight);
  }

  /**
   * Reads any drawable (image, decoded GIF frame) at display size on white paper, cropped
   * like `object-fit: cover`, and separates its inks.
   *
   * @param {CanvasImageSource} source
   * @param {number} naturalWidth
   * @param {number} naturalHeight
   */
  #readFrom(source, naturalWidth, naturalHeight) {
    if (!naturalWidth || !naturalHeight || !this.#width || !this.#height) return;

    const width = Math.round(this.#width);
    const height = Math.round(this.#height);
    // Cover-fit by scaling the WHOLE image into the box (like object-fit: cover), using only
    // its proportions. Don't crop with source pixel coordinates: for a responsive <img>
    // (srcset), naturalWidth is density-corrected while drawImage works in the file's real
    // pixels, and that mismatch shifted and scaled the dots off the picture.
    const scale = Math.max(width / naturalWidth, height / naturalHeight);
    const drawWidth = naturalWidth * scale;
    const drawHeight = naturalHeight * scale;
    const drawX = (width - drawWidth) / 2;
    const drawY = (height - drawHeight) / 2;

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;

    // Paper first: transparent areas of PNGs become white, never black.
    ctx.fillStyle = LOOK.paper;
    ctx.fillRect(0, 0, width, height);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, drawX, drawY, drawWidth, drawHeight);
    try {
      this.#pixels = { data: ctx.getImageData(0, 0, width, height).data, width, height };
      this.#inks = separateInks(this.#pixels, LOOK.inks);
    } catch {
      // Tainted canvas: the image host didn't allow CORS. Reading the on-screen <img>
      // failed → try the separate copy; the copy failed too → plain image.
      this.#pixels = null;
      this.#readRefused = true;
      if (this.#sample !== this.#img) this.#fail();
    }
  }

  // ---------------------------------------------------------------------------
  // Events
  // ---------------------------------------------------------------------------

  /** @param {PointerEvent} event */
  #onPointerMove = (event) => {
    // The square is for mouse and pen only. On touch screens a finger starting to scroll
    // would open it on top of the scroll reveal; phones get the reveal instead.
    if (event.pointerType === 'touch') return;
    // No tap square while the scroll reveal is still printing this image.
    if (!this.#canvas || this.#reveal.level < 1) return;
    if (event.target !== this.#img && event.target !== this) return;

    this.#loadSample();

    const lens = this.#lens;
    // Pointer position inside the image, from its on-screen box (offsetX/offsetY are
    // unreliable across browsers and screen densities). Scaled back to layout pixels in
    // case a parent is transformed.
    const rect = this.getBoundingClientRect();
    lens.targetX = ((event.clientX - rect.left) * this.offsetWidth) / (rect.width || 1);
    lens.targetY = ((event.clientY - rect.top) * this.offsetHeight) / (rect.height || 1);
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
    this.#reveal = { linked: false, level: 1 };
    this.#scrollListeners?.abort();
    this.#scrollListeners = null;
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

  // ---------------------------------------------------------------------------
  // Animated GIFs
  // ---------------------------------------------------------------------------

  /**
   * The GIF player: its decoder, frame count and frame length; `start` is when playback
   * started (frames are picked from the clock), `shown` the frame the dots currently use.
   *
   * @type {{ decoder: any, frameCount: number, frameMs: number, start: number, shown: number, busy: boolean } | null}
   */
  #gif = null;
  #gifPending = false;
  #gifFailed = false;

  /** Animated GIF or video? Then the dots follow its frames. */
  get #animated() {
    return Boolean(this.#gif) || Boolean(this.#video && this.#sample);
  }

  /**
   * Decodes the GIF (same file and request mode as the <img>, so normally from the browser
   * cache) and starts reading its frames.
   *
   * @param {string} src
   */
  async #setUpGif(src) {
    // Let the <img> finish first, so this reads the file from the browser cache instead of
    // downloading a big GIF a second time in parallel.
    const img = this.#img;
    if (img && !img.complete) await new Promise((resolve) => img.addEventListener('load', resolve, { once: true }));

    const response = await fetch(src, { mode: 'cors' });
    if (!response.ok || !response.body) throw new Error('GIF download failed');
    // The browser's own decoder (Chrome, Edge, Firefox), else our small one (GifFrames,
    // bottom of this file) for browsers without it, e.g. Safari on iPhone.
    // (Typed as `any`: GifFrames mirrors only the parts of ImageDecoder used here.)
    /** @type {any} */
    const decoder =
      'ImageDecoder' in window
        ? // @ts-ignore ImageDecoder (WebCodecs) is newer than the DOM types bundled here.
          new ImageDecoder({ data: response.body, type: response.headers.get('content-type') || 'image/gif' })
        : new GifFrames(new Uint8Array(await response.arrayBuffer()));
    await decoder.tracks.ready;
    const track = decoder.tracks.selectedTrack;

    // Start as soon as the first frame is in; the frame count grows as the rest arrives.
    const first = await decoder.decode({ frameIndex: 0 });
    // GIF frame duration is in microseconds; most GIFs use one speed for every frame.
    const frameMs = Math.max(20, (first.image.duration || first.duration || 100000) / 1000);
    first.image.close?.();

    const gif = { decoder, frameCount: Math.max(1, track?.frameCount || 1), frameMs, start: performance.now(), shown: -1, busy: false };
    this.#gif = gif;
    const updateCount = () => (gif.frameCount = Math.max(1, track?.frameCount || gif.frameCount));
    track?.addEventListener?.('change', updateCount);
    decoder.completed.then(updateCount).catch(() => {});
    this.#gifPending = false;
    await this.#readGifFrame(true);
    this.#start();
  }

  /**
   * Reads the frame that should be playing now (if it changed) into the dot printer.
   *
   * @param {boolean} [force]
   */
  async #readGifFrame(force = false) {
    const gif = this.#gif;
    if (!gif || gif.busy) return;
    gif.frameCount = Math.max(gif.frameCount, gif.decoder.tracks?.selectedTrack?.frameCount || 1);
    const index = Math.floor((performance.now() - gif.start) / gif.frameMs) % gif.frameCount;
    if (index === gif.shown && !force) return;
    gif.busy = true;
    try {
      const { image } = await gif.decoder.decode({ frameIndex: index });
      this.#readFrom(image, image.displayWidth ?? image.width, image.displayHeight ?? image.height);
      image.close?.();
      gif.shown = index;
      if (this.#reveal.linked && this.#reveal.level < 1) this.#draw();
    } catch {
      // A frame that won't decode: keep the last good one.
    } finally {
      gif.busy = false;
    }
  }

  #lastFrameRead = 0;

  /** Set when the browser refuses to share an image's pixels (CORS). */
  #readRefused = false;

  /** Moves a GIF's or video's dots on to the current frame, at most ~8 times a second. */
  #refreshFrame(now = performance.now()) {
    if (!this.#animated || now - this.#lastFrameRead < 125) return;
    this.#lastFrameRead = now;
    if (this.#gif) this.#readGifFrame();
    else this.#readPixels();
  }

  #tick = () => {
    this.#frame = 0;
    this.#refreshFrame();
    const lens = this.#lens;
    lens.x += (lens.targetX - lens.x) * FOLLOW;
    lens.y += (lens.targetY - lens.y) * FOLLOW;
    lens.open += ((lens.active ? 1 : 0) - lens.open) * FADE;
    if (!lens.active && lens.open < 0.01) lens.open = 0;

    this.#draw();

    const moving = Math.abs(lens.targetX - lens.x) + Math.abs(lens.targetY - lens.y) > 0.3;
    // An animated GIF or video keeps changing under a resting pointer, so keep redrawing
    // while the square is open, and while a video on screen is mid-reveal (phones).
    const printing = this.#reveal.linked && this.#reveal.level < 1 && this.#onScreen;
    const animating = this.#animated && (lens.open > 0 || (printing && Boolean(this.#video)));
    if (animating || (lens.active ? moving || lens.open < 0.99 : lens.open > 0)) this.#start();
  };

  #clear() {
    if (!this.#ctx || !this.#canvas) return;
    this.#ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.#ctx.globalAlpha = 1;
    this.#ctx.clearRect(0, 0, this.#canvas.width, this.#canvas.height);
  }

  #draw() {
    const ctx = this.#ctx;
    this.#clear();
    if (!ctx || !this.#pixels || !this.#inks.length) return;

    ctx.setTransform(this.#ratio, 0, 0, this.#ratio, 0, 0);
    // Touch reveal: the whole image as a print that resolves into the photo with the scroll.
    if (this.#reveal.linked && this.#reveal.level < 1) {
      const level = this.#reveal.level;
      // Big dots that shrink and fill in, without any dot moving: the print steps through
      // coarser versions of the SAME dot screen (every 3rd dot, every 2nd, then every dot).
      // Coarse dots sit exactly on fine-screen positions, so they shrink where they are and
      // new dots appear in between. (Smoothly changing the spacing used to slide the whole
      // print towards the top-left corner.) Then the print lifts off the photo.
      const stride = level < LOOK.revealCoarseUntil[0] ? 3 : level < LOOK.revealCoarseUntil[1] ? 2 : 1;
      ctx.globalAlpha = level < 0.65 ? 1 : 1 - (level - 0.65) / 0.35;
      ctx.fillStyle = LOOK.paper;
      ctx.fillRect(0, 0, this.#width, this.#height);
      this.#printDots(0, 0, this.#width, this.#height, LOOK.cell, stride);
      ctx.globalAlpha = 1;
      return;
    }

    if (this.#lens.open <= 0) return;

    // Hover: a crisp rectangle of paper around the pointer (LOOK.windowWidth × windowHeight),
    // dots clipped to it. It grows in slightly as it opens.
    const { x: cx, y: cy, open } = this.#lens;
    const grow = 0.7 + 0.3 * open;
    const halfW = (LOOK.windowWidth / 2) * grow;
    const halfH = (LOOK.windowHeight / 2) * grow;
    const left = cx - halfW;
    const top = cy - halfH;

    ctx.globalAlpha = Math.min(1, open * 1.6);
    ctx.save();
    ctx.beginPath();
    ctx.rect(left, top, halfW * 2, halfH * 2);
    ctx.clip();
    ctx.fillStyle = LOOK.paper;
    ctx.fillRect(left, top, halfW * 2, halfH * 2);
    this.#printDots(left, top, halfW * 2, halfH * 2, LOOK.cell);
    ctx.restore();
    ctx.globalAlpha = 1;
  }

  /**
   * Prints the image as rough halftone dots inside a rectangle (element coordinates).
   * The dot lattice is anchored to the image, so the same dot is always in the same place.
   *
   * @param {number} left
   * @param {number} top
   * @param {number} width
   * @param {number} height
   * @param {number} cell - dot spacing in px (of the full screen)
   * @param {number} [stride] - print only every n-th dot of the screen, n times bigger (coarser
   *   print, same dot positions); used by the phone reveal
   */
  #printDots(left, top, width, height, cell, stride = 1) {
    const base = cell;
    cell = base * stride;
    const ctx = this.#ctx;
    const pixels = this.#pixels;
    if (!ctx || !pixels) return;

    const angle = (LOOK.angle * Math.PI) / 180;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const cx = left + width / 2;
    const cy = top + height / 2;
    const cu = (cx * cos + cy * sin) / cell;
    const cv = (-cx * sin + cy * cos) / cell;
    const span = Math.ceil((Math.max(width, height) / 2) * Math.SQRT2 / cell) + 1;
    const maxDot = (cell / 2) * LOOK.dotGain;

    for (let v = Math.floor(cv) - span; v <= Math.ceil(cv) + span; v++) {
      for (let u = Math.floor(cu) - span; u <= Math.ceil(cu) + span; u++) {
        const x = (u * cos - v * sin) * cell;
        const y = (u * sin + v * cos) * cell;
        if (x < left - cell || x > left + width + cell || y < top - cell || y > top + height + cell) continue;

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

        // Uneven squeegee pressure: soft, wide patches (anchored to the image) print lighter.
        const pressure = 1 - LOOK.pressure * valueNoise(x / 80, y / 80);

        // Stable per-dot variation (same dot, same wobble), so nothing flickers while moving.
        // Seeds use the dot's index on the FULL screen, so a dot keeps its exact position and
        // character whether the print is coarse or fine.
        const su = u * stride;
        const sv = v * stride;
        const dot = maxDot * Math.sqrt(coverage * pressure) * (1 + (hash(su, sv) - 0.5) * 2 * LOOK.wobble);
        const nudge = (hash(sv, su) - 0.5) * base * LOOK.wobble;

        // Small dots break up: some just don't print.
        if (dot < cell * 0.22 && hash(su + 17.3, sv - 4.1) < LOOK.dropout) continue;

        ctx.fillStyle = `rgb(${ink.r} ${ink.g} ${ink.b})`;
        roughDot(ctx, x + nudge, y - nudge, dot, su, sv);
      }
    }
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
 * Draws one hand-printed dot: round, but very slightly oval and tilted, the same way
 * every time for the same lattice point (so nothing flickers while the pointer moves).
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} x
 * @param {number} y
 * @param {number} radius
 * @param {number} u - lattice column (seeds the shape)
 * @param {number} v - lattice row
 */
function roughDot(ctx, x, y, radius, u, v) {
  const squash = 1 + (hash(u * 7.7, v * 5.3) - 0.5) * 2 * LOOK.roughness;
  const tilt = hash(u * 3.1, v * 1.7) * Math.PI;
  ctx.beginPath();
  ctx.ellipse(x, y, radius * squash, radius / squash, tilt, 0, Math.PI * 2);
  ctx.fill();
}

/**
 * Smooth random field (0–1), anchored to image coordinates, for uneven ink.
 *
 * @param {number} x
 * @param {number} y
 */
function valueNoise(x, y) {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const tx = x - x0;
  const ty = y - y0;
  const sx = tx * tx * (3 - 2 * tx);
  const sy = ty * ty * (3 - 2 * ty);
  const top = hash(x0, y0) * (1 - sx) + hash(x0 + 1, y0) * sx;
  const bottom = hash(x0, y0 + 1) * (1 - sx) + hash(x0 + 1, y0 + 1) * sx;
  return top * (1 - sy) + bottom * sy;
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

// ---------------------------------------------------------------------------
// GIF frames for browsers without ImageDecoder (e.g. Safari on iPhone)
// ---------------------------------------------------------------------------

/**
 * A small animated-GIF reader with the parts of the ImageDecoder API the halftone uses:
 * `decode({ frameIndex })` resolves to `{ image, duration }` (image = a canvas with that
 * frame, duration in microseconds), plus `tracks.selectedTrack.frameCount` and
 * `completed`. Frames are built one at a time on a single canvas (GIF frames are layers
 * painted over the previous ones), so memory stays at one frame however long the GIF is.
 */
class GifFrames {
  /** @param {Uint8Array} bytes - the whole GIF file */
  constructor(bytes) {
    this.bytes = bytes;
    /** @type {Array<{ x: number, y: number, w: number, h: number, palette: Uint8Array | null, interlaced: boolean, minCode: number, dataStart: number, disposal: number, transparent: number, delay: number }>} */
    this.frames = [];
    this.width = 0;
    this.height = 0;
    this.#parse();
    if (!this.frames.length || !this.width || !this.height) throw new Error('Not a readable GIF');

    this.canvas = document.createElement('canvas');
    this.canvas.width = this.width;
    this.canvas.height = this.height;
    this.ctx = this.canvas.getContext('2d');
    this.pixels = new ImageData(this.width, this.height);
    this.tracks = { selectedTrack: { frameCount: this.frames.length } };
    this.completed = Promise.resolve();
  }

  /** Index of the next frame to paint (frames are painted in order). */
  #next = 0;

  /** How to clean up after the last painted frame, before the next one. */
  #dispose = { type: 0, x: 0, y: 0, w: 0, h: 0 };

  /** @type {Uint8ClampedArray | null} copy to restore for disposal type 3 */
  #saved = null;

  /**
   * @param {{ frameIndex: number }} options
   * @returns {Promise<{ image: HTMLCanvasElement, duration: number }>}
   */
  async decode({ frameIndex }) {
    const index = Math.min(Math.max(0, frameIndex), this.frames.length - 1);
    // Going back (the GIF looped): start again from the first frame.
    if (index < this.#next - 1 || this.#next === 0) this.#reset();
    while (this.#next <= index) this.#paint(this.#next++);
    this.ctx?.putImageData(this.pixels, 0, 0);
    const frame = this.frames[index];
    return { image: this.canvas, duration: (frame?.delay || 10) * 10000 };
  }

  #reset() {
    this.pixels.data.fill(0);
    this.#next = 0;
    this.#dispose = { type: 0, x: 0, y: 0, w: 0, h: 0 };
    this.#saved = null;
  }

  /** Reads the file's layout: screen size, colour tables and where each frame's data is. */
  #parse() {
    const b = this.bytes;
    if (b[0] !== 0x47 || b[1] !== 0x49 || b[2] !== 0x46) return; // "GIF"
    this.width = b[6] | (b[7] << 8);
    this.height = b[8] | (b[9] << 8);
    const flags = b[10];
    let p = 13;
    /** @type {Uint8Array | null} */
    let globalPalette = null;
    if (flags & 0x80) {
      const size = 3 * (1 << ((flags & 7) + 1));
      globalPalette = b.subarray(p, p + size);
      p += size;
    }

    let control = { disposal: 0, transparent: -1, delay: 0 };
    while (p < b.length) {
      const id = b[p++];
      if (id === 0x3b) break; // end of file
      if (id === 0x21) {
        // Extension; the only one that matters is the graphic control (timing, transparency).
        const label = b[p++];
        if (label === 0xf9 && b[p] === 4) {
          const packed = b[p + 1];
          control = {
            disposal: (packed >> 2) & 7,
            transparent: packed & 1 ? b[p + 4] : -1,
            delay: b[p + 2] | (b[p + 3] << 8),
          };
        }
        p = skipSubBlocks(b, p);
        continue;
      }
      if (id === 0x2c) {
        // A frame: position, size, its own colour table (optional), then compressed pixels.
        const x = b[p] | (b[p + 1] << 8);
        const y = b[p + 2] | (b[p + 3] << 8);
        const w = b[p + 4] | (b[p + 5] << 8);
        const h = b[p + 6] | (b[p + 7] << 8);
        const packed = b[p + 8];
        p += 9;
        let palette = globalPalette;
        if (packed & 0x80) {
          const size = 3 * (1 << ((packed & 7) + 1));
          palette = b.subarray(p, p + size);
          p += size;
        }
        const minCode = b[p++];
        const dataStart = p;
        p = skipSubBlocks(b, p);
        this.frames.push({ x, y, w, h, palette, interlaced: Boolean(packed & 0x40), minCode, dataStart, ...control });
        control = { disposal: 0, transparent: -1, delay: 0 };
        continue;
      }
      break; // unknown block: stop here and play what we have
    }
  }

  /** Paints frame `i` over the current picture, after cleaning up the previous frame. */
  #paint(i) {
    const frame = this.frames[i];
    if (!frame) return;
    const data = this.pixels.data;
    const screenW = this.width;

    // Clean up after the previous frame, as it asked.
    const dispose = this.#dispose;
    if (dispose.type === 2) {
      for (let row = dispose.y; row < Math.min(dispose.y + dispose.h, this.height); row++) {
        data.fill(0, (row * screenW + dispose.x) * 4, (row * screenW + Math.min(dispose.x + dispose.w, screenW)) * 4);
      }
    } else if (dispose.type === 3 && this.#saved) {
      data.set(this.#saved);
    }
    this.#saved = frame.disposal === 3 ? data.slice() : null;

    const palette = frame.palette;
    if (palette) {
      const indices = lzwDecode(gatherSubBlocks(this.bytes, frame.dataStart), frame.minCode, frame.w * frame.h);
      const rows = frame.interlaced ? interlacedRows(frame.h) : null;
      for (let r = 0; r < frame.h; r++) {
        const y = frame.y + (rows ? rows[r] : r);
        if (y >= this.height) continue;
        for (let c = 0; c < frame.w; c++) {
          const x = frame.x + c;
          if (x >= screenW) continue;
          const index = indices[r * frame.w + c];
          if (index === frame.transparent) continue;
          const colour = index * 3;
          if (colour + 2 >= palette.length) continue;
          const o = (y * screenW + x) * 4;
          data[o] = palette[colour];
          data[o + 1] = palette[colour + 1];
          data[o + 2] = palette[colour + 2];
          data[o + 3] = 255;
        }
      }
    }
    this.#dispose = { type: frame.disposal, x: frame.x, y: frame.y, w: frame.w, h: frame.h };
  }
}

/**
 * Skips a chain of GIF data sub-blocks (each: length byte + data, ending with 0).
 *
 * @param {Uint8Array} b
 * @param {number} p
 */
function skipSubBlocks(b, p) {
  while (p < b.length) {
    const length = b[p++];
    if (!length) break;
    p += length;
  }
  return p;
}

/**
 * Joins a chain of sub-blocks into one byte array (a frame's compressed pixels).
 *
 * @param {Uint8Array} b
 * @param {number} p
 */
function gatherSubBlocks(b, p) {
  let total = 0;
  for (let q = p; q < b.length && b[q]; q += b[q] + 1) total += b[q];
  const out = new Uint8Array(total);
  let o = 0;
  while (p < b.length && b[p]) {
    const length = b[p];
    out.set(b.subarray(p + 1, p + 1 + length), o);
    o += length;
    p += length + 1;
  }
  return out;
}

/**
 * Interlaced GIFs store rows in four passes (every 8th from 0, every 8th from 4, every 4th
 * from 2, every 2nd from 1); this maps stored row → real row.
 *
 * @param {number} height
 */
function interlacedRows(height) {
  const rows = new Uint32Array(height);
  let i = 0;
  for (const [start, step] of [[0, 8], [4, 8], [2, 4], [1, 2]]) {
    for (let r = start; r < height; r += step) rows[i++] = r;
  }
  return rows;
}

/**
 * GIF's LZW decompression: turns a frame's compressed bytes into one colour index per pixel.
 *
 * @param {Uint8Array} data
 * @param {number} minCode - the frame's minimum code size
 * @param {number} pixelCount
 */
function lzwDecode(data, minCode, pixelCount) {
  const out = new Uint8Array(pixelCount);
  const clear = 1 << minCode;
  const end = clear + 1;
  const prefix = new Uint16Array(4096);
  const suffix = new Uint8Array(4096);
  const stack = new Uint8Array(4097);
  for (let code = 0; code < clear; code++) suffix[code] = code;

  let codeSize = minCode + 1;
  let codeMask = (1 << codeSize) - 1;
  let available = clear + 2;
  let old = -1;
  let first = 0;
  let datum = 0;
  let bits = 0;
  let input = 0;
  let top = 0;
  let o = 0;

  while (o < pixelCount) {
    if (top === 0) {
      while (bits < codeSize) {
        if (input >= data.length) return out; // ran out of data: keep what we have
        datum |= data[input++] << bits;
        bits += 8;
      }
      let code = datum & codeMask;
      datum >>= codeSize;
      bits -= codeSize;

      if (code === clear) {
        codeSize = minCode + 1;
        codeMask = (1 << codeSize) - 1;
        available = clear + 2;
        old = -1;
        continue;
      }
      if (code === end) break;
      if (old === -1) {
        stack[top++] = suffix[code];
        old = code;
        first = code;
        continue;
      }

      const current = code;
      if (code >= available) {
        stack[top++] = first;
        code = old;
      }
      while (code > clear) {
        stack[top++] = suffix[code];
        code = prefix[code];
      }
      first = suffix[code];
      stack[top++] = first;

      if (available < 4096) {
        prefix[available] = old;
        suffix[available] = first;
        available++;
        if ((available & codeMask) === 0 && available < 4096) {
          codeSize++;
          codeMask += available;
        }
      }
      old = current;
    }
    out[o++] = stack[--top];
  }
  return out;
}

if (!customElements.get('halftone-image')) {
  customElements.define('halftone-image', HalftoneImage);
}
