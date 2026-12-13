# GoodLooking Studio – Shopify theme

## What this project is
Website for **GoodLooking Studio**: Tibo's one-person graphic design and clothing production studio in Lisbon (graphic design, screen printing, embroidery), plus a small merch shop.
- **Launch date: December 15, 2026.** Prefer simple, solid solutions over ambitious ones that risk the deadline.
- Built by Valentina (UX/UI + creative coding). This is also her web dev portfolio piece, so the code should be clean, well structured and well commented.
- Tibo is the designer: he decides fonts, colours, logo and illustrations, but **Valentina implements them in code** (she is providing the typography). Tibo does not get design settings.

## Hand-off: Tibo must be independent (key requirement)
After launch Tibo edits the site himself, without Valentina. Build every feature so he can add, remove, reorder and edit it in the theme editor.
- All copy, images, links, projects, services and steps live in section/block settings, never in code.
- Repeating content (projects, services, steps, brands, form questions) = blocks he can add/reorder.
- Use clear setting labels and `info` help text written for a designer, not a developer.
- Sensible defaults and presets, so a newly added section already looks right.
- Every image setting must look good with **any** image: no fixed crops that break with his photos, and a tidy empty state before images are added.
- Settings are content-only (see Design principles): no style/design settings in sections, blocks or Theme settings.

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
- **After pulling, check `shopify[bot]` commits ("Update from Shopify ...") for CODE changes** (`assets/`, `sections/*.liquid`, `blocks/`, `snippets/`, `locales/`, `config/settings_schema.json`, `layout/`). Editor saves should only touch content (`templates/*.json`, `sections/*-group.json`, `config/settings_data.json`). On Dec 3, 2026 an editor save wrote an older copy of the code back to main and undid three commits (fixed in 1d09ad6). If it happens: restore the code files from the last good commit, keep the content files from the bot commit.
- Don't edit `config/settings_data.json` or `templates/*.json` by hand unless asked. They hold Tibo's editor content.
- Run `shopify theme check` before committing and fix any errors.
- **If a pushed change doesn't show on the preview** after a few minutes, check what Shopify actually has (preview's compiled_assets/styles.css, or a read-only `shopify theme pull --only <file>` into a temp folder). On Dec 9, 2026 Shopify's GitHub sync silently skipped one push (b4f50c5); an empty commit (`git commit --allow-empty`) + push made it sync within a minute.
- Small, focused commits with clear messages.

## Code conventions (established Dec 2, 2026)
- **Studio sections** (pages: `services`, `recent-work`, `about`, `project-request`; home: `work-collage` (image-only); extra, addable anywhere: `services-snapshot`, `steps`, `brands`, `cta`, `studio-text` (big bold heading + normal text)) share: `studio-styles` (CSS owner), `studio-section-header` (label + headline + intro; h1 when first section on a page template, else h2) and `studio-image`.
- **All studio images go through `snippets/studio-image.liquid`.** The halftone effect gets added there, once.
- **Videos (Dec 8, 2026):** uploaded to Shopify (Content > Files or the block's video picker), never to `assets/`. Rendered by `snippets/studio-video.liquid` (picks the MP4 closest to 1280px, poster = preview image, wrapped in <halftone-image>); `assets/studio-video.js` plays them only on screen (muted, loop; never with reduced motion) and PAINTS the frames onto a <canvas class="studio-video__screen">; the <video> itself is parked 1x1px, transparent, so no browser/extension can put hover buttons on it (decided Dec 8, 2026: no buttons ever) (Opera/extension skip/timer buttons were showing; decided Dec 8, 2026: no buttons ever). Poster = screen background until the first frame. No-JS: the plain video shows. `halftone.js` reads the playing frame (~8/s while the square or phone reveal shows). Home gallery block `_collage-image` has a Video setting that replaces the image. Shopify's video CDN allows reading frames (halftone confirmed working on a real upload, Dec 8).
- **Every block needs `presets`** in its schema, or Shopify hides it from "Add block" ("no blocks available"). Fixed for all studio blocks Dec 8, 2026.
- **Translations:** our keys live under a top-level `gls` namespace in every locale file. Editor labels: English + French (Tibo's admin is in French). Storefront strings: EN/FR/PT. Every locale file needs the keys (Theme Check `MatchingTranslations`).
- **Services page content (Dec 12, 2026):** Tibo's Screenprinting / Embroidery / DTF sections live in `page.services.json` (they had landed in the default `page.json`, which made every page on the default template show them). The pages are on the DEFAULT template in admin (Tibo seems to have switched them; Valentina prefers not to change it), so since Dec 12 the layout picks content by page handle for default-template pages: /pages/services renders the section group `sections/services-page.json` (Tibo's sections), /pages/recent-work renders `sections/recent-work-page.json` (the playground), right after content_for_layout in layout/theme.liquid. Editable in the theme editor on those pages. If a page is later set to its own template (page.services.json / page.recent-work.json still exist with copies), the template wins and the group is skipped: keep this in mind so content isn't edited in two places.
- **Page handles** the theme expects: `services`, `recent-work`, `about`, `lets-get-to-work` (each page uses the template of the same name). The sticker and service buttons fall back to `/pages/lets-get-to-work`.
- Locale files must stay LF line endings.
- **Header:** `sections/studio-header.liquid` (one line of text: name/logo + menu; no cart link, no icons; sticky, see-through blend). **Phones:** name top left + three-bar menu button top right (bigger + 2px solid bars since Dec 9, 2026: --bars-width/--bars-thickness/--bars-gap; the word "Menu" was tried and dropped) (native `<details>`, `assets/mobile-menu.js` adds Escape / scroll lock / close-on-link) opening a full-screen panel of big links, like jetserviceworldwide.com replaces Horizon's header and announcement bar in `header-group.json`. The cart drawer opens automatically on add-to-cart (`auto_open_cart_drawer`), since there's no cart link. Never bring back the icon-row Shopify look.
- **No rounded corners anywhere:** global `border-radius: 0 !important` at the end of `assets/base.css` (buttons, inputs, swatches, badges, footer email field...). No round buttons or containers in new work either.

## Design principles
- **Professional but fun and personal.** It's one person, not an agency. Copy is in first person: "Let's talk about your project."
- **Tibo's name appears only on the About page.** Never in defaults, presets, templates, alt text fallbacks or storefront strings anywhere else.
- **English is the main storefront language** (store default language set in Shopify admin; theme copy and defaults in English).
- **Straight to it:** no hero image, intro video or loading screen.
- **The work carries the vibe.** The layout stays simple so Tibo's colourful work and images stand out.
- **2D and print-inspired.** No 3D.
- It must **not feel like a generic Shopify store.**
- Mobile-first, fast, accessible. Respect `prefers-reduced-motion`.
- **No section titles (decided Dec 3, 2026).** Sections have no visible label/headline; the current menu item is underlined (no black block) and says where you are. Each page keeps a visually hidden `<h1>` (page title) via `snippets/studio-section-header.liquid`.
- **The editor is for content only (decided Dec 3, 2026).** Tibo can add, remove, reorder and edit texts, images, links and blocks. No design settings for him: no colours, fonts, spacing, sizes, effect toggles or effect tuning. Design values live in code (CSS / JS constants). Horizon's own Theme settings stay as they are, but don't add new ones.

## Visual direction
**In one line:** a print studio's table, not a website template. Bold, colourful work on a calm, simple layout, with playful details that feel hand-made and 2D.

**Rules**
- **Images are the hero.** Big, bright, edge-to-edge or loosely collaged. The layout and UI stay quiet (lots of space, simple grid, few colours) so the work pops.
- **Typography does the heavy lifting.** Big, confident headlines in Tibo's chosen font; simple, readable body text. Use type as a graphic element, not just labels.
- **Print language everywhere:** halftone dots, ink colours, slight off-register, stickers, stitches, tickets and labels. Use it in details, never as clutter.
- **Page transition (Dec 12, 2026): the SQUEEGEE** (Valentina's demo): clicking a link to another page pulls a squeegee across, printing the frog pattern (`assets/squeegee-print.png`, 1-bit, 109 KB; blade `assets/squeegee-blade.svg`), then the new page opens under the print and the squeegee wipes it off. `snippets/squeegee-transition.liquid` (rendered in the head for the covered first paint + first in <body>) and `assets/squeegee-transition.js`. HAND-PULLED but steady (Dec 12): the demo's look (12 stepped positions a second, ease in-out, small random tilt + shake, 700 ms) with the frames pre-computed and played by the Web Animations API on the compositor, so the hand-over from the old page to the new one doesn't stutter. A fully smooth 60 fps version was tried and rejected as "too smooth and perfect". Off in the theme editor, for reduced motion, modified clicks, other sites, same-page anchors, checkout. Reliability (Dec 12, "sometimes incomplete"): the print is fetched + decoded ~600 ms after the page appears (it used to wait for window load, which is slow with videos, so quick clicks pulled over a blank print) and a click waits up to 400 ms for it; the arriving-covered rules are also inline in the head; a click during the wipe-in now interrupts it and leaves (it used to be swallowed).
- **Playful but controlled: two "wow" interactions (decided Dec 3, 2026; the squeegee transition and the Recent Work playground were added by Valentina on Dec 12):** 1) the halftone loupe on images, 2) the bouncing logo on every page since Dec 9, 2026 (EXCEPT Recent Work for now, Dec 12, while the playground is worked on: template.suffix OR page.handle 'recent-work' in layout/theme.liquid) (DVD-screensaver style, `assets/bouncing-logo.js`, markup/CSS in `snippets/bouncing-logo.liquid`, rendered once from `layout/theme.liquid`; the 9 versions are listed in that snippet): it switches to the next version of Tibo's logo on every wall bounce (9 PNGs `assets/bounce-logo-1…9-*.png`, trimmed, transparent; #1 GLS is the MAIN logo shown first). Every version gets the same visual area so they read about the same size; only the main logo loads with the page. No other effects (no reveal / squeegee, no sticker). Nothing should block reading or shopping.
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
- **Font: Helvetica (Dec 9, 2026; tried Ronzino, then Inter).** System stack "Helvetica Neue", Helvetica, Arial (Helvetica has no free web licence; Windows/Android show Arial), nothing downloaded. Other options kept: Both self-hosted (SIL OFL 1.1): Inter variable `assets/inter-variable*.woff2` (fontsource Latin subset, every weight 100-900, family name "Inter Studio" so it never clashes with Horizon's settings Inter) and Ronzino `assets/ronzino-*.woff2` (400/500/700 + obliques). Switch with `site_font` ('helvetica' / 'inter' / 'ronzino') at the top of `snippets/studio-fonts.liquid`; only the chosen one is preloaded/downloaded. It overrides the four `--font-*--family` variables, so Theme settings fonts don't matter. Neue Haas Grotesk was asked about: paid (Adobe Fonts web project or Monotype web licence needed). No font settings for Tibo.
- Placeholder content must be obviously placeholder (e.g. "Project title", Shopify placeholder SVGs), never fake real-looking content.

## Sitemap
1. **Home (updated Dec 9, 2026): "THE STUDIO" intro (`studio-text`, big bold heading + short text, first section; carries the hidden h1; the block sits on the RIGHT, every line right-aligned to the right page margin, phones too) above the image/video gallery.** Valentina asked for this intro, an exception to "no section titles" / "straight to it". Desktop: `--gallery-columns` images per row in `sections/work-collage.liquid` (2; three per row was tried Dec 8 and dropped), each a different share of its column, side and drop from an 8-step nth-child pattern in `_collage-image` (like the World page on jetserviceworldwide.com, but 2 per row); never taller than 80svh.2× row height. Phones: ONE image per screen (≤88vw wide, ≤72svh tall, 22svh gaps). No text, no titles. Section `work-collage`, blocks `_collage-image` (image + optional link).
2. **Services:** one block per service with examples, what's included, minimums, and a "start a project" button.
3. **Recent Work (Dec 12, 2026): a draggable PLAYGROUND** (`work-playground` section + `_playground-project` blocks, `assets/work-playground.js`; inspired by quentinchambry.com): photos scattered at random sizes/tilts, drag them around; click opens a panel sliding in from the right (~50% wide, full width on phones) with title, client, year, story, techniques and a link to Services (default /pages/services); X / Escape / click on the table closes. FULL SCREEN (Dec 12): the table is 100svh and slides up under the see-through menu (negative margin = header height); photos start below the menu. Computers (Dec 13): the table is position: FIXED, inset 0 (exactly the screen, independent of menu height or anything else on the page, adds no page height; the earlier in-flow 100svh + negative-margin version still left a gap and scroll on the real site), ABOVE the menu layer (z-index --layer-sticky + 1) so photos can be dragged over the menu; the table itself has pointer-events: none (only photos catch the mouse, clicks elsewhere reach the menu); the page doesn't scroll (html/body overflow hidden via :has). Phones: table stays under the menu (full-screen phone menu). The panel is moved to <body> by the script and sits on top of everything (z-index 2147482000, only the squeegee above), full height. No halftone on these photos (dragging). TEMP test media: a project with no photo shows one of the 9 bouncing-logo PNGs (by its block number) until real photos are added. The old one-long-page `recent-work` section is kept in the template, hidden. Earlier: **one long page** (decided). One section, one block per project (images, client, what was done, technique). Tibo adds/reorders projects as blocks. Individual project pages may come after launch.
4. **Shop:** simple grid of big product photos; product pages show garment, fit, sizes and technique.
5. **Let's get to work:** a simple question-and-answer project request form (see Form notes).
6. **About:** Tibo's story (France → Lisbon), photo, how he works.

**No fixed sticker** (the "Let's get to work" sticker was removed Dec 3, 2026). The request page is reached from the menu and the service / CTA buttons (fallback `/pages/lets-get-to-work`).

## Signature interaction: HALFTONE (decided)
Images turn into print-style halftone dots. This is the site's "wow" moment.

**Behaviour**
- **Hover (desktop):** around the cursor, the image turns into halftone dots, like a magnifier showing the print underneath. The dots ease back to the normal image when the cursor leaves.
- **Reveal (all devices):** when an image scrolls into view, it starts as coarse dots that shrink and fill in until the full photo appears. This is the touch/mobile version.
- With `prefers-reduced-motion`: show the normal image, with no animation.
- **Current (Dec 4, 2026): square screen-print window, canvas per image** (`assets/halftone.js`): a clean rectangle follows the pointer smoothly and shows the same image as halftone dots in max 4 inks separated from the image's own colours (white = paper; transparent PNGs never print black). Dots are ROUND (slightly oval/uneven ellipses, not polygons) on a tight 4.5px screen so it reads like a real print. Imperfection is fixed in place (derived from dot position, never time): uneven sizes, small dots dropping out, softly patchy coverage. **Touch screens also get a SCROLL-LINKED reveal (Dec 4, 2026):** an image coming up from the bottom of the screen is a coarse rough halftone of itself and resolves into the photo as its centre reaches 60% down the screen (revealDoneAt, Dec 9: always clear by the middle; it used to finish exactly at the middle and phones showed leftover dots), or 70% down / just before the page ends for the last media that can't scroll that far (revealDoneAtEnd). Uses visualViewport height Timing (approved Dec 4, 2026): 14 steps, print solid until ~65% of the way to the centre, then a linear fade, with 2 extra in-between layers in the last step (20% → 14% → 7% → photo). Starts coarse and fills in WITHOUT moving any dot: it steps through coarser versions of the same dot screen (every 3rd point until 25%, every 2nd until 50%, then every point), so big dots shrink in place and new ones appear between them. Never change the spacing smoothly: that slid the whole print towards the top-left corner, where the dot screen is anchored. Rejected: an evenly spread reveal ("barely visible, too fast") and an eased 21-layer blend ("still feels off"). **Phones: the home gallery's FIRST item shows no halftone** (Dec 9, 2026) via ONE CSS rule in `blocks/_collage-image.liquid` that hides its `.halftone__canvas` on phones/touch screens. The item is marked in Liquid (`gallery-item--first` when `section.blocks.first.id == block.id`): `:first-child` did NOT match on the real page. Do NOT change halftone.js for this: a JS version plus three follow-up "fixes" (phone-size detection, poster fallback, real <video> on touch) broke the phone reveal on Valentina's phone; all four were reverted to the last working halftone.js / studio-video.js / studio-video.liquid (5d8833b). **No tap square on touch screens** (a finger starting to scroll opened it and broke the reveal); the square is mouse/pen only. Hover window is a RECTANGLE since Dec 9 (LOOK.windowWidth × windowHeight in assets/halftone.js, 200×130 to start; Valentina tunes it). **Pixels are read from the on-screen `<img>` itself** (`crossorigin="anonymous"` in studio-image; the store CDN sends `access-control-allow-origin: *`), not a second copy: Shopify does NOT resize GIFs (`?width=` returns the whole file). **Animated GIFs:** browsers only give canvas a GIF's first frame (often blank → no effect), so GIFs are decoded with `ImageDecoder` and their frames played in the square on the effect's own clock. Browsers WITHOUT ImageDecoder (Safari/iPhone) use `GifFrames` at the bottom of `assets/halftone.js` (Dec 9, 2026: our own vanilla GIF reader, same API, one frame in memory; matched ImageDecoder pixel-for-pixel in tests). Before it, GIFs had no effect on iPhones. Never give up on an image just because it wasn't sized yet; only when the browser refuses its pixels. Cover-fit by drawing the WHOLE image scaled into the box (proportions only): for srcset images `naturalWidth` is density-corrected but drawImage uses the file's real pixels, so cropping by source coordinates shifts the dots. Pointer position comes from `clientX/Y - getBoundingClientRect()`, never `offsetX/Y` (unreliable across densities). Tunables in `LOOK`. **On desktop it is a hover effect, not an animation:** no boil, no stop-motion, no animated border. Rejected: the WebGL single-ink patch with boil and ragged border ("looks like an animation", "black and white"), digital dots, CMYK rosettes, loupe.
- **Mobile:** no horizontal scrolling (`overflow-x: clip` on html/body in base.css).
- **Menu layout (desktop, Dec 9, 2026, latest):** logo/name on the left, the WHOLE menu centred on the page (3-column grid, third column empty), nothing on the right. One menu only. Tried and dropped: About/Shop on the far right, a second menu, name-above-menu (ilovecreatives style), links after the name on the left. Phones: name + three-bar button. Links come from `snippets/studio-nav-links.liquid`.
- **Footer: hidden for now (Dec 7, 2026)** while a nicer design is found. Both footer-group sections are set to `"disabled": true` (content kept; re-enable with the eye icon in the theme editor). The new footer still needs designing.
- **Header logo:** its own size via `--nav-logo-height` (5.2rem desktop, 2.275rem phones; +30% on Dec 9) and `--nav-logo-max-width` in `sections/studio-header.liquid`, independent of the menu text size; logo and menu are vertically centred. Trim empty margins from logo files, or it looks smaller than `--nav-logo-height`.
- **Menu hover (Dec 9, 2026, trial):** the hovered link's box turns digital red (#ff0000, --nav-hover-color in sections/studio-header.liquid), text stays black; the active link keeps its underline. Exact red on the white page (the invert filter and difference blend cancel out); over photos the box blends like the rest of the header. Plan B if Valentina doesn't like it: red TEXT only, no box.
- **Menu type (Dec 8, 2026):** Ronzino Regular 0.8125rem (13px), weight 400, 0.03em tracking, no capitals; links 0.6-1.1rem apart, 0.3rem under the name. "Lighter, smaller", never bold (550 rounds up to Bold 700); phone panel links 0.6875rem. **See-through drawing (Dec 8, 2026):** the header blends with `mix-blend-mode: difference`; the text is drawn BLACK and flipped with `filter: invert(1)` on the brand / desktop menu / menu button. Never draw it white: browsers thicken light text, so white text through the blend looked almost bold. The same filter makes a black logo show black on white. No filter on `.studio-nav` itself (it would trap the fixed phone panel).
- **TEMP demo photos:** `demo_photos = true` in `snippets/studio-image.liquid` fills empty image slots (that pass `demo_seed`) with picsum.photos test images. **Set it to false before launch.**

**Implementation**
- A reusable component: one JS file in `assets/` (e.g. `halftone.js`) and one snippet that any image can use (e.g. a `halftone-image` snippet or a theme block). It should work on any image section without special files from Tibo.
- Use `<canvas>`: sample the brightness of a grid of cells and draw a dot sized by brightness. Start with Canvas 2D; move to WebGL only if performance needs it.
- Performance: use `IntersectionObserver` so only visible images animate; use `requestAnimationFrame`; scale for `devicePixelRatio`; cap the canvas size; lazy-load the images.
- Shopify CDN images: set `crossOrigin = "anonymous"` so the canvas can read pixels. If that fails, fall back to the plain image.
- The plain `<img>` must always be in the HTML (for SEO, accessibility, and a no-JS fallback). The canvas is a visual layer on top.
- No halftone settings in the editor (the WebGL version's settings were removed with it).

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
- Colour palette (coming from Tibo)
