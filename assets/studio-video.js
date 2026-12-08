/**
 * <studio-video>: a silent looping video (snippets/studio-video.liquid) shown like a
 * moving photo, with no buttons of any kind.
 *
 * Visitors don't see the <video> itself: it plays out of sight and this paints its
 * frames onto a plain <canvas> (the "screen"). Browsers and extensions attach their own
 * hover buttons (pop-out, skip, timers...) to <video> elements; a canvas gets none.
 *
 * - Plays only while the screen is on (or near) the page view; pauses when it leaves.
 *   Videos further down don't download until needed (preload="none" in the markup).
 * - Paints only while playing and on screen (one requestAnimationFrame loop each).
 * - prefers-reduced-motion: never plays; the preview image on the screen stays.
 * - Autoplay refused (low-power mode, data saver): the preview image stays.
 * - Without JS, the plain <video> with its preview image shows instead.
 */

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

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

    this.#ctx = screen.getContext('2d');
    // From here on the screen shows instead of the video (CSS).
    this.setAttribute('data-painted', '');

    this.#listeners = new AbortController();
    const { signal } = this.#listeners;
    reducedMotion.addEventListener('change', this.#update, { signal });
    video.addEventListener('playing', this.#startPainting, { signal });
    video.addEventListener('loadeddata', this.#paint, { signal });
    video.addEventListener('seeked', this.#paint, { signal });

    this.#resize = new ResizeObserver(() => this.#measure());
    this.#resize.observe(screen);

    // Watch the screen (the video itself is parked out of sight).
    this.#observer = new IntersectionObserver(
      ([entry]) => {
        this.#visible = Boolean(entry?.isIntersecting);
        this.#update();
      },
      { rootMargin: '200px 0px' }
    );
    this.#observer.observe(screen);
  }

  disconnectedCallback() {
    this.#observer?.disconnect();
    this.#observer = null;
    this.#resize?.disconnect();
    this.#resize = null;
    this.#listeners?.abort();
    this.#listeners = null;
    cancelAnimationFrame(this.#frame);
    this.#frame = 0;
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
      video.play().catch(() => {
        // Autoplay refused: the preview image stays. Fine.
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
