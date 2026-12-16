# Outstanding setup instructions

**Status:** D1 database provisioned and remote migrations applied. Worker deployed to both `cephalon-veyl` and `ordis-bot`; the personal clan Discord invite was replaced with the bot-install link and verified live. The Discord widget section was removed from the landing page at the user's request. Discord commands were registered globally with a valid local token: 35 top-level commands including `link` and `clan`. Stage 6a added `link unlink` and `clan links`; Stage 6b progress commands are in progress locally and not deployed. Commits, pushes, and deploys have been performed only where explicitly approved. The token was pasted into chat during setup and must be treated as exposed; rotate it in the Discord Developer Portal and update `.env` / the Worker secret.

The following steps have **already been performed** in this session:

- `npx wrangler d1 create cephalon-veyl-clan` → database `a1aa07df-bf80-4ec5-937c-937986a2c413`
- `npx wrangler d1 migrations apply cephalon-veyl-clan --local` → schema applied locally
- `npx wrangler d1 migrations apply cephalon-veyl-clan --remote` → schema applied remotely
- Verified tables: `clan_members`, `warframe_accounts`, `link_challenges`, `clan_ranks`, `clan_permissions`, `clan_audit_log`, `clan_applications`
- `wrangler.toml` updated: `database_id = "a1aa07df-bf80-4ec5-937c-937986a2c413"`
- `npx wrangler deploy` → Worker deployed, site serves the approved red/gold/black Orbiter Command interface
- `https://cephalon-veyl.c0def4ce.workers.dev/health` → OK
- Website design refactor: `styles.css` (black/gunmetal tokens, gold dividers, red emissive states), `index.html` (dark default, skip link, accessible nav), `app.js` (dark preference, nav ARIA state)

## 1. Verify the local tree first

```powershell
npm --prefix bot test
node --check app.js
node --check bot/src-workers/index.js
node --check bot/src-workers/dashboard.js
```

Expected: `npm --prefix bot test` reports 118 pass / 0 fail, `node --test bot/test/site-design.test.js` reports 6 pass / 0 fail, and syntax checks emit no output.

## 2. Provision D1 ✅ (complete)

D1 database already created and migrated. `wrangler.toml` has `database_id = "a1aa07df-bf80-4ec5-937c-937986a2c413"`, binding `CLAN_DB`, database name `cephalon-veyl-clan`, `migrations_dir = "bot/migrations"`.

To re-verify:

```powershell
npx wrangler d1 execute cephalon-veyl-clan --remote --command "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name;"
```

Expected tables: `clan_members`, `warframe_accounts`, `link_challenges`, `clan_ranks`, `clan_permissions`, `clan_audit_log`, `clan_applications`.

## 3. Confirm Worker secrets ✅ (already set)

The Worker already has `DISCORD_PUBLIC_KEY` and `DISCORD_CLIENT_ID` as plain vars in `wrangler.toml`. `DISCORD_TOKEN` and `DISCORD_CLIENT_SECRET` exist as Worker secrets (listed by `npx wrangler secret list`). The local `.env` bot token is invalid (401 from Discord). To register commands, you must either:

- Obtain a valid bot token and run `node --env-file=.env bot/src-workers/register-commands.mjs`, or
- Use `npx wrangler secret put` if you have the secret values, then redeploy

Never commit `.env` or paste token values into issues/docs/chat.

## 4. Register the Worker Discord commands ✅ (complete)

The Worker command definitions live in `bot/src-workers/commands/`. The registrar `bot/src-workers/register-commands.mjs` targets those definitions.

Registration was run successfully:

```powershell
node --env-file=.env bot/src-workers/register-commands.mjs
```

Result: 35 commands registered globally, including `link` and `clan`. The `clan` command included `pending`, `apply`, and `applications` at that time. Stage 6a adds `link unlink` and `clan links`; re-run registration after rotating the token so those subcommands are available live.

If immediate guild-level propagation is needed, set `DISCORD_GUILD_ID` in the gitignored `.env` and re-run the same command for guild-scoped registration.

Important: the token used here was exposed in chat. Rotate it now, then update `.env` and the Worker secret before any further registration/deployment work.

## 5. Deploy ✅ (complete)

Only after steps 2–4 succeed:

```powershell
npx wrangler deploy
```

The `assets` binding serves the repository root; `.assetsignore` excludes `bot/`, `.env`, `.git/`, `.wrangler/`, and root PNGs such as `dashboard_update_goal.png`.

The worker has been deployed and is serving at `https://cephalon-veyl.c0def4ce.workers.dev/`.

## 6. Post-deploy checks ✅ (verified)

```powershell
curl https://cephalon-veyl.c0def4ce.workers.dev/health
curl https://cephalon-veyl.c0def4ce.workers.dev/
```

- `/health` → reports Worker/Gateway OK
- Landing page → serves the dark Orbiter Command interface (red/gold/black tokens, gold rules, red emissive active states) and the bot-install link instead of the personal Discord invite

The previously observed stale `marketFeed` value is a separate relay/feed issue and is not changed by this local work.

## 7. Clan verification policy reminder

No Warframe account is ever auto-verified from an API. Verification remains an in-game challenge witnessed or confirmed by an authorised human officer: `/link` → `/clan pending` → officer modal with the witnessed IGN/platform → audited link creation. `/clan apply` and `/clan applications` are membership applications only; approve/reject buttons open audited review modals and do not verify a Warframe account. `/link unlink` removes a verified link, downgrades the member record to pending, and requires a new officer-witnessed challenge; `/clan links` is an officer-only read view. Do not request or store Warframe passwords or Digital Extremes credentials.

Command registration must include `/clan apply`, `/clan applications`, `link unlink`, and `clan links` after a rotated bot token is supplied.
