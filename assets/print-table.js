import { Component } from '@theme/component';
import { mediaQueryLarge, prefersReducedMotion } from '@theme/utilities';

/**
 * Tibo's "print table": the home page collage.
 *
 * Liquid renders every item (prints, notes, stickers) in normal flow, so with
 * no JavaScript, or on phones, the table is a loose wrapping collage. On
 * desktop this component scatters the items across the surface and lets
 * visitors drag them around, shuffle the pile, or tidy it into a grid.
 *
 * Positions are stored as percentages of the surface, so the arrangement
 * survives window resizes.
 *
 * @typedef {object} PrintTableRefs
 * @property {HTMLElement} surface - The table area that holds the items.
 * @property {HTMLElement[]} [items] - Every print / note on the table.
 * @property {HTMLElement} [controls] - Shuffle / tidy buttons (shown on desktop only).
 * @property {HTMLButtonElement} [tidyButton] - The "tidy up" toggle.
 *
 * @extends {Component<PrintTableRefs>}
 */
class PrintTable extends Component {
  requiredRefs = ['surface'];

  /** Pixels the pointer must travel before a press becomes a drag (so clicks still open links). */
  static DRAG_THRESHOLD = 5;

  /** How long the shuffle animation runs, in ms. Matches the CSS transition. */
  static SHUFFLE_DURATION = 700;

  /** @type {AbortController | null} */
  #listeners = null;

  /** @type {AbortController | null} */
  #dragListeners = null;

  /** Highest z-index handed out, so the last touched item is always on top. */
  #topZ = 1;

  /** Set after a drag so the click that follows doesn't open the item's link. */
  #suppressClick = false;

  /** @type {number | undefined} */
  #shuffleTimer;

  connectedCallback() {
    super.connectedCallback();

    this.#listeners = new AbortController();
    const { signal } = this.#listeners;
    const { surface } = this.refs;

    surface.addEventListener('pointerdown', this.#onPointerDown, { signal });
    surface.addEventListener('click', this.#onClickCapture, { signal, capture: true });
    surface.addEventListener('focusin', this.#onFocusIn, { signal });
    surface.addEventListener('dragstart', (event) => event.preventDefault(), { signal });
    mediaQueryLarge.addEventListener('change', this.#layout, { signal });

    // Theme editor: bring the block Tibo selects to the top of the pile.
    document.addEventListener('shopify:block:select', this.#onBlockSelect, { signal });

    this.#layout();
  }

  updatedCallback() {
    super.updatedCallback();
    this.#layout();
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    this.#listeners?.abort();
    this.#dragListeners?.abort();
    clearTimeout(this.#shuffleTimer);
    this.#listeners = null;
    this.#dragListeners = null;
  }

  /**
   * Scatters the items in a new random arrangement. Bound to the Shuffle button.
   */
  shuffle() {
    if (this.dataset.mode === 'tidy') this.#setTidy(false);
    this.#scatter({ animate: true });
  }

  /**
   * Toggles between the scattered table and a tidy grid. Bound to the Tidy button.
   */
  toggleTidy() {
    this.#setTidy(this.dataset.mode !== 'tidy');
  }

  /**
   * @param {boolean} tidy
   */
  #setTidy(tidy) {
    this.dataset.mode = tidy ? 'tidy' : 'scatter';
    this.refs.tidyButton?.setAttribute('aria-pressed', String(tidy));
    this.#layout();
  }

  /** Decides between scattered (desktop) and flow (phones, tidy mode) layouts. */
  #layout = () => {
    const scattered = mediaQueryLarge.matches && this.dataset.mode !== 'tidy';

    if (this.refs.controls) this.refs.controls.hidden = !mediaQueryLarge.matches;

    if (!scattered) {
      this.removeAttribute('data-scattered');
      this.refs.surface.style.removeProperty('min-height');
      return;
    }

    this.setAttribute('data-scattered', '');

    // Keep an existing arrangement (e.g. after a resize); otherwise scatter for the first time.
    const items = this.refs.items ?? [];
    const placed = items.length > 0 && items.every((item) => item.style.getPropertyValue('--x'));
    if (placed) {
      this.#fitHeight();
    } else {
      this.#scatter({ animate: false });
    }
  };

  /**
   * Places the items on a jittered grid in random order: random enough to feel
   * hand-thrown, spread enough that nothing important is fully buried.
   *
   * @param {{ animate: boolean }} options
   */
  #scatter({ animate }) {
    const items = this.refs.items ?? [];
    if (!items.length) return;

    const { surface } = this.refs;
    const width = surface.clientWidth;
    const height = this.#fitHeight();
    if (!width || !height) return;

    const columns = Math.max(2, Math.round(Math.sqrt((items.length * width) / height)));
    const rows = Math.ceil(items.length / columns);
    const cellWidth = 100 / columns;
    const cellHeight = 100 / rows;
    const slots = shuffled([...items.keys()]);

    if (animate && !prefersReducedMotion()) {
      this.classList.add('is-shuffling');
      clearTimeout(this.#shuffleTimer);
      this.#shuffleTimer = window.setTimeout(
        () => this.classList.remove('is-shuffling'),
        PrintTable.SHUFFLE_DURATION
      );
    }

    items.forEach((item, index) => {
      const slot = slots[index] ?? index;
      const column = slot % columns;
      const row = Math.floor(slot / columns);

      const itemWidth = (item.offsetWidth / width) * 100;
      const itemHeight = (item.offsetHeight / height) * 100;

      const centerX = (column + 0.5) * cellWidth + random(-0.3, 0.3) * cellWidth;
      const centerY = (row + 0.5) * cellHeight + random(-0.3, 0.3) * cellHeight;

      const x = clamp(centerX - itemWidth / 2, 0, Math.max(0, 100 - itemWidth));
      const y = clamp(centerY - itemHeight / 2, 0, Math.max(0, 100 - itemHeight));
      const maxTilt = item.classList.contains('table-note') ? 12 : 7;

      item.style.setProperty('--x', `${x.toFixed(2)}%`);
      item.style.setProperty('--y', `${y.toFixed(2)}%`);
      item.style.setProperty('--r', `${random(-maxTilt, maxTilt).toFixed(1)}deg`);
      item.style.zIndex = String(++this.#topZ);
    });
  }

  /**
   * Grows the surface when there are more items than fit in one screen.
   *
   * @returns {number} The surface height in pixels.
   */
  #fitHeight() {
    const items = this.refs.items ?? [];
    const { surface } = this.refs;
    surface.style.removeProperty('min-height');

    const width = surface.clientWidth;
    const tallest = Math.max(0, ...items.map((item) => item.offsetHeight));
    const columns = Math.max(2, Math.round(Math.sqrt((items.length * width) / Math.max(surface.clientHeight, 1))));
    const rows = Math.ceil(items.length / columns);
    const needed = rows * tallest * 0.9;

    if (needed > surface.clientHeight) surface.style.minHeight = `${Math.ceil(needed)}px`;
    return surface.clientHeight;
  }

  /**
   * @param {PointerEvent} event
   */
  #onPointerDown = (event) => {
    if (!this.hasAttribute('data-scattered') || event.button !== 0) return;

    const item = event.target instanceof Element ? event.target.closest('.table-item') : null;
    if (!(item instanceof HTMLElement) || !this.refs.surface.contains(item)) return;

    const { surface } = this.refs;
    const start = {
      pointerX: event.clientX,
      pointerY: event.clientY,
      left: item.offsetLeft,
      top: item.offsetTop,
      moved: false,
    };

    item.style.zIndex = String(++this.#topZ);
    item.classList.add('is-lifted');
    item.setPointerCapture(event.pointerId);

    this.#dragListeners?.abort();
    this.#dragListeners = new AbortController();
    const { signal } = this.#dragListeners;

    /** @param {PointerEvent} moveEvent */
    const onMove = (moveEvent) => {
      const dx = moveEvent.clientX - start.pointerX;
      const dy = moveEvent.clientY - start.pointerY;
      if (!start.moved && Math.hypot(dx, dy) < PrintTable.DRAG_THRESHOLD) return;
      start.moved = true;

      // Allow items to hang a little off the edges, like paper on a real table.
      const width = surface.clientWidth;
      const height = surface.clientHeight;
      const left = clamp(start.left + dx, -item.offsetWidth * 0.3, width - item.offsetWidth * 0.7);
      const top = clamp(start.top + dy, -item.offsetHeight * 0.2, height - item.offsetHeight * 0.6);

      item.style.setProperty('--x', `${((left / width) * 100).toFixed(2)}%`);
      item.style.setProperty('--y', `${((top / height) * 100).toFixed(2)}%`);
    };

    const onEnd = () => {
      item.classList.remove('is-lifted');
      if (start.moved) {
        this.#suppressClick = true;
        // The click (if any) fires right after pointerup; forget the flag afterwards.
        window.setTimeout(() => (this.#suppressClick = false), 0);
      }
      this.#dragListeners?.abort();
      this.#dragListeners = null;
    };

    item.addEventListener('pointermove', onMove, { signal });
    item.addEventListener('pointerup', onEnd, { signal });
    item.addEventListener('pointercancel', onEnd, { signal });
    item.addEventListener('lostpointercapture', onEnd, { signal });
  };

  /**
   * A drag shouldn't count as a click on a linked item.
   *
   * @param {MouseEvent} event
   */
  #onClickCapture = (event) => {
    if (!this.#suppressClick) return;
    event.preventDefault();
    event.stopPropagation();
    this.#suppressClick = false;
  };

  /**
   * Keyboard users: the focused item comes to the top so it's never hidden.
   *
   * @param {FocusEvent} event
   */
  #onFocusIn = (event) => {
    const item = event.target instanceof Element ? event.target.closest('.table-item') : null;
    if (item instanceof HTMLElement) item.style.zIndex = String(++this.#topZ);
  };

  /**
   * @param {Event} event
   */
  #onBlockSelect = (event) => {
    const target = event.target instanceof Element ? event.target : null;
    const item = target?.closest('.table-item');
    if (item instanceof HTMLElement && this.contains(item)) item.style.zIndex = String(++this.#topZ);
  };
}

/**
 * @param {number} min
 * @param {number} max
 */
function random(min, max) {
  return min + Math.random() * (max - min);
}

/**
 * @param {number} value
 * @param {number} min
 * @param {number} max
 */
function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

/**
 * Fisher–Yates shuffle (returns the same array, shuffled).
 *
 * @template T
 * @param {T[]} array
 * @returns {T[]}
 */
function shuffled(array) {
  for (let i = array.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [array[i], array[j]] = /** @type {[T, T]} */ ([array[j], array[i]]);
  }
  return array;
}

if (!customElements.get('print-table')) {
  customElements.define('print-table', PrintTable);
}
