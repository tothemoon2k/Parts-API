# Parts API — current production handoff

Updated 2026-12-07. Canonical repository: `/Users/justingarner/Desktop/Code/Parts-API`, branch `main`, remote `tothemoon2k/Parts-API`. The user authorized O’Reilly production deployment; earlier staging-only and “do not ship” notes are superseded. API and docs repositories remain separate.

## Live service

`POST https://api.tryairstrike.com/v1/parts/search` accepts existing Airstrike customer keys. Default/explicit `retailer: "autozone"` searches all 18 AutoZone Charlotte city stores. `retailer: "oreilly"` searches all nine O’Reilly city-directory stores, with optional `quantity` (default one). Supply VIN or plate/state plus component. [API contract](docs/API.md), [OpenAPI](docs/openapi.json), [production operations](docs/PRODUCTION.md), [O’Reilly operations](docs/OREILLY.md).

AutoZone reports exact retailer quantities. O’Reilly reports `quantity: null`, `requestedQuantity`, `canFulfillNow: true` and the evidence source; it verifies the requested number of sale units, not total stock. Packs/sets are not converted to pieces. Both preserve conditional equipment/fitment notes. HTTP 200 requires complete catalog, details and inventory coverage; incomplete data returns non-2xx.

The gateway and delivery service remain on the existing Linux host. Independent AutoZone and O’Reilly workers run on the Windows host. AutoZone uses private TLS 8443; O’Reilly uses 8444, restricted to the gateway. No delivery implementation or AutoZone worker source was redeployed for the initial O’Reilly release; the later matching correction above updates the AutoZone worker.

## Continuous O’Reilly ownership

Production source: `C:\parts-oreilly`; private state/config: `C:\ProgramData\AirstrikeOreilly`. `AirstrikeOreillyService` starts at PartsRunner logon, supervises Node, and uses ordinary headed Chrome with the retained profile at `C:\ProgramData\AirstrikeOreillyTest\chrome-profile`. Its historical directory name is not permission to experiment: debugger 9333 and that profile belong exclusively to production. The legacy `AirstrikeOreillyTest` task is disabled. Research jobs are finished; do not restart them against this profile.

`AirstrikeOreillyWatchdog` checks every minute. Missing/unresponsive processes restart with bounded cooldown; retailer-not-ready alone does not trigger restarts. Native preparation/recovery uses a persistent limit of three attempts per rolling hour, including starts, and denial backoff of at least five minutes. Idle sessions now receive read-only protected-cart/list access checks after two minutes; readiness expires after three minutes without successful access proof. Probes never overlap customer work, never mutate carts, and run after recovery before readiness is restored. Dirty or ambiguous carts remain quarantined; never erase unknown cart contents or reset the budget to force retries.

Chrome now launches in a detached Windows process group. During rollout, the previous attached launch closed Chrome when Node exited; the same retained profile automatically prepared after restart. An isolated Windows about:blank control confirmed the detached launch survives forced Node termination. The later idle-readiness release verified a production Node restart preserved the exact Chrome process after the earlier recovery budget window expired. The final worker was ready after the multi-unit smoke test, with no cleanup-required sessions; AutoZone remained ready at all 18 stores.

Readiness and watchdog metrics publish to CloudWatch; both O’Reilly alarms were OK at release. No notification destinations or standby worker are configured. A single VM outage, upstream denial or cold recovery can still cause downtime. [Continuous-service operations](docs/CONTINUOUS_SERVICE.md) covers existing AutoZone supervision; O’Reilly has its own tasks and lifecycle.

## Component matching and duplicate-call correction — 2026-12-07

Singular `valve cover gasket` now matches AutoZone’s plural retailer category. Previously, the limited plural normalizer omitted `gaskets`, so an otherwise valid search returned COMPONENT_AMBIGUOUS. Equivalent AutoZone component names now share in-flight work; the key preserves vehicle, component order, position constraints and requested amounts. Each caller retains its original query and separate request ID. The reported 429 involved two different raw AutoZone strings competing for the same worker; the simultaneous O’Reilly call succeeded independently.

The exact three-call public replay passed: AutoZone singular and plural both returned complete 18-store / 198-cell inventory in 3.61 seconds, with matching engine timings and identical inventory payload hashes. O’Reilly returned complete nine-store / 27-cell inventory in 6.55 seconds. All 273 local/shared-Windows tests passed; the AutoZone deployment’s 162-test suite passed. Evidence: `validation/autozone-component-concurrency.json`. AutoZone’s restart required cold retailer verification; automatic recovery restored all 18 stores before validation. Different simultaneous searches on one retailer may still receive LOOKUP_BUSY. Gateway capacity and rate limits were not changed.

## Idle-readiness correction — 2026-12-07

The first post-release lookup encountered an upstream denial after about four idle hours. The previous ready flag never expired; the customer discovered the failure. The new `AccessHealth` wrapper expires proof, checks protected access while idle and requires a successful probe after recovery. Sanitized response diagnostics now distinguish HTTP 403, 429 and recognized HTTP-200 challenge responses. This corrects stale readiness; it does not prove what caused the retailer rejection. All 270 tests pass locally and on Windows. An unattended two-minute idle probe passed, followed by a complete nine-store / 72-cell alternator lookup in 7.70 seconds. Production Node restart preserved Chrome; AutoZone stayed ready across all 18 stores. Evidence: `validation/oreilly-idle-health.json`. A multi-hour first-request reliability test remains outstanding.

## Release validation

[Production evidence](validation/oreilly-production.json) records final public requests and earlier rollout failures:

- AutoZone VIN battery: HTTP 200, all 18 stores / 90 inventory cells, 52 available rows, **1.69 seconds** end to end.
- O’Reilly plate alternator, quantity one: HTTP 200, all nine stores / 72 cells, 30 available rows, **6.16 seconds**.
- O’Reilly plate spark plug, quantity five: HTTP 200, all nine stores / 171 cells, 95 available rows, **43.67 seconds**, including guest-cart cleanup.
- Public response schemas, authentication, invalid retailer/quantity handling, docs CORS and hidden private routes passed. The temporary validation key was revoked and then returned 401.
- 264 Node tests passed locally and on Windows; nine gateway tests passed locally and on Linux. The shared docs repository’s required full run passed: 6,991 core, 669 shim plus eight smoke cases, 241 planner and 49 delivery tests (five planner skips). The final docs-only quick check passed too.

One earlier public lookup returned a correct incomplete-coverage 503 (`OREILLY_PAGE_STATE_MISSING`); do not omit it or infer an uptime percentage from the final passing checks. An initial currency-object contract mismatch was fixed by normalizing USD and adding a regression test. The actual upstream Akamai rule and recovery after a real denial remain unproven. The earlier 12/12 continuity pilot over 26 minutes remains useful short-run evidence, not a long-duration reliability SLA.

**The general sub-ten-second O’Reilly goal is not achieved:** quantity-one results meet it in these samples, but multi-unit inventory remains 35–44 seconds in recent examples. Exact O’Reilly stock counts remain unavailable. The accepted minimum is requested-quantity validation. AutoZone’s previous accepted equipment criteria remain unchanged; no Toyota account is required.

## Docs and further work

Shared documentation is published from `tothemoon2k/airstrike` main to https://docs.tryairstrike.com/#tag/parts through the existing `airstrike-delivery-docs` Vercel project. Only the public contract and guides are copied there; implementation and private configuration remain here. Docs release commit: `fd1358b`.

Historical investigations are dated records in `validation/oreilly*.json`; they do not override this handoff. Raw captures, credentials, environment files, profiles, plates/VINs and detailed rollout scripts remain ignored under `.context/`. Current private rollout: `.context/oreilly-production/`; old experiment handoff now points here. The user declined retailer/support contact; do not send messages or ask again.

Future improvements are larger-quantity latency, a longer varied-traffic soak, notification delivery and standby capacity. No root-cause investigation or further live benchmark is currently queued.
