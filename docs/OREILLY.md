# O’Reilly service

O’Reilly uses the same customer route and keys as AutoZone: `POST /v1/parts/search`, with `retailer: "oreilly"` and optional positive integer `quantity` (default one). See [API.md](API.md) for customer semantics, [PRODUCTION.md](PRODUCTION.md) for ingress, and [STATUS.md](../STATUS.md) for the current release state.

## Verified coverage and limits

The official Charlotte city directory lists nine stores: 1801, 1803, 2004, 2109, 2115, 4683, 5019, 5331 and 6405. Every lookup checks each store’s paginated catalog, unions the candidates and validates every candidate/store cell. HTTP 200 requires complete catalog, part detail, inventory and price coverage. Only verified positive rows appear in `parts`, sorted by price; partial failures are non-2xx. Inventory is not cached.

Exact stock counts remain null. For quantity one, nearby-store responses directly establish current single-unit availability. For larger quantities, the generic availability endpoints are unsuitable: live controls reported in-stock even for 999 units. The adapter instead verifies the retailer cart’s actual requested quantity, product identity, selected store and immediate-stock flag. Transfer stock is excluded, including same-day transfers. A negative five-unit result does not mean zero stock.

Quantities count retailer sale units. Packs/sets are not converted into individual pieces. Prices are per sale unit, before tax and separate core charges. Fitment restrictions remain conditional; plate/VIN lookup does not resolve every installed equipment option. Manufacturer, warranty and other fields remain null when absent.

## Persistent worker

`oreilly-service.cjs` runs independently from AutoZone on the existing Windows EC2 host, with code in `C:\parts-oreilly` and private configuration/state in `C:\ProgramData\AirstrikeOreilly`. `OREILLY_SERVICE_CONFIG` points to private `service.json`. It contains the worker token, Chrome/profile/state paths, loopback/debugger ports and private TLS settings. Never commit that file.

The service adopts ordinary headed Chrome on loopback 9333. Its retained profile stays at `C:\ProgramData\AirstrikeOreillyTest\chrome-profile` to preserve the tested session. The historical directory name does not mean it is available for experiments: **no research job may attach to or mutate the production browser**. Use one default context, direct egress and no proxy, identity rotation or challenge solver for O’Reilly. AutoZone retains its separate existing configuration.

`AirstrikeOreillyService` runs at PartsRunner logon through `deploy/oreilly-supervisor.ps1`, with no execution limit; it restarts Node after 15 seconds while preserving Chrome. The existing host’s persistent desktop login and no-sleep settings support unattended startup. `AirstrikeOreillyWatchdog` runs every minute, restarting only a missing/unresponsive service after three failed checks and a 15-minute restart cooldown. Retailer unavailability alone never triggers a restart loop. AutoZone’s tasks and processes are separate.

The loopback HTTP listener is 8092; `/healthz` is liveness, authenticated `/readyz` reports verified readiness and recovery state. Customer-only TLS is on private port 8444, accessible only from the gateway host. It reuses the private worker certificate, with its own bearer token. Node lifecycle failures reconnect to the same browser/profile.

## Recovery and cart safety

Known denials stop queued retailer work and return unavailable. Maintenance runs every 15 seconds. After two minutes without a successful lookup/access probe, an idle worker performs read-only protected-cart and guest-list checks. Probes validate guest state, empty carts/lists and the selected store without navigating or changing it. They never overlap a customer search. Readiness expires after three minutes without fresh proof, and any probe failure immediately makes the worker unavailable. A lookup arriving during a probe waits for it and checks readiness again. Successful complete lookups refresh the access timestamp; incomplete lookups do not. Recovery must pass these checks before returning to service. A stopped runtime can attempt native same-profile preparation after at least five minutes, with exponential backoff capped at 30 minutes. A persistent rolling-hour ledger limits **initial preparation plus recovery to three attempts**, including across process restarts. This is a conservative operational limit, not a known retailer rate threshold. Invalid/unwritable ledgers fail closed. Healthy queries do not consume the recovery budget.

Recovery waits for active work to drain and refuses extra browser contexts, disconnected browsers or dirty/ambiguous carts. Multi-unit checks start with an empty guest cart/list, create only their own test entries, verify the vehicle and all product/store identities, then remove the test entries and verify cleanup before completing. They never sign in, check out, reserve inventory or erase pre-existing items. An uncertain cleanup quarantines the session for investigation; a restart does not clear it.

Runtime settings use parallel catalog reads (three), detail reads (four), a shared request limit of eight, the single-unit nearby-store path, shopping-list cart setup and parallel inventory fragments. One distinct search runs at a time; identical in-flight requests coalesce. Location-specific reads isolate the public store cookies while retaining native session/security cookies. The private gateway allows 90-second reads and a 95-second overall upstream bound for O’Reilly; clients should allow 120 seconds. A client timeout does not interrupt cleanup.

## Evidence

[Idle-readiness validation](../validation/oreilly-idle-health.json): 270 local and Windows tests passed, an unattended two-minute idle probe refreshed access proof, and the next complete nine-store lookup took 7.70 seconds on the production worker. Node restart preserved Chrome. Four-hour idle/first-request reliability remains unvalidated.

[Production validation](../validation/oreilly-production.json): public checks returned complete AutoZone inventory in 1.69 seconds, O’Reilly one-unit alternator inventory in 6.16 seconds and five-unit spark-plug inventory in 43.67 seconds. All final responses matched OpenAPI. An earlier lookup returned a correct incomplete-coverage 503; passing samples do not establish an uptime rate. The Node supervisor restored readiness using the retained profile. A separate no-retailer Windows control confirmed detached Chrome survives Node termination, fixing the attached-console lifecycle found during rollout.

[Access validation](../validation/oreilly-access-20261207.json): 12/12 single-unit full calls passed over 26 minutes in 5.31–8.77 seconds (mean 6.93), with 1,458 audited part/store cells, 551 source HTTP 200 responses, no mismatches/cache hits/403/429. Quantity-five and quantity-seventeen spark-plug checks passed in 38.45 and 35.32 seconds; bounded read retries handled retailer application-error pages, and cleanup completed.

[Retention validation](../validation/oreilly-retention-20261207.json) and the access report distinguish browser/runtime continuity from upstream availability. A synthetic **local** stopped-gate test recovered on the same profile after the cooldown; it was not proof of recovery from a real retailer 403. The underlying Akamai rule remains unknown. These short tests do not establish a long-term uptime SLA. Larger quantities do not meet the original ten-second target.

Earlier experiments are recorded in `validation/oreilly*.json`. Their dates and modes matter: multi-context/sharded pools, proxy experiments and their publication holds are historical, not production settings. `oreilly-server.cjs` remains a research entrypoint; production uses `oreilly-service.cjs`.

## Operation and rollback

Stage checked source/dependencies in `C:\parts-oreilly`, private config in the state directory, then run `deploy/configure-oreilly-service.ps1` as SYSTEM. It disables the legacy `AirstrikeOreillyTest` task, terminates only its verified Node host and adopts the living Chrome process. Never delete the retained profile or reset `recovery-budget.json` to evade a cooldown.

Operational logs rotate locally. Sanitized upstream-failure events include UTC time, endpoint template, HTTP status, challenge classification, Retry-After seconds and response size. Vehicle identifiers, URLs with query strings, response bodies and cookies are excluded. Probe success/failure and `accessHealth` timestamps are visible in authenticated readiness. These protected-cart checks prove recent access, not that every catalog or vehicle endpoint will succeed. `status.json` and `watchdog.json` contain readiness; StatsD publishes `OreillyServiceReady` and `OreillyWatchdogHeartbeat` to the existing CloudWatch agent. CloudWatch alarms track five minutes of unavailability or three minutes of missing watchdog heartbeat. Alarm notification destinations are not configured; this remains one host without standby capacity.

To take O’Reilly offline, remove its two upstream settings from `/etc/parts-api-gateway/env` and restart only `parts-api-gateway`; O’Reilly requests then return 503 while AutoZone remains available. Disable/stop `AirstrikeOreillyWatchdog`, stop `AirstrikeOreillyService`, and terminate only its verified Node process after outstanding work drains. Preserve Chrome and carts for reconciliation. For code rollback, restore the known-good release/config with the watchdog disabled, then restart the O’Reilly task and verify private/public inventory. Do not re-enable the old research host alongside production.
