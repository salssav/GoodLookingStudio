# GoodLooking Studio – Shopify theme

## What this project is
Website for **GoodLooking Studio**: Tibo's one-person graphic design and clothing production studio in Lisbon (graphic design, screen printing, embroidery), plus a small merch shop.
- **Launch date: December 15, 2026.** Prefer simple, solid solutions over ambitious ones that risk the deadline.
- Built by Valentina (UX/UI + creative coding). This is also her web dev portfolio piece, so the code should be clean, well structured and well commented.
- Tibo is the designer: he decides fonts, colours, logo and illustrations. Never hard-code those. Expose them as theme settings.

## Hand-off: Tibo must be independent (key requirement)
After launch Tibo edits the site himself, without Valentina. Build every feature so he can add, remove, reorder and edit it in the theme editor.
- All copy, images, links, projects, services and steps live in section/block settings, never in code.
- Repeating content (projects, services, steps, brands, form questions) = blocks he can add/reorder.
- Use clear setting labels and `info` help text written for a designer, not a developer.
- Sensible defaults and presets, so a newly added section already looks right.
- Every image setting must look good with **any** image: no fixed crops that break with his photos, and a tidy empty state before images are added.

## Stack and setup
- Shopify Online Store 2.0 theme based on **Horizon 4.5.0** (Liquid, JSON templates, sections, theme blocks in `blocks/`).
- **Read `AGENTS.md` first and follow it.** It contains Shopify's own conventions for this theme.
- Store: `gi6k1d-14.myshopify.com`
- Repo: `github.com/salssav/GoodLookingStudio`, branch `main`. This branch is connected to the Shopify theme **GoodLookingStudio/main**, which is the preview Tibo uses.
- Vanilla JS and CSS only. No frameworks, no build step. Add a small library only if there's a clear reason, and ask first.

## Workflow rules
- Local preview: `shopify theme dev --store gi6k1d-14.myshopify.com`
- Ship changes with `git add` / `git commit` / `git push`. Shopify syncs from GitHub.
- **Never run `shopify theme push` or `shopify theme publish`.** Never publish any theme.
- Run `git pull` before starting. Tibo may have edited content in the theme editor, which commits to GitHub.
- Don't edit `config/settings_data.json` or `templates/*.json` by hand unless asked. They hold Tibo's editor content.
- Run `shopify theme check` before committing and fix any errors.
- Small, focused commits with clear messages.

## Code conventions (established Dec 2, 2026)
- **Studio sections** (pages: `services`, `recent-work`, `about`, `project-request`; home: `work-collage` (image-only); extra, addable anywhere: `services-snapshot`, `steps`, `brands`, `cta`) share: `studio-styles` (CSS owner), `studio-section-header` (label + headline + intro; h1 when first section on a page template, else h2) and `studio-image`.
- **All studio images go through `snippets/studio-image.liquid`.** The halftone effect gets added there, once.
- **Translations:** our keys live under a top-level `gls` namespace in every locale file. Editor labels: English + French (Tibo's admin is in French). Storefront strings: EN/FR/PT. Every locale file needs the keys (Theme Check `MatchingTranslations`).
- **Page handles** the theme expects: `services`, `recent-work`, `about`, `lets-get-to-work` (each page uses the template of the same name). The sticker and service buttons fall back to `/pages/lets-get-to-work`.
- Locale files must stay LF line endings.
- **Header:** `sections/studio-header.liquid` (one line of text: name/logo, menu, "Cart (n)"; optional see-through blend) replaces Horizon's header and announcement bar in `header-group.json`. It reuses Horizon's `<cart-icon>`/`cart-bubble` and opens the cart drawer via `on:click="#cart-drawer/toggle"`. Never bring back the icon-row Shopify look.

## Design principles
- **Professional but fun and personal.** It's one person, not an agency. Copy is in first person: "Let's talk about your project."
- **Tibo's name appears only on the About page.** Never in defaults, presets, templates, alt text fallbacks or storefront strings anywhere else.
- **English is the main storefront language** (store default language set in Shopify admin; theme copy and defaults in English).
- **Straight to it:** no hero image, intro video or loading screen.
- **The work carries the vibe.** The layout stays simple so Tibo's colourful work and images stand out.
- **2D and print-inspired.** No 3D.
- It must **not feel like a generic Shopify store.**
- Mobile-first, fast, accessible. Respect `prefers-reduced-motion`.
- **Everything editable in the theme editor:** texts, images, links, colours, on/off toggles for effects.

## Visual direction
**In one line:** a print studio's table, not a website template. Bold, colourful work on a calm, simple layout, with playful details that feel hand-made and 2D.

**Rules**
- **Images are the hero.** Big, bright, edge-to-edge or loosely collaged. The layout and UI stay quiet (lots of space, simple grid, few colours) so the work pops.
- **Typography does the heavy lifting.** Big, confident headlines in Tibo's chosen font; simple, readable body text. Use type as a graphic element, not just labels.
- **Print language everywhere:** halftone dots, ink colours, slight off-register, stickers, stitches, tickets and labels. Use it in details, never as clutter.
- **Playful but controlled:** one signature interaction (halftone) plus a few small surprises. Nothing should block reading or shopping.
- **Personal:** first-person copy, Tibo's face and hands in the studio, real process photos rather than stock.
- **Flat and 2D:** no 3D, no glassmorphism, no heavy shadows or gradients. Clear edges, solid colours, visible grid.
- **Avoid:** generic Shopify look (standard banners, carousels, "Shop now" heroes, rounded-card templates), dark-agency minimalism with no colour, too many animations at once.

**References**: each one is for one specific thing, not to copy the whole look.

| Site | Take this | Leave this |
| --- | --- | --- |
| https://quentinchambry.com | Very visual; images that pop; small playful interactions that reward exploring | n/a, it's the closest to the overall energy |
| https://ppc.space | A print studio like GoodLooking: services explained very clearly, professional and trustworthy | The more corporate tone; GoodLooking is more personal. Their complex request builder (we use a simple Q&A form instead) |
| https://jonathancastro.pe | A **fixed element** that stays on screen (our "Let's get to work" sticker); a homepage that goes straight to the point with no hero or intro | n/a |
| https://jetserviceworldwide.com | Proof that a Shopify site doesn't have to feel like Shopify | **Its mouse/cursor interaction: don't reuse it.** GoodLooking must feel different (that's why halftone was chosen) |
| https://www.carpetco.us | Shop: clean product grid, big product photos, clear and simple product info | n/a |

## Brand assets and content (status: pending from Tibo)
Fonts, colour palette, logo, illustrations, stickers and all photos/copy are coming from Tibo (expected the week of Dec 2, 2026).
- **Build structure first, with neutral placeholders**, so dropping in his assets is a settings/editor change, not a code change.
- Fonts and colours use Horizon's existing settings (Typography font pickers, Colors → colour schemes). Don't duplicate them.
- If his font isn't in Shopify's font library, use the theme's custom-font setting (font file uploaded to Shopify Files, URL pasted in settings).
- Placeholder content must be obviously placeholder (e.g. "Project title", Shopify placeholder SVGs), never fake real-looking content.

## Sitemap
1. **Home (decided Dec 3, 2026): a full, image-only collage.** No header text, no intro, no titles or captions on the images. The page opens straight on Tibo's work, and halftone is the interaction. Section `work-collage` (images = `_collage-image` blocks, optional links). The draggable "print table" was tried and dropped; the earlier stacked text sections were "super generic".
2. **Services:** one block per service with examples, what's included, minimums, and a "start a project" button.
3. **Recent Work:** **one long page** (decided). One section, one block per project (images, client, what was done, technique). Tibo adds/reorders projects as blocks. Individual project pages may come after launch.
4. **Shop:** simple grid of big product photos; product pages show garment, fit, sizes and technique.
5. **Let's get to work:** a simple question-and-answer project request form (see Form notes).
6. **About:** Tibo's story (France → Lisbon), photo, how he works.

**Fixed element:** a "Let's get to work" sticker/button that stays on screen on every page.

## Signature interaction: HALFTONE (decided)
Images turn into print-style halftone dots. This is the site's "wow" moment.

**Behaviour**
- **Hover (desktop):** around the cursor, the image turns into halftone dots, like a magnifier showing the print underneath. The dots ease back to the normal image when the cursor leaves.
- **Reveal (all devices):** when an image scrolls into view, it starts as coarse dots that shrink and fill in until the full photo appears. This is the touch/mobile version.
- With `prefers-reduced-motion`: show the normal image, with no animation.
- **Built (Dec 3, 2026):** `assets/halftone.js` (`<halftone-image>`, Canvas 2D) wraps images in `snippets/studio-image.liquid`; settings in Theme settings → Halftone; script loaded once from `layout/theme.liquid`. Touch: dots follow the finger (press + move). Reveal only plays for images that start off-screen.

**Implementation**
- A reusable component: one JS file in `assets/` (e.g. `halftone.js`) and one snippet that any image can use (e.g. a `halftone-image` snippet or a theme block). It should work on any image section without special files from Tibo.
- Use `<canvas>`: sample the brightness of a grid of cells and draw a dot sized by brightness. Start with Canvas 2D; move to WebGL only if performance needs it.
- Performance: use `IntersectionObserver` so only visible images animate; use `requestAnimationFrame`; scale for `devicePixelRatio`; cap the canvas size; lazy-load the images.
- Shopify CDN images: set `crossOrigin = "anonymous"` so the canvas can read pixels. If that fails, fall back to the plain image.
- The plain `<img>` must always be in the HTML (for SEO, accessibility, and a no-JS fallback). The canvas is a visual layer on top.
- **Theme settings** (global, with optional per-section overrides): on/off, dot size, dot shape (circle/square), ink colour(s) (single ink vs full colour), hover radius, reveal speed.

## Smaller details
- **Embroidery cursor:** a short trail of stitches that follows the mouse and fades. **Only in the Embroidery service section.** Desktop only; off with reduced motion. Nice-to-have: cut if time is short.
- **Form ticket:** after the "Let's get to work" form is submitted, a work-order "ticket" shows a summary of the answers with a "RECEIVED" stamp.

## Form notes (decided: simple Q&A)
No product builder, quantities picker or design tool on the site. Just a friendly, simple set of questions, sent with **Shopify's native contact form** (arrives in Tibo's email).
- Each question is a **block** so Tibo can add, remove, reword and reorder questions himself (types: short text, long text, email, choice/radio, checkboxes, dropdown, URL).
- Suggested starting questions: what do you need (design / screen printing / embroidery / design + production / not sure), tell me about the project, rough quantities, deadline, budget range, name, email, brand / socials, a link to files or references.
- **Files:** no uploads. An optional "link to your files (WeTransfer, Drive…)" URL question.
- Works without JavaScript (plain form submit). JS only adds niceties (the ticket).

## Open decisions (check with Valentina)
- Fonts and colour palette (coming from Tibo this week)
