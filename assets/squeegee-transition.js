/**
 * The SQUEEGEE page transition (snippets/squeegee-transition.liquid), adapted from
 * Valentina's squeegee-demo.html.
 *
 * Leaving: clicking a link to another page of the site pulls the squeegee across the
 * screen, printing the frog behind it ("cover"), then goes to the new page.
 * Arriving: the new page opens covered by the print (see the head script in the
 * snippet) and the squeegee pulls across again, wiping it off ("reveal").
 *
 * Stepped at FPS frames a second with a small random wobble, so it looks hand-pulled.
 * Skipped for prefers-reduced-motion, modified clicks (new tab...), downloads, other
 * sites, same-page anchors, links other scripts already handle, and checkout.
 */

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

/** The look and timing (from the demo). */
const DURATION = 700; // ms per pull
const FPS = 12; // stepped like stop-motion
const RUBBER = 0.78; // where along the squeegee the print edge sits (0 = back, 1 = front)
const PAUSE = 120; // ms the print stays fully on before it's wiped off
const FLAG = 'gls-squeegee'; // sessionStorage key: "the next page should wipe in"

const overlay = /** @type {HTMLElement | null} */ (document.querySelector('.squeegee'));
const print = /** @type {HTMLElement | null} */ (overlay?.querySelector('.squeegee__print') ?? null);
const blade = /** @type {HTMLElement | null} */ (overlay?.querySelector('.squeegee__blade') ?? null);
const root = document.documentElement;

let busy = false;

if (overlay && print && blade) {
  // Load the print once the page is done, so the first pull has it ready.
  const arm = () => overlay.classList.add('is-armed');
  if (document.readyState === 'complete') arm();
  else window.addEventListener('load', arm, { once: true });

  if (root.classList.contains('squeegee-incoming')) wipeIn();

  document.addEventListener('click', onClick);

  // Back/forward can bring this page back from memory mid-pull: put the overlay away.
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) reset();
  });
}

/** @param {number} p */
function easeInOut(p) {
  return p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
}

/**
 * One pull of the squeegee across the screen.
 *
 * @param {'cover' | 'reveal'} mode - cover: the print appears behind it; reveal: it's wiped off
 * @returns {Promise<void>}
 */
function pull(mode) {
  return new Promise((resolve) => {
    if (!overlay || !print || !blade) return resolve();
    overlay.classList.add('is-active');
    const bladeWidth = blade.offsetWidth || window.innerHeight * 0.3;
    const screenWidth = window.innerWidth;
    const frameMs = 1000 / FPS;
    const start = performance.now();
    let lastFrame = -1;

    /** @param {number} now */
    const tick = (now) => {
      const t = Math.min(1, (now - start) / DURATION);
      const frame = Math.floor((t * DURATION) / frameMs);
      if (frame !== lastFrame || t === 1) {
        lastFrame = frame;
        const p = t === 1 ? 1 : (frame * frameMs) / DURATION;
        const x = -bladeWidth + (screenWidth + bladeWidth) * easeInOut(p);
        const edge = Math.max(0, Math.min(screenWidth, x + bladeWidth * RUBBER));
        const wobble = t === 1 ? 0 : (Math.random() - 0.5) * 0.8;
        const jitter = t === 1 ? 0 : (Math.random() - 0.5) * 6;
        blade.style.transform = `translate3d(${x}px, ${jitter}px, 0) rotate(${wobble}deg)`;
        print.style.clipPath =
          mode === 'cover' ? `inset(0 ${screenWidth - edge}px 0 0)` : `inset(0 0 0 ${edge}px)`;
      }
      if (t < 1) requestAnimationFrame(tick);
      else resolve();
    };
    requestAnimationFrame(tick);
  });
}

/** Arriving page: the print is on; wipe it off after a short beat. */
function wipeIn() {
  try {
    sessionStorage.removeItem(FLAG);
  } catch {}
  busy = true;
  overlay?.classList.add('is-active');
  root.classList.remove('squeegee-incoming');
  if (print) print.style.clipPath = 'none';
  window.setTimeout(() => {
    pull('reveal').then(reset);
  }, PAUSE);
}

/** Overlay away, everything back to rest. */
function reset() {
  busy = false;
  root.classList.remove('squeegee-incoming');
  overlay?.classList.remove('is-active');
  if (print) print.style.clipPath = '';
  if (blade) blade.style.transform = '';
}

/**
 * The link click this transition should handle (else null).
 *
 * @param {MouseEvent} event
 * @returns {URL | null}
 */
function navigationTarget(event) {
  if (event.defaultPrevented || event.button !== 0) return null;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return null;
  if (reducedMotion.matches) return null;

  const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
  if (!(link instanceof HTMLAnchorElement)) return null;
  if (link.hasAttribute('download') || link.dataset.noSqueegee !== undefined) return null;
  if (link.target && link.target !== '_self') return null;

  const url = new URL(link.href, location.href);
  if (url.origin !== location.origin || !/^https?:$/.test(url.protocol)) return null;
  // Same page, only a different #anchor: let the browser scroll.
  if (url.pathname === location.pathname && url.search === location.search && url.hash) return null;
  // Checkout is outside the theme (no wipe-in there).
  if (url.pathname.startsWith('/checkout') || url.pathname.includes('/checkouts/')) return null;
  return url;
}

/** @param {MouseEvent} event */
function onClick(event) {
  const url = navigationTarget(event);
  if (!url) return;
  event.preventDefault();
  if (busy) return;
  busy = true;

  pull('cover').then(() => {
    try {
      sessionStorage.setItem(FLAG, String(Date.now()));
    } catch {}
    location.assign(url.href);
  });
}
