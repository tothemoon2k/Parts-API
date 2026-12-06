# Parts API handoff

Updated 2026-12-06. This is the authoritative current status.

## Accepted AutoZone milestone

The user accepted the AutoZone prototype and explicitly waived deeper factory-equipment resolution. There is no active equipment-data blocker for this milestone. Conditional fitment notes remain accurate in API responses; do not change `fitmentComplete` to true or invent installed equipment.

The accepted plate/state benchmark passed 12/12 live lookups across all 18 Charlotte stores in 1.95–4.64 seconds, averaging 2.90 seconds. It covers alternators, brake rotors, batteries, spark plugs and ball joints, including an eight-minute idle test. All 3,492 inventory cells matched raw quantities/prices/core charges; 216 inventory requests returned 200 with no transport failures or browser cache hits. All 3,492 catalog records and 5,886 typed notes were independently checked. All 120 tests passed locally and on Windows before extraction. See [validation](validation/latest-cloud-run.json) and the [completion audit](validation/completion-audit.json).

## Component matching and delivery replay (2026-12-06)

VIN input is implemented alongside plate/state, including verification that AutoZone returns the requested VIN. A read-only export found 47 saved delivery decisions (37 test, 10 live), 13 VINs and 29 distinct inputs. No deliveries were created. The initial replay completed only five cases; that baseline is historical and superseded by the results below. Its 20 component-name failures, catalog duplicate failure and detail position conflict are resolved.

The complete 29-case replay returned complete catalog/details/inventory for **all 27 inputs containing a component**, across all 18 stores, in **1.74–9.66 seconds**, averaging **3.19 seconds**. This represents 45 historical requests. The two part-number-only inputs still return 400. Original component strings were submitted unchanged. Front brake pads returned 29 front-only candidates, seven with stock across the city, in **5.09 seconds**. All 6,858 full-pass inventory cells matched captured quantities/prices/core charges, with no cache hits.

Four targeted rechecks followed the final detail-attribute parser correction: both 12V battery cases verified voltage, front strut assemblies excluded two bare struts, and water-pump/thermostat requirements were checked. Their latest results take 1.65–2.62 seconds. The combined latest-result audit covers **6,822 cells**, zero mismatches, 576 inventory responses and 27/27 component cases under 10 seconds (mean 3.11 seconds). This is one full pass plus four targeted rechecks, not a second full pass or a selection of fastest timings. All **138 tests pass locally and on Windows**. All 18 sessions remained ready; the solver ledger stayed at 67, with no new reservations.

Root causes and fixes: whole-string category matching rejected repair qualifiers/synonyms; a preliminary single-hit endpoint was mistaken for full search; category redirects were ignored; detail requests lacked category/brand/position/variant IDs; distinct retailer variants were mistaken for duplicate pages; inventory calls exceeded the verified 27-SKU limit; and detail attributes used an array rather than the catalog's object shape. Common terms now map to verified retailer categories without model latency, unknown terms use full vehicle-aware search, requirements are retained and checked, legitimate variants remain distinct, and larger catalogs use 27-SKU batches per store.

See [current component validation](validation/component-resolution.json). [Initial replay](validation/delivery-replay.json) remains baseline evidence only. Private captures and scripts live under `.context/component-replay/` (full pass), `.context/component-rechecks/` (four targeted cases) and `.context/component-replay-final/` (latest merged audit). Reports omit VINs and customer details.

Remaining limits: extra `part_number` and `quantity` fields do not constrain results; number-only search/cross-reference is unsupported. Set/pair/volume amounts are preserved, not automatically fulfilled. Unverified requested types remain conditional (for example thermostat housings with no explicit thermostat-included evidence). Factory-equipment uncertainty remains accepted, not an active blocker.

## Continuous service and customer API

Continuous operation is configured, validated and left running on the dedicated AWS Windows VM. The AWS/Windows test shutdown schedules have been removed; the browser task has no execution time limit. Persistent LSA-backed desktop login survived a real reboot. A supervisor restarts Node after exit; a one-minute SYSTEM watchdog monitors the API/browser. Runtime maintenance checks idle store sessions and repeatedly repairs failed contexts with capped backoff, without resetting the solver ledger. Raw request/response capture is disabled for ongoing operation; operational logs rotate. CloudWatch metrics, console alarms and a dashboard are configured; notification destinations are not configured.

`POST https://api.tryairstrike.com/v1/parts/search` is deployed publicly through the authenticated customer gateway. Input is VIN or plate/state plus component. Output is one in-stock SKU/store row with price/core/upfront amounts, quantity, store details, part information, timestamps and all variant fitment notes. Shared-SKU variants do not multiply quantity. Unsupported input fields fail explicitly, incomplete results remain non-2xx, and request IDs identify responses. The existing internal `/v1/lookup` endpoint is preserved.

Contract/OpenAPI: `docs/API.md`, `docs/openapi.json`. Operations: `docs/CONTINUOUS_SERVICE.md`. Public HTTPS, Airstrike customer-key authentication, private TLS, admin-route isolation and request limits are deployed. Standby capacity and higher customer concurrency remain future work. Current runtime handles one distinct lookup at a time, with identical calls coalesced. It is one host/pool; recovery downtime and response-time variation remain possible.

158 tests pass locally and on Windows. Replaying 29 saved successful live captures through the customer serializer checked 6,966 inventory cells and 2,470 available rows; these are contract checks, not new timing runs. After the unattended reboot, a real customer-endpoint battery lookup checked all 18 stores and returned 52 available rows in 2.58 seconds. A deliberate Node termination recovered automatically. Closing one store page was detected by the scheduled health check; exactly that store was rebuilt while the other 17 contexts were retained. The final live customer lookup returned complete 18-store inventory in 2.43 seconds. No new solver reservations were used (ledger remains 67). Remote deployment hashes match local source. See `validation/continuous-service.json`; the developer SSM tunnel was closed, with the service left running independently. Private records: `.context/continuous-service/`.

## Current implementation

Windows runs regular headed Google Chrome as an unprivileged desktop user with its sandbox enabled. Two dedicated US ISP exits serve nine independent store contexts each. Inventory uses 18 concurrent browser reads. VIN/plate, catalog and detail requests use a separate direct connection pool. All catalog pages are read for every store and their union is checked across all stores.

Idle CONNECT tunnels close after 30 seconds to release provider connection slots. The Windows task runs at normal priority. Store verification cookies can restore only to the same store/browser/exit; cross-store sharing is disabled. CapSolver is configured; solver work happens during preparation, outside timed inventory lookups. Never reset its persistent spending ledger. Historical residential timeouts and provider connection-limit failures are recorded in validation files; they are not current funding/setup blockers.

## Repository and private configuration

Canonical repository: https://github.com/tothemoon2k/Parts-API
Local checkout: `/Users/justingarner/Desktop/Code/Parts-API`.

Code, tests and sanitized validation live at the repository root. `.env` holds the migrated current keys and API token. All original env files, credentials, deployment records, private diagnostic tools, screenshots and captures have moved into `.context/`. Both are excluded from Git. Do not publish raw plate/VIN responses, cookies, browser profiles or credentials.

The AWS Windows instance `i-0b58ae5e62dd06831` in `us-east-1` is configured for continuous operation, with no test shutdown schedule. Remote code remains `C:\parts-api`; private configuration remains `C:\ProgramData\AirstrikeParts`. Inspect `/readyz` before benchmarking. Do not reset its solver ledger or modify unrelated resources. The user declined contacting 2Captcha support. No Mac host or MacStadium subscription was provisioned.


## Known limits and future work

Warm preparation takes minutes and is excluded from lookup timings. One distinct lookup runs at a time. The original accepted benchmark covered one vehicle and five component types. The broader replay validates 27 component inputs across 13 VINs; neither run proves production uptime or arbitrary searches. Coverage is relative to the retailer catalog and reported pickup stock for the official Charlotte city directory; suburbs and unlisted stock are outside that evidence. Manufacturer stays unknown when only brand is supplied.

Future work can broaden vehicle/load coverage and add standby capacity. Factory-equipment integrations are optional future work, not a prerequisite to the accepted AutoZone milestone. Historical audit fields describing stricter goals remain historical evidence and must not override this acceptance.

## Windows resume note

Continuous startup now uses persistent automatic login for the dedicated unprivileged PartsRunner desktop. The SYSTEM-encrypted recovery credential remains at `C:\ProgramData\AirstrikePartsSetup\desktop-credential.dpapi`. Do not run the old one-time login restoration script or fresh-instance bootstrap on this continuous deployment: they would restore obsolete test restrictions. See `docs/CONTINUOUS_SERVICE.md` for intentional stop/resume and rollback. Local SSM tunnels are only developer access; the server does not depend on this Mac or a tunnel to stay running.

## Production release — 2026-12-06

The public gateway is live on api.tryairstrike.com; existing delivery routes and process were preserved. Three public warm lookups returned complete 18-store inventory in 2.09, 2.23 and 1.58 seconds. Public auth, input validation, docs CORS and private-route isolation passed. Engine tests: 159; gateway tests: 7 locally and on Linux; shared docs/delivery tests: 49. Source remains in separate Parts-API and Airstrike repositories. See `docs/PRODUCTION.md` and `validation/production.json`. Shared docs are live at https://docs.tryairstrike.com/#tag/parts and match the committed files byte for byte. The existing Vercel project airstrike-delivery-docs now tracks tothemoon2k/airstrike main, and the first automatic production deployment succeeded (a660823). No Vercel CLI credentials are required for future main-branch docs releases.
