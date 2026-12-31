# ChefCost — guide for Claude Code

Read this file first in every session. Owner: Hector. He writes in Spanish and English; reply in the language he uses.

## Non-negotiable rules

1. **Data and Square safety (Hector's own rule, keep it verbatim):**
   > "No rompas la integración con Square ni borres datos existentes. Cualquier cambio en la base de datos debe conservar lo que ya hay."

   Meaning: never break the Square integration, never delete existing data, and every database change must preserve what is already there.
2. **Square does not connect to ChefCost** (Hector confirmed 2026-12-21: nothing external writes to Supabase; sales come in by report upload on the Sales screen). Older note kept for context: **The Square integration is NOT in this repo.** There is no mention of Square in `src/` or in the git history. It lives somewhere else (possibly Supabase, the Cloudflare account, or an outside sync). Its location is unconfirmed. Before touching any table or column, ask Hector where Square reads/writes and which columns it relies on.
3. **Database changes are additive only.** Allowed: `ADD COLUMN` (nullable or with a default), new tables, new indexes. Not allowed without an explicit OK: `DROP`, `TRUNCATE`, `DELETE`, renaming or retyping columns, rewriting existing rows. Write each change as a `.sql` file for Hector to review and run himself in the Supabase SQL editor; never assume you can run it.
4. **Production is live.** Vercel deploys every push to `main` straight to real restaurants. Work on a branch, push the branch (Vercel builds a preview), and merge to `main` only when Hector says so. Never force-push.
5. **No secrets in the repo.** The Anthropic API key lives only inside the Cloudflare Worker, never here. Do not add keys, passwords or tokens to code, docs or commits.
6. **Everything user-facing is bilingual (ES + EN).** Any new string needs both languages (see "Conventions").

## What ChefCost is

A multi-tenant food-cost manager for restaurants and food trucks (PWA, ES/EN). It tracks ingredient prices, builds recipes and sub-recipes with live cost per portion, scans supplier invoices with AI, and handles inventory counts, a waste log and an order guide. Hector uses it for his own business (Patty Hustle) and sells it to other restaurants.

## Stack

- Create React App (`react-scripts` 5.0.1), React 18. The app is **one file: `src/App.jsx` (~5,000 lines)**. `src/index.tsx` is just the entry point. Read App.jsx in chunks (offset/limit) or search for `function Name(`; never try to load it whole.
- Styling is inline style objects plus color constants at the top of App.jsx (`ACCENT #C8312B`, `BG #F3F3F3`, etc.). No CSS framework.
- Backend: Supabase, called directly from the browser with the client in `src/App.jsx` lines ~5-9 (URL and publishable key hardcoded as fallbacks; env overrides: `REACT_APP_SUPABASE_URL`, `REACT_APP_SUPABASE_KEY`). The publishable key is public by design.
- AI invoice scanning: the browser POSTs to a Cloudflare Worker (`chefcost-proxy.patty-hustlellc.workers.dev`, model `claude-sonnet-4-6`, `max_tokens: 4000`) in `Invoices()`. The Worker's code is kept in `cloudflare/chefcost-proxy/worker.js` (2026-12-31), but it runs from Hector's Cloudflare account: he pastes it into the Cloudflare editor. The key is a Cloudflare secret (`ANTHROPIC_API_KEY`), never in the file.
- Runtime CDN loads: SheetJS from cdnjs (Excel export, `exportExcel()`), Tabler icons from unpkg (`public/index.html`), pinned to `@tabler/icons-webfont@3.60.0/dist/tabler-icons.min.css`. Keep a version in that URL: the unversioned link broke when v3 moved the file to `dist/`, and every icon in the app disappeared.
- PWA: `public/manifest.json` and `public/sw.js` (network-first, no aggressive caching). `vercel.json` sets no-cache headers on HTML and `sw.js` so updates show on reload.
- Hosting: Vercel, auto-deploy from GitHub `pattyhustlellc-blip/chefcost`, branch `main`.

## Commands

```bash
npm install
npm start                  # http://localhost:3000
CI=true npm run build      # must pass before every push
```

- With `CI=true`, Create React App turns ESLint warnings into build failures. Run this exact command before pushing; it was verified clean at the time this guide was written (Node 22).
- `package.json` pins `typescript@^4.9.5` as a devDependency on purpose. Without it, a fresh `npm install` pulls TypeScript 7, which `react-scripts` 5 cannot load and the build crashes with `Cannot find module 'typescript'`. Do not remove it.
- There are no tests.

## Data model (as used by the code)

Confirm the real, current schema in Supabase before relying on this; `_workspace/docs/db-schema-OLD-snapshot.txt` is an outdated snapshot, and `_workspace/docs/regenerate-schema.sql` re-exports it.

- Tables referenced in code: `restaurants`, `app_users`, `app_settings`, `ingredients`, `recipes`, `recipe_categories`, `invoices`, `inventory_counts`, `waste_log`, `shopping_list`.
- **Multi-tenant by `restaurant_id`.** Almost every query filters `.eq("restaurant_id", rid)` from the logged-in user. Always include it on reads and inserts.
- `app_settings` (one row per restaurant) holds `lang`, `currency`, `unit_system`, `main_supplier`, `inventory_date`, shopping-submitted flags.
- Recipes: `recipe_type` is `"plate"` (menu dish, default) or `"prep"` (sub-recipe). `recipes.ingredients` is jsonb. Items are either an ingredient (`ing_id`) or a sub-recipe (`type: "prep"` with `prep_id`). Other fields: `portions`, `portion_size`, `portion_unit`, `total_yield`, `yield_unit`, `waste_pct`, `selling_price`, `target_margin`, `steps`, `allergens`.
- Ingredients: `price`, `prev_price`, `price_history` (JSON string), `pack_size`, `unit_purchase`, `unit_use`, `supplier`, `category`.
- Cost logic lives in `convertUnits`, `strictConvert` / `qtyInIngUse` (units → the ingredient's `unit_use`), `getCostPerBaseUnit` (cost of one `unit_use`), `prepYield` (sub-recipe batch yield), `calcRecipe`, and `invoiceUpdatePlan` (how a scanned invoice updates an existing ingredient in that ingredient's own units). Recipe editor, Waste Log and invoices all go through these; do not duplicate the math. Average cost per portion must count only menu dishes, never sub-recipes.
- Unit rules: `pack_size` is the package contents expressed in `unit_use`. Weight ↔ volume converts only with `ingredients.density_g_ml` (optional column, `_workspace/sql/03-add-ingredient-density.sql`; saves retry without it via `saveIngredientRow` if the column is missing). Waste % is yield loss: total = raw ÷ (1 − waste%), capped at 95%.
- Roles: `admin`, `chef`, `employee`, with per-module `permissions` jsonb (`view` / `edit` / null).
- Plan flag in app state: `trial | starter | pro`.

## Screens (`NAV` in App.jsx)

Dashboard, Ingredients, Recipes, Invoices, Inventory, Waste Log, Shopping (the "Order Guide": `ShoppingList()`), plus Settings and user management. `ShoppingListOLD()` is dead code kept for now; ask before deleting it.

Order Guide specifics: par levels are stored in the browser's localStorage (`chefcost_par_<restaurant_id>`), on-hand quantities live only in session. Sub-recipes in recipe PDFs are resolved through `allRecipes` by `prep_id` (`printRecipe()`).

## Conventions

- Strings: add to the `UI` dictionary as `{es:"...", en:"..."}` and read them with `t(key, lang)`, or use the inline `lang==="en" ? ... : ...` pattern already used throughout. Units go through `getUnits(lang)` / `translateUnit`.
- Current design direction (Windows 11 style): app background `#F3F3F3`, white cards with 1px `#E5E5E5` border and 8px radius, text `#1B1B1B` / `#5F5F5F`, accent red `#C8312B` (dark `#A8261F`) only on the main button, active section and the logo; food-cost status green `#0F7B0F`, amber `#9D5D00`, red `#C42B1C`. No emojis, gradients or heavy shadows. Full brief: `_workspace/docs/redesign-brief-original.md`; mockups: `_workspace/assets/design-reference/`.
- Keep changes small and focused. Hector prefers to see each result before moving to the next step.

## Known weak spots (do not fix silently; propose first)

- **Security (done 2026-12-22, in production):** sign-in is Supabase Auth. A user's first sign-in checks the old password in the database (`legacy_claim`) and creates their Supabase account with the same password (trigger `link_auth_user` sets `app_users.auth_id`). New restaurants register through `register_restaurant()`; admins change passwords / delete members through `admin_set_password()` / `admin_delete_user()`. Row Level Security is on for every table: rows are visible only to the signed-in user's restaurant (`my_restaurant_id()`), only admins write `app_users`, and the password columns cannot be read from the app. The anonymous key reads nothing. SQL files: `_workspace/sql/06` (auth), `07` (RLS, applied), `07b` (emergency undo), `08` (encrypt/blank stored passwords). **Every insert must include `restaurant_id` or RLS rejects it.** Supabase setting required: "Confirm email" OFF, "Allow new users to sign up" ON. Test restaurants (Boccone Giorgio with Marcos Medina, Santos Tacos with Jose) were deleted at Hector's request on 2026-12-30 (`_workspace/sql/15b`); only Patty Hustle remains, with plan `owner`, which the code treats as Premium.
- The AI proxy Worker was an open proxy (any origin, any request). The hardened version in `cloudflare/chefcost-proxy/worker.js` checks the origin, fixes the model and token cap, and with the Worker variable `REQUIRE_AUTH=on` only serves signed-in ChefCost users (the app sends the Supabase session token). Deploy order matters: Worker first (without REQUIRE_AUTH), then the app, then turn REQUIRE_AUTH on.
- Billing has no payment flow: Upgrade buttons only show an alert, `restaurants.plan` is changed by hand, and trials never expire. In-app prices ($19 Starter / $49 Pro) differ from the landing page ($29); Hector has not decided which is right.
- `src/App.jsx` is a single 5,000-line file; splitting it is a good future task but needs a plan.
- **Production URLs (confirmed 2026-12-31):** `app.chefcostapp.com` (custom domain, CNAME in Cloudflare set to DNS only) and `chefcost-cyan.vercel.app` (Vercel's own address); both serve `main`. The root `chefcostapp.com` is reserved for the landing page and has no web record yet (only the email MX records; do not touch them). Older addresses `patty-hustle.vercel.app` (Patty Hustle's website) and `chef-cost-app-woad.vercel.app` (an old ChefCost build) are not ChefCost production.

## More context

Business context, backlog and decisions: `_workspace/docs/PROJECT-CONTEXT-AND-BACKLOG.md`. Landing page for ads: `_workspace/landing-page/`. Brand assets: `_workspace/assets/`. The `_workspace/` folder is excluded from git locally (`.git/info/exclude`); never commit it.
