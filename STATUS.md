# Parts API handoff

Updated 2026-12-06. This is the authoritative current status.

## Accepted AutoZone milestone

The user accepted the AutoZone prototype and explicitly waived deeper factory-equipment resolution. There is no active equipment-data blocker for this milestone. Conditional fitment notes remain accurate in API responses; do not change `fitmentComplete` to true or invent installed equipment.

The latest deployed build passed 12/12 live plate/state/component lookups across all 18 Charlotte stores in 1.95–4.64 seconds, averaging 2.90 seconds. It covers alternators, brake rotors, batteries, spark plugs and ball joints, including an eight-minute idle test. All 3,492 inventory cells matched raw quantities/prices/core charges; 216 inventory requests returned 200 with no transport failures or browser cache hits. All 3,492 catalog records and 5,886 typed notes were independently checked. All 120 tests passed locally and on Windows before extraction. See [validation](validation/latest-cloud-run.json) and the [completion audit](validation/completion-audit.json).

## Current implementation

Windows runs regular headed Google Chrome as an unprivileged desktop user with its sandbox enabled. Two dedicated US ISP exits serve nine independent store contexts each. Inventory uses 18 concurrent browser reads. Plate, catalog and detail requests use a separate direct connection pool. All catalog pages are read for every store and their union is checked across all stores.

Idle CONNECT tunnels close after 30 seconds to release provider connection slots. The Windows task runs at normal priority. Store verification cookies can restore only to the same store/browser/exit; cross-store sharing is disabled. CapSolver is configured; solver work happens during preparation, outside timed inventory lookups. Never reset its persistent spending ledger. Historical residential timeouts and provider connection-limit failures are recorded in validation files; they are not current funding/setup blockers.

## Repository and private configuration

Canonical repository: https://github.com/tothemoon2k/Parts-API
Local checkout: `/Users/justingarner/Desktop/Code/Parts-API`.

Code, tests and sanitized validation live at the repository root. `.env` holds the migrated current keys and API token. All original env files, credentials, deployment records, private diagnostic tools, screenshots and captures have moved into `.context/`. Both are excluded from Git. Do not publish raw plate/VIN responses, cookies, browser profiles or credentials.

The AWS Windows test instance `i-0b58ae5e62dd06831` in `us-east-1` was confirmed stopped during migration. Remote code remains `C:\parts-api`; private configuration remains `C:\ProgramData\AirstrikeParts`. Starting it again requires checking its stop schedules and preparing the warm pool. Do not modify unrelated resources. The user declined contacting 2Captcha support. No Mac host or MacStadium subscription was provisioned.

## Known limits and future work

Warm preparation takes minutes and is excluded from lookup timings. One distinct lookup runs at a time. Tests cover one vehicle and five component types; they do not prove production uptime or arbitrary searches. Coverage is relative to the retailer catalog and reported pickup stock for the official Charlotte city directory; suburbs and unlisted stock are outside that evidence. Manufacturer stays unknown when only brand is supplied.

Future work can broaden vehicle/load coverage and prepare a production service. Factory-equipment integrations are optional future work, not a prerequisite to the accepted AutoZone milestone. Historical audit fields describing stricter goals remain historical evidence and must not override this acceptance.
