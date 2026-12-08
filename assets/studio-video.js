/**
 * <studio-video>: plays a silent looping video (snippets/studio-video.liquid) like a
 * moving photo, but only while it's on screen.
 *
 * - Starts when the video comes near the screen, pauses when it leaves. Videos further
 *   down the page don't download until they're needed (the markup uses preload="none").
 * - prefers-reduced-motion: never plays; the still preview image (poster) stays.
 * - Phones may refuse autoplay (e.g. low-power mode): the poster simply stays.
 */

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

class StudioVideo extends HTMLElement {
  /** @type {IntersectionObserver | null} */
  #observer = null;

  /** @type {AbortController | null} */
  #listeners = null;

  #visible = false;

  connectedCallback() {
    const video = this.#video;
    if (!video) return;

    this.#listeners = new AbortController();
    reducedMotion.addEventListener('change', this.#update, { signal: this.#listeners.signal });

    this.#observer = new IntersectionObserver(
      ([entry]) => {
        this.#visible = Boolean(entry?.isIntersecting);
        this.#update();
      },
      { rootMargin: '200px 0px' }
    );
    this.#observer.observe(this.#target);
  }

  disconnectedCallback() {
    this.#observer?.disconnect();
    this.#observer = null;
    this.#listeners?.abort();
    this.#listeners = null;
  }

  get #video() {
    return this.querySelector('video');
  }

  /** The wrapper has no box of its own (display: contents), so watch the video itself. */
  get #target() {
    return this.#video || this;
  }

  #update = () => {
    const video = this.#video;
    if (!video) return;

    if (this.#visible && !reducedMotion.matches) {
      if (video.preload === 'none') video.preload = 'auto';
      video.play().catch(() => {
        // Autoplay refused (low-power mode, data saver...): the poster stays. Fine.
      });
    } else if (!video.paused) {
      video.pause();
    }
  };
}

if (!customElements.get('studio-video')) {
  customElements.define('studio-video', StudioVideo);
}
