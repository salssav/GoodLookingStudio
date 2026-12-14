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
 * HAND-PULLED but steady: it moves like the demo (12 positions a second along an ease in
 * and out, with a little random tilt and shake), but the frames are worked out up front
 * and played with the Web Animations API on the browser's compositor, so the hand-over
 * from the old page to the new one can't stutter (the requestAnimationFrame version
 * hitched while the new page loaded). The print edge stays on the squeegee's rubber.
 *
 * Skipped for prefers-reduced-motion, modified clicks (new tab...), downloads, other
 * sites, same-page anchors, links other scripts already handle, and checkout.
 */

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const phone = matchMedia('(max-width: 749px)');

/** The look and timing (as in Valentina's demo). */
const DURATION = 950; // ms per pull (700 in the demo; made a bit slower, Dec 14)
const FPS = 12; // stepped like stop-motion: the squeegee jumps between positions
const WOBBLE = 0.8; // degrees of random tilt per frame
const JITTER = 6; // px of random sideways shake per frame
const RUBBER = 0.78; // where across the squeegee the print edge sits (0 = back, 1 = front)
const PAUSE = 120; // ms the print stays fully on before it's wiped off

/** Ease in and out (slow start, fast middle, slow end). @param {number} p */
const easeInOut = (p) => (p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2);
const FLAG = 'gls-squeegee'; // sessionStorage key: "the next page should wipe in"

const overlay = /** @type {HTMLElement | null} */ (document.querySelector('.squeegee'));
const win = /** @type {HTMLElement | null} */ (overlay?.querySelector('.squeegee__window') ?? null);
const print = /** @type {HTMLElement | null} */ (overlay?.querySelector('.squeegee__print') ?? null);
const pullEl = /** @type {HTMLElement | null} */ (overlay?.querySelector('.squeegee__pull') ?? null);
const blade = /** @type {HTMLElement | null} */ (overlay?.querySelector('.squeegee__blade') ?? null);
const root = document.documentElement;

/** @type {Animation[]} */
let running = [];
let busy = false; // a pull is running
let leaving = false; // the cover pull for a page change has started
/**
 * Bumped whenever a new sequence starts. An older pull that ends (or gets stopped) only
 * tidies up if it's still the current one: a stopped wipe-in used to "finish" a moment
 * after a click and cancel the new cover pull, so only the second half was seen.
 */
let generation = 0;

/** @type {Promise<void> | null} resolves once the print image is downloaded and decoded */
let printReady = null;

/**
 * Downloads and decodes the print (once), then lets the overlay use it. Started shortly
 * after the page appears, not at "load": pages with videos and GIFs can take long to
 * finish loading, and a quick click then pulled the squeegee over a blank print.
 */
function loadPrint() {
  if (printReady) return printReady;
  const match = overlay?.style.getPropertyValue('--squeegee-print').match(/url\(['"]?([^'")]+)/);
  const image = new Image();
  image.decoding = 'async';
  printReady = new Promise((resolve) => {
    image.addEventListener('load', () => resolve(), { once: true });
    image.addEventListener('error', () => resolve(), { once: true });
  })
    .then(() => image.decode?.().catch(() => {}))
    .then(() => {
      overlay?.classList.add('is-armed');
    });
  if (match?.[1]) image.src = match[1];
  else overlay?.classList.add('is-armed');
  return printReady;
}

/**
 * Waits for the print, but never longer than `limit` ms (a slow network must not block
 * the page change).
 *
 * @param {number} limit
 */
function printWithin(limit) {
  return Promise.race([loadPrint(), new Promise((resolve) => window.setTimeout(resolve, limit))]);
}

if (overlay && win && print && pullEl && blade) {
  // Fetch the print a moment after the page appears (it's small: 109 KB, cached after).
  window.setTimeout(loadPrint, 600);

  if (root.classList.contains('squeegee-incoming')) wipeIn();

  document.addEventListener('click', onClick);

  // Back/forward can bring this page back from memory mid-pull: put the overlay away.
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) {
      generation++;
      reset();
    }
  });
}

/**
 * One pull of the squeegee across the screen.
 *
 * DIRECTIONS: the cover pull (printing) goes BACKWARD, right to left (bottom to top on
 * phones); the reveal pull (wiping off) goes FORWARD, left to right (top to bottom).
 * The green rubber edge trails both ways: printing, it faces the frog print it leaves
 * behind; wiping, the squeegee is mirrored (.squeegee--reverse) so it faces the page
 * being revealed (decided Dec 14).
 *
 * Positions along the pull axis (x on computers, y on phones), in px; T = squeegee
 * thickness, S = screen size:
 * - backward (printing): from S to -T, print edge = squeegee + T × RUBBER
 * - forward (wiping, mirrored): from -T to S, print edge = squeegee + T × (1 − RUBBER)
 * - the window shows the print on the side the squeegee has passed: its edge sits on the
 *   print edge, clamped so it is never past "fully covered" (0)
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
  const backward = mode === 'cover';
  overlay.classList.toggle('squeegee--vertical', vertical);
  overlay.classList.toggle('squeegee--reverse', !backward);
  overlay.classList.add('is-active');

  const screen = vertical ? window.innerHeight : window.innerWidth;
  const box = blade.getBoundingClientRect();
  const thick = (vertical ? box.height : box.width) || screen * 0.25;
  // Where the print edge sits on the squeegee: on its green rubber edge, which is on the
  // other side when the squeegee is mirrored for wiping.
  const edgeOffset = backward ? thick * RUBBER : thick * (1 - RUBBER);
  /** @param {number} value */
  const move = (value) => (vertical ? `translate3d(0, ${value}px, 0)` : `translate3d(${value}px, 0, 0)`);

  // The frames, worked out up front: FPS positions a second along an ease in and out,
  // each with a small random tilt and sideways shake (none on the first and last frame).
  // Every keyframe holds until the next one (steps), so it moves like stop-motion, but
  // the browser plays it on its compositor, so page loading can't make it stutter.
  const count = Math.max(2, Math.round((DURATION / 1000) * FPS));
  /** @type {Keyframe[]} */
  const bladeFrames = [];
  /** @type {Keyframe[]} */
  const windowFrames = [];
  /** @type {Keyframe[]} */
  const printFrames = [];
  for (let i = 0; i <= count; i++) {
    const offset = i / count;
    const still = i === 0 || i === count;
    const travelled = (screen + thick) * easeInOut(offset);
    const bladeAt = backward ? screen - travelled : -thick + travelled;
    const shake = still ? 0 : (Math.random() - 0.5) * JITTER;
    const tilt = still ? 0 : (Math.random() - 0.5) * WOBBLE;
    const printEdge = bladeAt + edgeOffset;
    // The print is on the far side of the edge when covering backward or wiping forward
    // (window's near edge on the print edge), on the near side otherwise (far edge on it).
    const printAfterEdge = backward === (mode === 'cover');
    const windowAt = printAfterEdge ? Math.max(0, printEdge) : Math.min(0, printEdge - screen);
    const bladeMove = vertical
      ? `translate3d(${shake}px, ${bladeAt}px, 0)`
      : `translate3d(${bladeAt}px, ${shake}px, 0)`;
    bladeFrames.push({ offset, easing: 'steps(1, end)', transform: `${bladeMove} rotate(${tilt}deg)` });
    windowFrames.push({ offset, easing: 'steps(1, end)', transform: move(windowAt) });
    printFrames.push({ offset, easing: 'steps(1, end)', transform: move(-windowAt) });
  }

  /** @type {KeyframeAnimationOptions} */
  const options = { duration: DURATION, fill: 'forwards' };
  cancelRunning();
  running = [
    pullEl.animate(bladeFrames, options),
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
  const mine = ++generation;
  overlay?.classList.add('is-active');
  // Start once the page has painted under the print, then hand over to the animation.
  requestAnimationFrame(() => {
    // (The "incoming" class stays until the end: the animation holds the print in place,
    // and reset() removes the class once it's done, so nothing can flash in between.)
    window.setTimeout(() => {
      if (mine !== generation) return; // a click already took over
      pull('reveal').then(() => {
        if (mine === generation) reset();
      });
    }, PAUSE);
  });
}

/** Overlay away, everything back to rest. */
function reset() {
  busy = false;
  leaving = false;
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
  // Already leaving: ignore extra clicks. Still wiping in: stop that and leave now
  // (the click used to be swallowed, which felt like the transition was skipped).
  if (leaving) return;
  generation++; // any wipe-in still running or about to start is now outdated
  if (busy) {
    // Stop the wipe-in where it is (it won't tidy up afterwards, see `generation`).
    cancelRunning();
    root.classList.remove('squeegee-incoming');
  }
  busy = true;
  leaving = true;

  // Make sure the print is there before the squeegee lays it down.
  printWithin(400)
    .then(() => pull('cover'))
    .then(() => {
      try {
        sessionStorage.setItem(FLAG, String(Date.now()));
      } catch {}
      location.assign(url.href);
    });
}
