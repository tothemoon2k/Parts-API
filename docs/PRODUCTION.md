# Production deployment

Public route: `POST https://api.tryairstrike.com/v1/parts/search`.
Public documentation: `https://docs.tryairstrike.com/#tag/parts`.

## Ownership and request path

The `tothemoon2k/Parts-API` repository owns the inventory engine, Windows service, customer gateway and canonical `docs/openapi.json`. The `tothemoon2k/airstrike` repository owns the delivery API, shared Caddy routing and docs site. Its `delivery-api/parts-openapi.json` is a public-contract snapshot, not a second implementation. Update that snapshot and run `uv run python openapi.py` after contract changes. The existing Vercel project `airstrike-delivery-docs` (team `mypassportphoto`) now tracks Airstrike `main`, with root directory `delivery-api/docs`, and automatically deploys docs changes. This was verified with production commit `a660823`. Never copy environment files or runtime captures into the docs repository.

Caddy on the existing delivery EC2 host terminates public HTTPS. `/v1/parts/*` goes to the independent `parts-api-gateway` service at `127.0.0.1:8091`; other routes keep going to delivery at `127.0.0.1:8090`. The delivery process/database are unchanged. Gateway source is `/opt/parts-api-gateway/app.py`; it uses Python 3.12 and the existing delivery virtual environment. Unit source: `gateway/parts-api-gateway.service`.

The gateway validates SHA-256 customer-key records from `/etc/delivery-api/customers.toml`, reloading changes and failing closed when unavailable. Both live/test keys read inventory. It enforces a 2 KB JSON body, 60 requests/minute with burst 10 per key, at most four upstream callers and bounded timeouts. The worker coalesces identical calls and accepts one distinct lookup at a time. Customer credentials never reach the worker. The only browser origin enabled is `https://docs.tryairstrike.com`.

The gateway connects with verified TLS to `172.31.3.35:8443` on the Windows inventory host. The AWS ingress rule allows only the delivery host security group; Windows Firewall restricts it to delivery's private address `172.31.93.14`. The worker listener accepts only `POST /v1/parts/search`, with its separate private bearer token. Internal health, preparation and legacy lookup remain on loopback 8080. Chrome debugging remains loopback-only.

## Private configuration and certificate

Linux `/etc/parts-api-gateway/env` is root-owned, group delivery, mode 0640. It contains `PARTS_UPSTREAM_URL`, `PARTS_UPSTREAM_TOKEN`, `PARTS_UPSTREAM_CA` and `PARTS_CUSTOMERS`. Only the public certificate is copied to Linux; TLS verification is never disabled.

Windows `C:\ProgramData\AirstrikeParts\ingress-tls` holds `worker.pfx`, `passphrase` and the public `worker.cer`. ACLs allow SYSTEM/Administrators full access and PartsRunner read access. The private start script supplies `PARTS_INGRESS_HOST`, `PARTS_INGRESS_PORT`, `PARTS_TLS_PFX` and `PARTS_TLS_PASSPHRASE_FILE`. `deploy/configure-private-ingress.ps1` verifies Node can load the certificate, scopes the firewall and restarts the supervised service. Certificate generation/deployment records are private in `.context/production/`.

**Certificate expires 2027-12-06 10:48:50 UTC.** Renew before expiration: generate a new RSA/SHA-256 server certificate with IP SAN `172.31.3.35`, export the protected PFX, add the new public certificate to Linux's trust bundle alongside the old one, restart the gateway, switch Windows to the new PFX and verify a live lookup before removing the old trust certificate. Never regenerate the worker bearer token without updating both hosts.

## Deployment and rollback

Run `npm test` and `uv run --python 3.12 --with fastapi --with httpx --directory gateway python -m unittest discover -s tests -v`. Test the gateway again against the deployed Python environment. Deploy Windows source through SSM with checksums; preserve its private configuration, profiles and solver ledger. Verify private TLS/authentication and a complete 18-store lookup before enabling public Caddy routing.

Gateway updates: copy tested `app.py` and the unit, install root-owned files, then restart `parts-api-gateway`. Validate Caddy configuration before a graceful reload. Do not restart or redeploy delivery for a Parts update. Private rollout scripts and results are in `.context/production/`.

To remove the public Parts route, restore `/etc/caddy/Caddyfile.before-parts`, validate it and reload Caddy. Stop/disable `parts-api-gateway` if needed. The Windows private ingress can be rolled back using `start.ps1.before-ingress` and `AirstrikePartsSetup\before-ingress-code.zip`; disable the watchdog while restoring/restarting, then re-enable it. Existing delivery routes continue independently.

## Validation and limitations

`validation/production.json` records sanitized public checks. Initial live public VIN battery and plate starter searches checked all 18 stores in 2.09 and 2.23 seconds; a repeat battery search took 1.58 seconds. Authentication, CORS, input rejection and private-route isolation also passed. These are three warm requests, not a load test or uptime SLA.

This release has one inventory host/pool and one API gateway host. Cold preparation/recovery can take minutes. Follow 429 Retry-After and use bounded retry/backoff on 503/504. Existing readiness alarms cover the inventory service; public-route synthetic monitoring, alert delivery and a standby inventory pool remain future work. See CONTINUOUS_SERVICE.md for operational monitoring and intentional stop/resume.

## O’Reilly production routing

The gateway now selects an independent worker from the request’s `retailer` field. Omit it or use `autozone` for the original worker. `oreilly` routes to `https://172.31.3.35:8444`, configured through `OREILLY_UPSTREAM_URL` and its distinct `OREILLY_UPSTREAM_TOKEN` in the private gateway environment. The existing trusted worker certificate is shared, not customer credentials. Explicit AutoZone selection is stripped before forwarding to the unchanged AutoZone worker. Unknown retailers return 400; an unconfigured O’Reilly worker returns 503, never another retailer’s inventory.

Port 8444 is restricted by the Windows firewall to 172.31.93.14 and by the EC2 security group to the delivery gateway’s security group. Chrome/debugging and administrative health remain loopback-only. Customer TLS only exposes `POST /v1/parts/search`. Existing Caddy routing and all delivery code remain unchanged. O’Reilly has a 90-second upstream read timeout and 95-second overall bound; AutoZone keeps its existing bounds.

[O’Reilly operations](OREILLY.md) documents retained sessions, watchdog, bounded persistent recovery, quantity semantics and rollback. Removing just the O’Reilly environment settings disables that retailer without changing AutoZone. Private deployment records are under `.context/oreilly-production/`. Contract snapshots are published to the separate Airstrike docs repository; Parts implementation stays in this repository.
