# Cephalon Veyl – Clan Management Progress

## Stage 1 – Database foundation (complete)

**Status:** implemented locally, not deployed.

### Delivered
- Added D1 binding `CLAN_DB` in `wrangler.toml` (`database_name=cephalon-veyl-clan`, `migrations_dir=bot/migrations`). Existing `ORDIS_KV`, `GATEWAY`, assets, vars, triggers unchanged.
- Added SQL migration `bot/migrations/0001_clan_management.sql` (D1/SQLite) creating:
  - `clan_members` (PK: `guild_id, discord_user_id`; guild-scoped status/rank/timestamps)
  - `warframe_accounts` (guild-scoped; normalized IGN; active-link uniqueness enforced)
  - `link_challenges` (stores SHA-256 hash only, no plaintext code; expiry/status/observer fields)
  - `clan_ranks` (guild-scoped rank key/name/position/Discord role mapping; one default per guild)
  - `clan_permissions` (guild+rank+permission key; FK to rank)
  - `clan_audit_log` (actor/target/action/details_json, indexed for guild/time/target/actor lookups)
  - `clan_applications` (one open application per Discord user per guild)

### Constraints / indexes
- Guild isolation: every table is keyed/indexed by `guild_id`; guilds operate independently.
- Discord identity uniqueness: `clan_members` primary key `(guild_id, discord_user_id)`.
- Linked Warframe identity uniqueness (active only): partial unique indexes on
  - `(guild_id, discord_user_id) WHERE status='linked'`
  - `(guild_id, warframe_ign_normalized) WHERE status='linked'`
- One pending challenge per user/guild; one open application per user/guild (partial unique indexes).
- Historical/unlinked rows do not block relinking (verified by constraint test).
- All data-access code added in later stages must use parameterised D1 queries (`prepare(...).bind(...).run/all/first`), never string-interpolated user input.

### Tests
- Migration applies cleanly on `node:sqlite` (D1-compatible SQLite): all 7 tables created.
- Constraint smoke test passed (6/6): duplicate active linked account rejected; duplicate active IGN rejected; duplicate pending challenge rejected; duplicate open application rejected; guild scoping independent; unlinked history allows relink.
- Existing bot test suite: `npm --prefix bot test` → 71 pass, 0 fail.

### Outstanding setup (requires explicit approval before running)
The D1 database is not created remotely and `database_id` is a placeholder. Run:
1. `npx wrangler d1 create cephalon-veyl-clan`
2. Copy the returned `database_id` into `wrangler.toml` (`[[d1_databases]] database_id`).
3. Apply migration locally (safe): `npx wrangler d1 migrations apply cephalon-veyl-clan --local`
4. Apply migration remotely only with explicit approval: `npx wrangler d1 migrations apply cephalon-veyl-clan --remote`

No remote resources were created/modified and no deploy was performed.

## Stage 2 – Account linking (complete, local)

**Status:** implemented locally, not deployed.

### Delivered
- `bot/src-workers/clan.js`: D1-backed clan store (parameterised queries/binds; node:sqlite test fallback). Crypto-random challenge code (`VEYL-XXXX-XXXX`), SHA-256 hash stored (plaintext never stored), 15-minute expiry. Normalizes/validates IGN + platform.
- `/link start ign platform` (ephemeral): creates pending challenge (guild+user scoped), blocks invalid input / existing active link / IGN already linked in guild / duplicate pending, stores hash+expiry, audits `link.challenge_created`, shows code privately with in-game clan-chat instructions and no-credentials warning.
- `/link status` (ephemeral): shows linked account or pending challenge + expiry/next step; expires stale pending challenges.
- `/link cancel` (ephemeral): cancels pending challenge and audits `link.challenge_cancelled`.
- `/clan verify member ign platform` (ephemeral, officer-witnessed): server-side auth (Discord Manage Server/Manage Roles/Admin, or DB `clan.verify` permission). Blocks self-verify, requires pending unexpired challenge, exact IGN+platform match, no conflicting active link. Atomically consumes challenge, inserts linked `warframe_accounts` row, upserts verified `clan_members` row, writes `clan_audit_log` `link.verified` with officer + method `in_game_clan_chat_challenge`.
- Commands registered in `bot/src-workers/commands/index.js`.

### Tests
- Added `bot/test/clan-link.test.js` (11 tests): code/hash/expiry, status, cancel, duplicate pending, self-approval blocked, wrong IGN/platform rejected, expired blocked, conflicting links prevented, successful verification side effects + audit/officer.
- Full suite: `npm --prefix bot test` → 82 pass, 0 fail.

### Outstanding setup / notes
- D1 still not provisioned remotely; `wrangler.toml` `database_id` remains placeholder (see Stage 1). No deploy/push performed.
- Before `/link`/`/clan verify` work in a live Worker, D1 must be created/applied and bot commands re-registered (`node bot/src-workers/register-commands.mjs` with env vars) after approval.
- Stage 2 uses Discord Manage Server/Manage Roles/Admin as bootstrap verifier authority; Stage 3 will add configurable clan ranks/permission mappings and role assignment.

## Stage 3 – Clan administration (complete, local)

**Status:** implemented locally, not deployed.

### Delivered
- `bot/src-workers/clan.js`: extended D1 store (parameterised queries only) with rank CRUD/list, rank permission mapping, roster/member lookup, audit log query, and admin operations: `setMemberRank`, `suspendMember`, `reinstateMember`, `removeMember`, `logAudit`.
- `bot/src-workers/commands/clan.js`: expanded `/clan` subcommands:
  - `roster [status] [limit]`, `member` (view records)
  - `promote` / `demote` (set rank key; validates rank exists; blocks self-change)
  - `suspend`, `reinstate`, `remove` (reason recorded; block self-suspend/remove)
  - `audit [member] [limit]`
  - `rank-list`, `rank-set` (name/position/Discord role/default), `rank-perm` (allow/revoke `clan.*` keys)
- Permission model: server-side checks require Discord Administrator/Manage Guild (and Manage Roles for relevant flows) OR configured DB clan permission (`clan.verify`, `clan.manage_members`, `clan.manage_ranks`). No self-verify / no self-rank-change / no self-suspend/remove.
- Discord role sync (reuses existing `grantRole`/`revokeRole` + `loadActors`/permission checks): checks bot Manage Roles + role hierarchy before role mutation; syncs mapped rank role on promote/demote; removes mapped rank role on suspend/remove; restores mapped rank role on reinstate; assigns default rank role on verify when configured.
- Audit: rank upsert/permission changes, rank changes, suspend, reinstate, remove, and verification are recorded in `clan_audit_log` (actor/target/action/details JSON).
- Removal semantics: marks Cephalon Veyl member removed, unlinks active Warframe account record, removes mapped Discord rank role. Response explicitly states this does **not** kick the player from the Warframe clan in-game.

### Tests
- Added `bot/test/clan-admin.test.js` (6 tests): rank upsert/list/permission, guild-scoped roster/member lookup, rank change+audit, suspend/reinstate+audit, remove+unlink+audit semantics, permission mapping checks.
- Full suite: `npm --prefix bot test` → 88 pass, 0 fail.

### Outstanding setup / notes
- D1 still not provisioned remotely; `wrangler.toml` `database_id` remains placeholder (Stage 1). No deploy/push/remote-resource changes performed.
- Live use requires (explicit approval): create/apply D1 migration, then re-register Discord commands because `/clan` subcommands changed.
- Stage 4 should add interactive component/modal handling and dashboard integration; current Stage 3 commands are slash-command based and safe server-side.

## Stage 4 – Interactive Discord (complete, local)

### Delivered
- Worker interaction routing for Discord component (type 3) and modal (type 5) interactions in `bot/src-workers/index.js`; clan custom IDs are parsed before any generic unsupported-interaction response.
- `bot/src-workers/clan-interactions.js`: authorised officers can open a witnessed Warframe-link confirmation modal or rejection reason modal; verification still requires an in-game clan-chat challenge witnessed by a human officer. No API auto-verification.
- Store helpers restored: `getChallengeById`, `listPendingChallenges`, `rejectLinkChallenge`, and `/clan pending` listing for officers.
- Modal verification writes the link record, consumes the pending challenge, applies default rank/role where configured, and audits the transition.

### Tests
- `bot/test/clan-interactions.test.js` covers custom ID parsing, authorisation, modal opening, rejection reason, and witnessed verification.
- Full suite passed at the time of restoration.

## Stage 5 – Clan applications (complete, local)

### Delivered
- D1 schema already includes `clan_applications` with one open application per guild/user, guild-scoped indexes, status constraint, and review fields.
- `bot/src-workers/clan.js`: `createApplication`, `listApplications`, `getApplication`, `reviewApplication`, parameterized D1 queries, audit entries for create/approve/reject, duplicate-open/self-review/not-open guards.
- `bot/src-workers/commands/clan.js`: `/clan apply` (optional IGN/platform/note) and `/clan applications [status] [limit]` (officer-only listing/filtering with approve/reject buttons for up to 5 open applications).
- `bot/src-workers/clan-interactions.js`: application approve/reject custom IDs, button-to-modal review flow, authorised-officer checks, self-review/not-open/guild guards, reason capture, audited `application.approved` / `application.rejected` transitions.
- Verification remains separate: an application is not a verified Warframe link. Link verification still requires `/link start` + officer-witnessed in-game challenge.

### Tests
- `bot/test/clan-applications.test.js` (4 tests) covers create/audit/duplicate guard, approve/reviewer/note/self-review guard, reject/filtering, and command definition presence.
- `bot/test/clan-application-interactions.test.js` (4 tests) covers application custom ID parsing, button-to-modal authorisation, approval audit/reviewer/note, rejection and self-review guard.
- `bot/test/worker-command-registration.test.js` now checks `apply` and `applications` presence in addition to `pending`.

## Stage 6a – Verified Warframe linking foundation (complete, local)

### Delivered
- `bot/src-workers/clan.js`: `getLinkedIdentity`, `listLinkedAccounts`, and audited `unlinkWarframeAccount`. All queries are guild-scoped and parameterized.
- `bot/src-workers/commands/link.js`: `/link unlink [reason]` for members to remove their own verified link. Unlinking records the actor/reason, returns the member record to `pending`, preserves suspended/removed status, and requires a new officer-witnessed challenge to restore access.
- `bot/src-workers/commands/clan.js`: `/clan links [status] [limit]`, officer-only (`clan.manage_members` / Discord Manage Server or Manage Roles), listing verified/unlinked/rejected/all Warframe identity records with verification time and rank context.
- No Digital Extremes API, password field, credential storage, or API auto-verification was added. Verification remains `/link start` → in-game clan-chat challenge witnessed by an authorised officer → `/clan verify`.

### Tests
- `bot/test/clan-linked-identities.test.js` (5 tests) covers linked-identity roster, self-unlink audit/downgrade, suspended-member preservation, `/link unlink` behavior, and `/clan links` officer output.
- `bot/test/worker-command-registration.test.js` now checks `link unlink` and `clan links`.
- Full suite: 118 pass / 0 fail (including the themed Discord widget and bounded item-icon checks).

### Next sub-stage (Stage 6b)
Add server-side manual progress snapshots in D1, keyed by guild + Discord user, using the verified link as the identity anchor. Progress will remain manually entered or officer-confirmed; no DE API synchronization.

## Current progress note
Website theme is correct (red/gold/black), and the personal clan Discord invite has been replaced with the bot-install link. A themed Discord server widget plus a separate add-to-server button was added to the landing page at the user's explicit request, and item icons now use bounded 30px/34px dimensions instead of rendering at their native 256px/512px size. Stage 4 interactions, Stage 5 applications, and Stage 6a verified-linking foundation are implemented locally. Stage 6a and the widget still need command registration/deployment before live use. Earlier Stage 4/5 work and the invite replacement were committed, pushed, and deployed.
