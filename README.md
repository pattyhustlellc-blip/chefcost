# ChefCost

Food-cost manager for restaurants and food trucks (PWA, Spanish / English): ingredient prices, recipes and sub-recipes with live cost per portion, AI invoice scanning, inventory, waste log and order guide.

## Run locally

Requires Node.js 20+ and npm.

```bash
npm install
npm start                # http://localhost:3000
```

The local app connects to the live Supabase database. Use a test restaurant account for experiments.

## Build

```bash
CI=true npm run build    # must finish with "Compiled successfully" before any push
```

On Windows PowerShell: `$env:CI="true"; npm run build`

## Deploy

Vercel deploys every push to `main` to production. Work on a branch, check the Vercel preview, then merge.

See `CLAUDE.md` for architecture, data model and project rules.
