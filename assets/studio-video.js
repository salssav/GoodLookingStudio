/**
 * <studio-video>: a silent looping video (snippets/studio-video.liquid) shown like a
 * moving photo, with no buttons of any kind.
 *
 * Visitors don't see the <video> itself: it plays out of sight and this paints its
 * frames onto a plain <canvas> (the "screen"). Browsers and extensions attach their own
 * hover buttons (pop-out, skip, timers...) to <video> elements; a canvas gets none.
 *
 * - Starts DOWNLOADING about one and a half screens before it scrolls into view
 *   (Dec 16, 2026: phones waited too long for videos), so it's ready when it arrives.
 * - Plays only while the screen is on (or near) the page view; pauses when it leaves.
 * - Paints only while playing and on screen (one requestAnimationFrame loop each).
 * - TOUCH SCREENS (Dec 16, 2026) show and play the REAL <video>, no canvas: iPhones
 *   don't play a video they consider hidden, so the parked video never started there
 *   (only the preview showed). Hover buttons from browsers/extensions are a mouse thing,
 *   and phones have no halftone (layout/theme.liquid), so nothing needs the canvas.
 * - Touch screens start a video only when a quarter of it is on screen (iPhones refuse
 *   earlier), with the browser's own muted autoplay as a backup.
 * - Autoplay refused (iPhone Low Power Mode): it tries again on the visitor's next tap.
 * - prefers-reduced-motion: never plays; the preview image on the screen stays.
 * - Autoplay refused (low-power mode, data saver): the preview image stays.
 * - Without JS, the plain <video> with its preview image shows instead.
 */

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

/** Touch screens: the real video plays in place (see above). */
const touch = matchMedia('(hover: none), (pointer: coarse)');

/** Videos whose play() was refused; retried on the next tap anywhere. @type {Set<StudioVideo>} */
const refused = new Set();
document.addEventListener(
  'pointerup',
  () => {
    for (const element of refused) element.retry();
    refused.clear();
  },
  { passive: true }
);

/** Upper bound for the screen's backing pixels (sharp on retina, not wasteful). */
const MAX_SCREEN_PIXELS = 2_500_000;

class StudioVideo extends HTMLElement {
  /** @type {HTMLVideoElement | null} */
  #video = null;

  /** @type {HTMLCanvasElement | null} */
  #screen = null;

  /** @type {CanvasRenderingContext2D | null} */
  #ctx = null;

  /** @type {IntersectionObserver | null} */
  #observer = null;

  /** @type {IntersectionObserver | null} */
  #preloader = null;

  /** @type {ResizeObserver | null} */
  #resize = null;

  /** @type {AbortController | null} */
  #listeners = null;

  #visible = false;
  #frame = 0;
  #lastTime = -1;

  connectedCallback() {
    this.#video = this.querySelector('video');
    this.#screen = this.querySelector('canvas.studio-video__screen');
    const video = this.#video;
    const screen = this.#screen;
    if (!video || !screen) return;

    // Computers: from here on the screen shows instead of the video (CSS). Touch screens
    // keep the real video visible and never paint.
    const paints = !touch.matches;
    if (paints) {
      this.#ctx = screen.getContext('2d');
      this.setAttribute('data-painted', '');
    }

    this.#listeners = new AbortController();
    const { signal } = this.#listeners;
    reducedMotion.addEventListener('change', this.#update, { signal });
    if (paints) {
      video.addEventListener('playing', this.#startPainting, { signal });
      video.addEventListener('loadeddata', this.#paint, { signal });
      video.addEventListener('seeked', this.#paint, { signal });

      this.#resize = new ResizeObserver(() => this.#measure());
      this.#resize.observe(screen);
    }

    // Watch what's on the page: the screen on computers, the video itself on touch screens.
    const watched = paints ? screen : video;
    this.#observer = new IntersectionObserver(
      ([entry]) => {
        this.#visible = Boolean(entry?.isIntersecting);
        this.#update();
      },
      // Touch screens: only once it's really ON screen (a quarter of it showing). iPhones
      // refuse to start a muted video that isn't visible yet, and with the 200px head
      // start the observer never fired again when it did come into view, so only a tap
      // started it (Dec 16, 2026, Tibo's iPhone).
      paints ? { rootMargin: '200px 0px' } : { threshold: 0.25 }
    );
    this.#observer.observe(watched);

    // Touch screens: also let the browser's own autoplay start it when it becomes visible
    // (iOS handles muted + playsinline + autoplay natively and pauses it off screen).
    if (!paints) {
      video.muted = true;
      video.playsInline = true;
      video.autoplay = !reducedMotion.matches;
    }

    // Download ahead: well before the screen arrives, so it can play straight away.
    this.#preloader = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting || reducedMotion.matches) return;
        if (video.preload !== 'auto') {
          video.preload = 'auto';
          // (Never while it's already starting to play: load() would cut that off.)
          if (video.paused && video.readyState === 0 && video.networkState !== HTMLMediaElement.NETWORK_LOADING) {
            video.load();
          }
        }
        this.#preloader?.disconnect();
        this.#preloader = null;
      },
      { rootMargin: '150% 0px' }
    );
    this.#preloader.observe(watched);
  }

  disconnectedCallback() {
    this.#observer?.disconnect();
    this.#observer = null;
    this.#preloader?.disconnect();
    this.#preloader = null;
    this.#resize?.disconnect();
    this.#resize = null;
    this.#listeners?.abort();
    this.#listeners = null;
    cancelAnimationFrame(this.#frame);
    this.#frame = 0;
    refused.delete(this);
  }

  /** Tries to play again (after autoplay was refused), if still on screen. */
  retry() {
    this.#update();
  }

  /** Sizes the screen's pixels to how big it shows (capped), then repaints. */
  #measure() {
    const screen = this.#screen;
    if (!screen) return;
    const width = screen.clientWidth;
    const height = screen.clientHeight;
    if (!width || !height) return;

    let ratio = Math.min(window.devicePixelRatio || 1, 2);
    if (width * height * ratio * ratio > MAX_SCREEN_PIXELS) {
      ratio = Math.sqrt(MAX_SCREEN_PIXELS / (width * height));
    }
    screen.width = Math.round(width * ratio);
    screen.height = Math.round(height * ratio);
    this.#lastTime = -1;
    this.#paint();
  }

  /** Plays while on screen, pauses otherwise (never with reduced motion). */
  #update = () => {
    const video = this.#video;
    if (!video) return;

    if (this.#visible && !reducedMotion.matches) {
      if (video.preload === 'none') video.preload = 'auto';
      // iOS only autoplays a video it is sure is silent and inline: set the properties
      // too, not just the HTML attributes (Dec 16, 2026: Tibo's iPhone needed a tap).
      video.muted = true;
      video.defaultMuted = true;
      video.playsInline = true;
      video.play().catch(() => {
        // Autoplay refused (e.g. Low Power Mode): the preview stays; try on the next tap.
        refused.add(this);
      });
    } else if (!video.paused) {
      video.pause();
    }
  };

  /** Paints the current frame, covering the screen like `object-fit: cover`. */
  #paint = () => {
    const video = this.#video;
    const screen = this.#screen;
    const ctx = this.#ctx;
    if (!video || !screen || !ctx || video.readyState < 2 || !video.videoWidth) return;
    // Same frame as last time: nothing to do.
    if (video.currentTime === this.#lastTime) return;
    this.#lastTime = video.currentTime;

    const scale = Math.max(screen.width / video.videoWidth, screen.height / video.videoHeight);
    const width = video.videoWidth * scale;
    const height = video.videoHeight * scale;
    ctx.drawImage(video, (screen.width - width) / 2, (screen.height - height) / 2, width, height);
  };

  #startPainting = () => {
    if (!this.#frame) this.#frame = requestAnimationFrame(this.#loop);
  };

  #loop = () => {
    this.#frame = 0;
    const video = this.#video;
    if (!video || video.paused || video.ended || !this.#visible) return;
    this.#paint();
    this.#frame = requestAnimationFrame(this.#loop);
  };
}

if (!customElements.get('studio-video')) {
  customElements.define('studio-video', StudioVideo);
}
