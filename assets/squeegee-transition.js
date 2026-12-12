/**
 * The SQUEEGEE page transition (snippets/squeegee-transition.liquid), adapted from
 * Valentina's squeegee-demo.html.
 *
 * Leaving: clicking a link to another page of the site pulls the squeegee across the
 * screen, printing the frog behind it ("cover"), then goes to the new page.
 * Arriving: the new page opens covered by the print (see the head script in the
 * snippet) and the squeegee pulls across again, wiping it off ("reveal").
 * Left to right on computers, top to bottom on phones.
 *
 * SMOOTH: everything moves with transforms through the Web Animations API, which the
 * browser runs on its compositor, so the pull stays fluid even while the new page is
 * still loading (the stepped requestAnimationFrame version stuttered on arrival).
 * The print edge stays exactly on the squeegee's rubber: the three moving layers share
 * one timing, and their positions are linked by straight-line formulas.
 *
 * Skipped for prefers-reduced-motion, modified clicks (new tab...), downloads, other
 * sites, same-page anchors, links other scripts already handle, and checkout.
 */

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const phone = matchMedia('(max-width: 749px)');

/** The look and timing. */
const DURATION = 750; // ms per pull
const EASING = 'cubic-bezier(0.65, 0, 0.35, 1)'; // smooth ease in and out
const RUBBER = 0.78; // where across the squeegee the print edge sits (0 = back, 1 = front)
const PAUSE = 100; // ms the print stays fully on before it's wiped off
const FLAG = 'gls-squeegee'; // sessionStorage key: "the next page should wipe in"

const overlay = /** @type {HTMLElement | null} */ (document.querySelector('.squeegee'));
const win = /** @type {HTMLElement | null} */ (overlay?.querySelector('.squeegee__window') ?? null);
const print = /** @type {HTMLElement | null} */ (overlay?.querySelector('.squeegee__print') ?? null);
const pullEl = /** @type {HTMLElement | null} */ (overlay?.querySelector('.squeegee__pull') ?? null);
const blade = /** @type {HTMLElement | null} */ (overlay?.querySelector('.squeegee__blade') ?? null);
const root = document.documentElement;

/** @type {Animation[]} */
let running = [];
let busy = false;

if (overlay && win && print && pullEl && blade) {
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

/**
 * One pull of the squeegee across the screen.
 *
 * Positions along the pull axis (x on computers, y on phones), in px:
 * - squeegee: from -T (just off screen) to S (just past the far edge); T = its thickness
 * - print edge = squeegee + T × RUBBER
 * - cover: the window's far edge follows the print edge (it ends exactly at 0 = covered)
 * - reveal: the window's near edge follows the print edge (it starts exactly at 0)
 * The print moves opposite to the window, so it stays still on screen.
 *
 * @param {'cover' | 'reveal'} mode
 * @returns {Promise<void>}
 */
function pull(mode) {
  if (!overlay || !win || !print || !pullEl || !blade || typeof pullEl.animate !== 'function') {
    return Promise.resolve();
  }
  const vertical = phone.matches;
  overlay.classList.toggle('squeegee--vertical', vertical);
  overlay.classList.add('is-active');

  const screen = vertical ? window.innerHeight : window.innerWidth;
  const box = blade.getBoundingClientRect();
  const thick = (vertical ? box.height : box.width) || screen * 0.25;
  const edgeOffset = thick * RUBBER;
  /** @param {number} value */
  const move = (value) => (vertical ? `translate3d(0, ${value}px, 0)` : `translate3d(${value}px, 0, 0)`);

  // Fraction of the pull at which the print edge reaches the screen's far / near edge.
  const travel = screen + thick;
  const reachFar = (screen - edgeOffset + thick) / travel;
  const reachNear = (thick - edgeOffset) / travel;

  // The window's position at three moments: start, when the edge hits the screen edge, end.
  const steps =
    mode === 'cover'
      ? [
          { at: 0, value: -thick + edgeOffset - screen },
          { at: Math.min(1, reachFar), value: 0 },
          { at: 1, value: 0 },
        ]
      : [
          { at: 0, value: 0 },
          { at: Math.max(0, reachNear), value: 0 },
          { at: 1, value: screen + edgeOffset },
        ];
  /** @type {Keyframe[]} */
  const windowFrames = steps.map((step) => ({ transform: move(step.value), offset: step.at }));
  /** @type {Keyframe[]} */
  const printFrames = steps.map((step) => ({ transform: move(-step.value), offset: step.at }));

  /** @type {KeyframeAnimationOptions} */
  const options = { duration: DURATION, easing: EASING, fill: 'forwards' };
  cancelRunning();
  running = [
    pullEl.animate([{ transform: move(-thick) }, { transform: move(screen) }], options),
    win.animate(windowFrames, options),
    print.animate(printFrames, options),
  ];
  return Promise.all(running.map((animation) => animation.finished)).then(
    () => {},
    () => {}
  );
}

function cancelRunning() {
  running.forEach((animation) => animation.cancel());
  running = [];
}

/** Arriving page: the print is on; wipe it off after a short beat. */
function wipeIn() {
  try {
    sessionStorage.removeItem(FLAG);
  } catch {}
  busy = true;
  overlay?.classList.add('is-active');
  // Start once the page has painted under the print, then hand over to the animation.
  requestAnimationFrame(() => {
    // (The "incoming" class stays until the end: the animation holds the print in place,
    // and reset() removes the class once it's done, so nothing can flash in between.)
    window.setTimeout(() => pull('reveal').then(reset), PAUSE);
  });
}

/** Overlay away, everything back to rest. */
function reset() {
  busy = false;
  cancelRunning();
  root.classList.remove('squeegee-incoming');
  overlay?.classList.remove('is-active');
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
