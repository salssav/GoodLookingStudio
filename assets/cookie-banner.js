/**
 * <cookie-banner>: the theme's own cookie banner (sections/cookie-banner.liquid),
 * connected to Shopify's consent system (the Customer Privacy API), so Shopify's
 * analytics / marketing cookies follow the visitor's choice.
 *
 * - Shows only when Shopify says consent is still needed for this visitor
 *   (shouldShowBanner(): e.g. in the EU, and only until they have chosen).
 * - Accept: consent to everything, a quick "OK" stamp, then it goes.
 *   Decline: no consent, it goes at once.
 * - Any [data-cookie-settings] button (the footer's "Cookie settings") opens it
 *   again to change the choice.
 * - Theme editor: shown while its section is selected, so its text can be edited.
 *
 * Shopify's own banner (Settings > Customer privacy) must be turned off in admin.
 * Without JS nothing shows, and Shopify treats the visitor as not having consented.
 */

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

/** How long the "OK" stamp stays before the banner goes, ms. */
const STAMP_TIME = 650;

/** Where the visitor's choice is remembered in the browser ("accepted" / "declined"). */
const CHOICE_KEY = 'gls-cookie-choice';

/**
 * Has this visitor already chosen? Remembered by us (localStorage), or known to
 * Shopify (currentVisitorConsent: '' = not asked yet, 'yes' / 'no' = chosen).
 * Dec 16, 2026: shouldShowBanner() alone brought the banner back on every page.
 *
 * @param {any} privacy
 */
function hasChosen(privacy) {
  try {
    if (localStorage.getItem(CHOICE_KEY)) return true;
  } catch (error) {
    // Storage blocked: rely on Shopify's answer below.
  }
  const consent = privacy.currentVisitorConsent?.();
  return Boolean(consent) && ['analytics', 'marketing', 'preferences'].some((key) => consent[key] === 'yes' || consent[key] === 'no');
}

/**
 * Loads Shopify's Customer Privacy API (once) and resolves with it.
 *
 * @returns {Promise<any>}
 */
function loadCustomerPrivacy() {
  const shopify = /** @type {any} */ (window).Shopify;
  if (shopify?.customerPrivacy) return Promise.resolve(shopify.customerPrivacy);
  return new Promise((resolve, reject) => {
    if (typeof shopify?.loadFeatures !== 'function') {
      reject(new Error('Shopify.loadFeatures is not available'));
      return;
    }
    shopify.loadFeatures([{ name: 'consent-tracking-api', version: '0.1' }], (/** @type {unknown} */ error) => {
      if (error || !shopify.customerPrivacy) reject(error ?? new Error('No customerPrivacy'));
      else resolve(shopify.customerPrivacy);
    });
  });
}

class CookieBanner extends HTMLElement {
  /** @type {AbortController | null} */
  #listeners = null;
  /** @type {any} */
  #privacy = null;
  /** @type {number | undefined} */
  #stampTimer;
  /** @type {HTMLElement | null} the button that reopened it (gets focus back) */
  #opener = null;

  connectedCallback() {
    this.#listeners = new AbortController();
    const { signal } = this.#listeners;

    this.querySelector('[data-cookie-accept]')?.addEventListener('click', () => this.#choose(true), { signal });
    this.querySelector('[data-cookie-decline]')?.addEventListener('click', () => this.#choose(false), { signal });
    this.addEventListener(
      'keydown',
      (event) => {
        // Escape only closes it when reopened from "Cookie settings" (a choice is already made).
        if (event.key === 'Escape' && this.#opener) this.#hide();
      },
      { signal }
    );

    // Theme editor: show it while its section is selected.
    if (/** @type {any} */ (window).Shopify?.designMode) {
      const mine = (/** @type {Event} */ event) =>
        /** @type {CustomEvent} */ (event).detail?.sectionId === this.dataset.sectionId;
      document.addEventListener('shopify:section:select', (event) => mine(event) && this.#show(null), { signal });
      document.addEventListener('shopify:section:deselect', (event) => mine(event) && this.#hide(), { signal });
      return;
    }

    loadCustomerPrivacy()
      .then((privacy) => {
        if (!this.isConnected) return;
        this.#privacy = privacy;

        // The footer's "Cookie settings" link: visible (and working) now that the API is here.
        document.querySelectorAll('[data-cookie-settings]').forEach((button) => {
          if (!(button instanceof HTMLElement)) return;
          button.hidden = false;
          button.addEventListener('click', () => this.#show(button), { signal });
        });

        if (privacy.shouldShowBanner?.() && !hasChosen(privacy)) this.#show(null);
      })
      .catch(() => {
        // No consent API (e.g. local preview without it): no banner.
      });
  }

  disconnectedCallback() {
    this.#listeners?.abort();
    this.#listeners = null;
    clearTimeout(this.#stampTimer);
  }

  /** @param {HTMLElement | null} opener - the "Cookie settings" button, when opened on request: focus moves in */
  #show(opener) {
    clearTimeout(this.#stampTimer);
    this.classList.remove('is-stamped');
    this.#opener = opener;
    this.hidden = false;
    if (opener) this.querySelector('button')?.focus();
  }

  #hide() {
    const hadFocus = this.contains(document.activeElement);
    this.hidden = true;
    this.classList.remove('is-stamped');
    if (hadFocus) this.#opener?.focus();
    this.#opener = null;
  }

  /** @param {boolean} accepted */
  #choose(accepted) {
    try {
      // Not from the theme editor's preview: a test click there would hide it on the site.
      if (!(/** @type {any} */ (window).Shopify?.designMode)) {
        localStorage.setItem(CHOICE_KEY, accepted ? 'accepted' : 'declined');
      }
    } catch (error) {
      // Storage blocked: Shopify's own record of the choice still applies.
    }
    const privacy = this.#privacy;
    if (privacy) {
      privacy.setTrackingConsent(
        { analytics: accepted, marketing: accepted, preferences: accepted, sale_of_data: accepted },
        () => {}
      );
    }

    if (!accepted || reducedMotion.matches || !this.querySelector('.cookie-banner__stamp')) {
      this.#hide();
      return;
    }
    this.classList.add('is-stamped');
    this.#stampTimer = window.setTimeout(() => this.#hide(), STAMP_TIME);
  }
}

if (!customElements.get('cookie-banner')) {
  customElements.define('cookie-banner', CookieBanner);
}
