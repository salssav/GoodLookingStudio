import { Component } from '@theme/component';
import { mediaQueryLarge } from '@theme/utilities';

/**
 * <scatter-gallery>: the home page gallery, thrown across the page.
 *
 * Liquid renders the images as a loose column (phones, no JS). On desktop this
 * component lays them out freely: random sizes, random spots on a loose grid,
 * some empty gaps, some slight overlaps. Each visit gets a new arrangement.
 *
 * Every image keeps its own random "personality" (size, offset, slot) for the
 * whole visit, so resizing the window re-flows the same arrangement instead of
 * reshuffling it under the visitor's cursor.
 *
 * @typedef {object} ScatterGalleryRefs
 * @property {HTMLElement} list - The <ul> holding the images.
 * @property {HTMLElement[]} [items] - The gallery items.
 *
 * @extends {Component<ScatterGalleryRefs>}
 */
class ScatterGallery extends Component {
  requiredRefs = ['list'];

  /** Target column width in px; the number of columns follows the page width. */
  static COLUMN_WIDTH = 300;

  /** Extra empty slots (as a share of the images), so the page has odd gaps. */
  static GAP_SHARE = 0.35;

  /** @type {AbortController | null} */
  #listeners = null;

  /** @type {ResizeObserver | null} */
  #resize = null;

  /** @type {WeakMap<HTMLElement, { scale: number, dx: number, dy: number, slot: number }>} */
  #traits = new WeakMap();

  #frame = 0;
  #lastWidth = 0;

  connectedCallback() {
    super.connectedCallback();

    this.#listeners = new AbortController();
    mediaQueryLarge.addEventListener('change', this.#schedule, { signal: this.#listeners.signal });

    // Images change height as they load; re-flow once they do.
    this.addEventListener('load', this.#schedule, { capture: true, signal: this.#listeners.signal });

    this.#resize = new ResizeObserver(() => {
      if (this.refs.list.clientWidth !== this.#lastWidth) this.#schedule();
    });
    this.#resize.observe(this.refs.list);

    this.#layout();
  }

  updatedCallback() {
    super.updatedCallback();
    this.#layout();
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    this.#listeners?.abort();
    this.#resize?.disconnect();
    cancelAnimationFrame(this.#frame);
    this.#listeners = null;
    this.#resize = null;
  }

  #schedule = () => {
    cancelAnimationFrame(this.#frame);
    this.#frame = requestAnimationFrame(() => this.#layout());
  };

  #layout() {
    const { list } = this.refs;
    const items = this.refs.items ?? [];

    if (!mediaQueryLarge.matches || items.length === 0) {
      this.removeAttribute('data-scattered');
      list.style.removeProperty('height');
      return;
    }

    this.setAttribute('data-scattered', '');
    const width = list.clientWidth;
    if (!width) return;
    this.#lastWidth = width;

    const columns = Math.max(3, Math.round(width / ScatterGallery.COLUMN_WIDTH));
    const cellWidth = width / columns;
    const slotCount = Math.ceil(items.length * (1 + ScatterGallery.GAP_SHARE));
    const slots = this.#slotsFor(items, slotCount);

    // Row heights grow with what lands in them, so tall images push the next row down.
    /** @type {number[]} */
    const rowBottoms = [];
    let galleryHeight = 0;

    items.forEach((item, index) => {
      const traits = this.#traitsFor(item, index, slots);
      const column = traits.slot % columns;
      const row = Math.floor(traits.slot / columns);

      const itemWidth = Math.min(width, cellWidth * traits.scale);
      item.style.setProperty('--w', `${itemWidth}px`);

      // Measure the height at this width (image has width/height attributes, so it's known).
      const itemHeight = item.offsetHeight || itemWidth * 1.25;

      const rowTop = row === 0 ? 0 : (rowBottoms[row - 1] ?? 0) - cellWidth * 0.15;
      const x = clamp(column * cellWidth + traits.dx * cellWidth, 0, width - itemWidth);
      const y = Math.max(0, rowTop + traits.dy * cellWidth);

      item.style.setProperty('--x', `${x}px`);
      item.style.setProperty('--y', `${y}px`);

      rowBottoms[row] = Math.max(rowBottoms[row] ?? 0, y + itemHeight);
      galleryHeight = Math.max(galleryHeight, y + itemHeight);
    });

    list.style.height = `${Math.ceil(galleryHeight)}px`;
  }

  /**
   * Picks which grid slots get an image (the rest stay empty), in reading order
   * so the DOM / keyboard order still roughly follows the page top to bottom.
   *
   * @param {HTMLElement[]} items
   * @param {number} slotCount
   */
  #slotsFor(items, slotCount) {
    // Reuse the slots chosen earlier this visit, unless images were added or removed.
    const known = items.map((item) => this.#traits.get(item)?.slot);
    if (known.every((slot) => slot !== undefined) && new Set(known).size === items.length) {
      return /** @type {number[]} */ (known);
    }

    const all = shuffled([...Array(slotCount).keys()]);
    return all.slice(0, items.length).sort((a, b) => a - b);
  }

  /**
   * @param {HTMLElement} item
   * @param {number} index
   * @param {number[]} slots
   */
  #traitsFor(item, index, slots) {
    const slot = slots[index] ?? index;
    let traits = this.#traits.get(item);
    if (!traits) {
      traits = {
        // Mostly medium, sometimes small, sometimes big.
        scale: pick([0.6, 0.75, 0.85, 0.85, 1, 1, 1.15, 1.4, 1.7]),
        dx: random(-0.2, 0.45),
        dy: random(-0.1, 0.5),
        slot,
      };
      this.#traits.set(item, traits);
    }
    traits.slot = slot;
    return traits;
  }
}

/**
 * @param {number} min
 * @param {number} max
 */
function random(min, max) {
  return min + Math.random() * (max - min);
}

/**
 * @template T
 * @param {T[]} options
 * @returns {T}
 */
function pick(options) {
  return /** @type {T} */ (options[Math.floor(Math.random() * options.length)]);
}

/**
 * @param {number} value
 * @param {number} min
 * @param {number} max
 */
function clamp(value, min, max) {
  return Math.min(Math.max(value, min), Math.max(min, max));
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

if (!customElements.get('scatter-gallery')) {
  customElements.define('scatter-gallery', ScatterGallery);
}
