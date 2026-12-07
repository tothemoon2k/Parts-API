# Charlotte parts API

AutoZone and O’Reilly inventory API. Select `retailer: "oreilly"` for all nine O’Reilly Charlotte city-directory stores and requested-quantity validation; exact O’Reilly stock counts remain unknown. Single-unit searches measured 5.31–8.77 seconds, while larger-quantity examples took 35–44 seconds. See [O’Reilly operations and evidence](docs/OREILLY.md).

Validated AutoZone implementation: VIN or license plate + state, plus component → catalog candidates, part details, and explicit pickup quantities/prices across the 18 stores in AutoZone's Charlotte city directory. It uses regular headed Google Chrome with independent store contexts and 18 concurrent inventory reads.

The user accepted the AutoZone prototype criteria on 2026-12-06. Equipment-dependent matches retain their qualifications; automatic factory-equipment resolution is not required for this milestone.

Read [STATUS.md](STATUS.md) for the current handoff, measured results, remaining limitations, and next validation steps. That document supersedes earlier experiment notes. Production deployment and rollback: [docs/PRODUCTION.md](docs/PRODUCTION.md).

## Run and test

Use Node 24, Google Chrome, and a graphical desktop (or Xvfb on Linux). Run as an unprivileged user with Chrome's sandbox enabled.

```sh
cd ~/Desktop/Code/Parts-API
npm ci
npm test
# Set PARTS_API_TOKEN, PARTS_DATA_DIR and CHROME_PATH privately before starting.
npm start
```

`PARTS_API_TOKEN` must contain at least 32 characters. `PARTS_DATA_DIR` must be a private writable directory. `CHROME_PATH` points to the installed Google Chrome executable. Internal API and Chrome debugger bind to loopback. Production uses a separate customer-only private TLS listener behind an authenticated gateway. Never commit tokens, browser profiles, cookies, proxy credentials, or raw plate/VIN responses.

Startup prepares and verifies every store session. This takes several minutes and is excluded from warm lookup measurements. A lookup includes live VIN or plate resolution, every store's paginated catalog, part details, and inventory. Missing inventory remains unknown rather than becoming zero stock.

## Customer endpoint

`POST /v1/parts/search` accepts VIN or plate/state plus component and returns one in-stock SKU/store row per location, sorted by price. It preserves fitment qualifications, exposes store coverage, and rejects unsupported filters. See the [customer contract](docs/API.md) and [OpenAPI schema](docs/openapi.json). Production URL: `https://api.tryairstrike.com/v1/parts/search`, using existing Airstrike customer keys. Shared docs: https://docs.tryairstrike.com/#tag/parts.

## AutoZone internal HTTP contract

All endpoints except `/healthz` require `Authorization: Bearer <token>`.

| Endpoint | Behavior |
| --- | --- |
| `GET /healthz` | Process liveness. |
| `GET /readyz` | HTTP 200 when all 18 sessions have passed preparation and no later failure is known; otherwise 503. |
| `POST /v1/pool/prepare` | One background preparation pass for missing/unhealthy stores; retains healthy contexts. Returns 202, or 409 during an active lookup. |
| `POST /v1/lookup` | Accepts `component` with either `vin`, or `plate` plus two-letter `state`. |

Example lookup body (or supply a 17-character `vin` instead of `plate` and `state`):

```json
{"plate":"DEMO123","state":"NC","component":"alternator"}
```

Repair-language aliases map to verified retailer categories: for example, `front brake pads` searches Brake Pads with a front-position requirement, `starter motor` maps to Starter, and `engine air filter` stays distinct from Cabin Air Filter. Common mappings add no model call. Other component names use AutoZone's full search POST with structured base-vehicle/questions and follow valid category redirects through page metadata. A preliminary top search hit is not treated as the complete search result.

`componentQuery` records the original phrases, retailer categories, positions/voltage, and requested piece or volume amounts. `water pump and thermostat` queries both categories after resolving the VIN once, then combines inventory reads. Per-part `requestMatches` excludes explicit conflicting positions/types and marks unresolved requirements conditional. `componentRequirementsComplete` covers the position/type/voltage checks, not requested amounts, order fulfillment or factory equipment. Requested amounts are preserved for downstream fulfillment rather than silently assumed to equal retailer sale units.

Extra `part_number` and `quantity` fields still do not filter lookup results. Part-number-only input is unsupported. Consumers must not treat a generic component result as an exact requested part-number match or a completed kit/set/volume order.

HTTP 200 means `dataComplete: true`: all catalog candidates, part details, and explicit SKU/store quantities and prices are present. `complete` can remain false because equipment-dependent fitment is conditional. HTTP 503 means unavailable/incomplete upstream data, 504 means the ten-second server deadline expired, 429 means a different lookup is already running, and 400 means invalid input. Identical simultaneous inputs coalesce into one operation. Client network and serialization overhead can put receipt beyond the server deadline.

Results include part numbers, retailer SKU/item IDs, brand, descriptions, specifications, image URLs, fitment notes, store addresses, quantities, prices, and available core charges. Fitment preserves every source note category (including Informational restrictions), position ID, front/rear location and per-car quantity. Compact catalog evidence lists which stores supplied each set of restrictions. Distinct retailer variants retain their `uniqueId`; identical SKUs share one inventory quantity per store. Detail requests include the retailer category, brand, position and variant IDs, and returned details must match the SKU, variant and explicit position; contradictory or ambiguous positions remain incomplete. These fields preserve evidence; they do not imply that unknown installed equipment has been confirmed. Manufacturer remains unknown when the retailer supplies only brand. In-stock offers sort by price. Images are returned as URLs, not downloaded binaries.

## Continuous operation

See [continuous-service operations](docs/CONTINUOUS_SERVICE.md) for persistent Windows startup, the process watchdog, staggered session probes, bounded recovery, CloudWatch monitoring and stop/resume instructions. This remains a single host/pool; automatic recovery can take minutes.

## Connections and recovery

`PARTS_PROXY_URL` optionally routes Chrome and server-side catalog requests through a configured proxy. The browser and API exit IPs must match. The service does not rotate IPs automatically, spoof its user agent, install stealth plugins, or import cookies from a personal browser.

`PARTS_CATALOG_NETWORK=direct` sends the public plate/catalog/details API through a separate direct connection pool; inventory remains in the configured Chrome/proxy sessions. The default is `proxy`. There is no automatic switch or fallback after an access denial. Readiness reports both paths. `PARTS_RAW_CAPTURE=1` also saves private full lookup request/response files, including plate/VIN, under the data directory.

`PARTS_STORE_PROXIES_FILE` optionally names a private JSON mapping store IDs to proxy URLs. Exits must be stable and distinct by default. `PARTS_ALLOW_SHARED_STORE_ROUTES=1` permits stores with the exact same upstream URL to share an exit while retaining separate commerce/store contexts. Groups prepare up to three at a time; each establishes its first store before preparing at most two additional stores concurrently. Inventory reads remain concurrent across all 18 stores. Each request contains at most 27 SKUs, the live-verified retailer limit; larger catalogs use sequential batches within each store and retain the same overall lookup deadline. Every batch must succeed for inventory completeness. Empty matched catalogs send no stock request. Changing a healthy store's route requires rebuilding that context; do not assume editing the mapping reroutes an already-ready worker.

`PARTS_REUSE_VERIFICATION=1` permits reuse of only this service's own AutoZone verification cookie under the same browser version, native user agent, and verified exit IP. Seeds must be less than 12 hours old and unexpired. By default each store restores only its own seed. `PARTS_SHARE_VERIFICATION=1` explicitly enables sharing within an identical upstream route; the current cloud experiment leaves this disabled. Store, cart, and login cookies are never shared. Every context independently selects and verifies its store. Keep seeds private.

Proxy CONNECT tunnels close after30 seconds without traffic; active traffic resets the timer. Readiness exposes active tunnel and idle-close counts. This releases unused connections between requests; it does not enforce a hard concurrency cap or guarantee that provider limits cannot be reached. Proxy CONNECT429 is classified separately as `PROXY_RATE_LIMITED`, and stops further preparation.

Challenges and uncertain transport quarantine the affected session. Pending inventory sessions are also quarantined synchronously when the lookup deadline aborts, so a late Chrome response cannot escape the recovery check. Completed healthy workers are preserved. With a solver configured, one automatic repair pass per process is allowed; further repairs require an authenticated preparation request or an investigated restart. Whole lookups are not automatically retried. An inventory GET may retry once after Chrome reports a completed `TypeError: Failed to fetch`, within the original request deadline. HTTP errors, store changes, aborts and ambiguous CDP timeouts are not retried. Per-store timing retains attempt failures; proxy diagnostics are saved for recovered errors as well as failed lookups. Global proxy authentication, traffic, or solver budget errors halt further preparation.

## Optional CAPTCHA solver

`TWOCAPTCHA_API_KEY` or `CAPSOLVER_API_KEY` enables DataDome slider solving during preparation, using the browser's native user agent and the same proxy. Set `CAPTCHA_PROVIDER=2captcha` or `CAPTCHA_PROVIDER=capsolver` to select explicitly; otherwise a configured CapSolver key takes precedence. Selection does not silently fall back between providers. CapSolver rejects unsupported native user agents before spending a task. A provider result is accepted only after the original browser actually loads the page. Cookie parsing validates length and allowed AutoZone scope; a provider `ready` response alone does not prove retailer access.

Limits are two solves per store preparation, a 120-second solve deadline, and 36 task reservations per UTC day, persisted across restarts. `CAPTCHA_MAX_TASKS_PER_DAY` explicitly overrides the daily cap. Do not erase the budget ledger. No solver runs inside a timed inventory lookup. Both providers share the same ledger. See the [2Captcha API contract](https://2captcha.com/api-docs/datadome-slider-captcha) and [CapSolver API contract](https://docs.capsolver.com/en/guide/captcha/datadome/).

`CAPTCHA_PROXY_URL` (both providers) or the legacy `TWOCAPTCHA_PROXY_URL` (2Captcha only) supports a separately configured relay only when it shares the browser's exit. `solver-relay.cjs` is an optional authenticated CONNECT relay with a restricted destination allowlist. It is not the current Windows proxy configuration. `deploy/configure-captcha.py` targets the separate Linux deployment; do not run it to configure Windows.

## Managed inventory experiment

`lib/string-inventory-provider.cjs` implements String's documented AutoZone `store-stock` action as an alternative to our browser inventory reader. It sends at most 18 requests concurrently, splits SKU lists into batches of 27, validates every returned store/SKU, and preserves unknown prices/quantities. Partial HTTP 200 responses do not count as complete. It does not retry paid requests automatically.

The adapter and `deploy/benchmark-string.cjs` are tested against the documented schema, **not yet against live String data**. String must enable AutoZone enterprise access for the account. With `STRING_API_KEY` configured privately, run `node deploy/benchmark-string.cjs LHZ2641 NC alternator`. This benchmark includes live plate/catalog/details and stock retrieval, and writes private captures under `.context/parts-windows/`. It does not start Chrome or change the default server runtime. Its result explicitly leaves provider freshness unverified because the response has no stock observation timestamp. Sub-ten-second structural completeness alone cannot establish the full goal.

## Deployment and private evidence

The current test target is AWS Windows Server 2025 on an isolated `m7i.xlarge`, using signed Google Chrome, Node 24, and a non-admin `PartsRunner` desktop. Administration uses AWS Systems Manager with no inbound security-group ports. `deploy/bootstrap-windows.ps1` installs prerequisites and the initial desktop/task setup; it is a fresh-instance bootstrap, not a safe rerun on the existing configured VM.

Private Windows deployment records, credentials, benchmark tooling, captures, and audits live under `.context/parts-windows/`. `deploy/windows-command.py <script.ps1>` executes a diagnostic through SSM using that deployment record. The remote application is `C:\parts-api`; private configuration is `C:\ProgramData\AirstrikeParts`. The configured runtime data directory is its `proxy-solver-run` subdirectory. Check the current deployment and stop schedules before resuming. The browser/API task uses priority4 (normal CPU, I/O and memory priority); Task Scheduler’s default7 is intended for background tasks. Lookup captures include catalog header/body timings and runtime CPU/event-loop-delay diagnostics. Stopping the VM loses its warm pool; disk charges remain. Do not modify unrelated delivery or aircraft resources.

Linux support is in `deploy/bootstrap.sh`, `deploy/parts-api.service`, and `deploy/cloud-client.py`; its separate private record is `.context/parts-cloud/`. Mac setup is in `deploy/bootstrap-mac.sh` and `deploy/install-mac-agent.py`, and requires a real graphical login. AWS Mac and MacStadium have not been validated. No Mac host was allocated or MacStadium subscription purchased in this investigation. Recheck availability and billing before provisioning.

`PARTS_RAW_CAPTURE=1` enables temporary private request/response diagnostics. Default request logs contain status and timing metadata and rotate at 2 MB per store. Captures can contain vehicle identifiers; they stay outside Git. The accepted plate benchmark is recorded in [validation/latest-cloud-run.json](validation/latest-cloud-run.json). The broader VIN-based delivery replay and its input/catalog coverage gaps are recorded in [validation/delivery-replay.json](validation/delivery-replay.json).

## Standalone repository

This project was extracted from Airstrike into `tothemoon2k/Parts-API`. Run commands from this repository root. Local credentials are in the gitignored `.env`; original provider env files, deployment records, raw captures and investigation tools are preserved in gitignored `.context/`. The existing start command reads process environment variables; it does not automatically load `.env`. Keep runtime/proxy configuration explicit when starting a new environment. Historical capture paths identify their original locations.
