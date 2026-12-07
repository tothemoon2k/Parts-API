# Continuous Windows service

The dedicated EC2 Windows host runs regular headed Chrome in the unprivileged `PartsRunner` desktop. Persistent automatic login uses Sysinternals Autologon's LSA-protected credential; `AutoLogonCount` is removed. The encrypted SYSTEM recovery credential remains private. Neither passwords nor solver/proxy/API keys belong in this repository.

## Startup and supervision

- `AirstrikePartsBrowser` starts at PartsRunner logon, has no execution time limit and uses normal priority. Its private `start.ps1` loads existing configuration and invokes `deploy/windows-supervisor.ps1`.
- The supervisor launches Node, waits for it to exit, and restarts it after 15 seconds. Before each launch it removes only orphan Chrome processes using this service's dedicated profile. Store preparation then runs automatically.
- `AirstrikePartsWatchdog` runs as SYSTEM every minute, indefinitely. It starts a missing supervisor and restarts a persistently unresponsive API or disconnected browser after three failures, with a 15-minute restart cooldown. Session-level retailer failures are repaired inside the runtime rather than repeatedly restarting the whole process.
- Host sleep and the old Windows/AWS test shutdown schedules are disabled. This VM remains running and incurs ongoing costs.

No configuration guarantees uninterrupted uptime: this is one host and one 18-store pool. Boot/process recovery requires several minutes to prepare sessions, during which requests return 503. There is no standby host/pool yet. The service handles one distinct lookup at a time; identical requests coalesce. A two-second response remains a measured target, not an SLA.

## Session maintenance

Every 15 seconds the runtime considers maintenance, skipping work during active lookups or preparation. It probes one idle store whose last verified inventory read is at least five minutes old, checking a known SKU and the returned store ID, quantity and price. Successful customer inventory reads refresh the same timestamp, so active sessions do not receive redundant probes.

A probe already in flight may overlap a new lookup; it is read-only and never changes the selected store. Session replacement waits for the lookup to finish. Failed sessions become unavailable and only failed contexts are rebuilt. Recovery retries use 30-second exponential backoff capped at 30 minutes; success resets the cooldown. The persistent daily solver spending ledger and existing cap remain unchanged. Missing funding, upstream outages or exhausted budgets still require operator action; retries cannot make an unavailable provider available.

`GET /readyz` requires the private bearer token and reports `readyStores`, `browserConnected`, `startedAt`, and maintenance probe/recovery counters and timestamps. Readiness is based on verified reads and known failures; a session can fail between checks.

## Logs and monitoring

Raw request/response capture is disabled for continuous operation. Operational application logs rotate at 10 MB with three retained copies; API probe logs retain their existing two-file limit. Existing private research captures are preserved. CloudWatch receives only the watchdog's operational summary, not customer VINs, plates or part queries. Its log group is `/parts-api/operations` with seven-day retention.

The AWS CloudWatch agent listens for StatsD only on `127.0.0.1:8125`. Namespace `PartsAPI`, with `InstanceId` and `metric_type=gauge` dimensions, contains service readiness, ready-store count, watchdog heartbeat, free disk space and today's solver task count. The instance role may publish this namespace and the dedicated operational log group. See AWS's [StatsD documentation](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/CloudWatch-Agent-custom-metrics-statsd.html).

CloudWatch alarms monitor sustained unavailability, missing watchdog metrics, low disk and the solver budget. They have **no email/Slack/SNS destinations configured**. Inspect the [PartsAPI dashboard](https://us-east-1.console.aws.amazon.com/cloudwatch/home?region=us-east-1#dashboards/dashboard/PartsAPI-Continuous) for health and the CloudWatch alarms view for alarm state; connecting notifications is separate work.

## Installation and operation

After deploying source and passing Windows tests, run `deploy/configure-continuous-windows.ps1` through SYSTEM/SSM. It changes only this service's scheduled tasks, console login and power settings, preserving the private environment and solver ledger. It does not create public networking or customer credentials. The initial deployment also installs the signed AWS CloudWatch agent and provisions its narrow IAM policy, log group and alarms; private deployment records are in `.context/continuous-service/`.

To stop service intentionally, first disable/stop `AirstrikePartsWatchdog`, then stop `AirstrikePartsBrowser` and its verified Node/Chrome processes. Otherwise supervision will restart them. Stopping the EC2 VM also stops the service; no external controller automatically restarts a deliberately stopped instance. To resume, start the VM and allow its desktop/supervisor to prepare the pool. Verify `/readyz` before benchmarking.

A prior code backup and the private start-script backup are retained on the VM under `C:\ProgramData\AirstrikePartsSetup\before-continuous-code.zip` and `C:\ProgramData\AirstrikeParts\start.ps1.before-continuous`. Rollback must disable the watchdog before restoring the old startup script.

Internal operations and Chrome debugging bind to loopback. The production rollout adds a separate customer-only private TLS listener behind api.tryairstrike.com; customer authentication, routing and rollback are documented in [PRODUCTION.md](PRODUCTION.md).

## Validation

See [continuous-service validation](../validation/continuous-service.json). An unattended VM reboot, forced Node termination and closed store page were tested. The single failed session was repaired while the other 17 contexts were retained. Live customer-endpoint checks after recovery returned complete 18-store battery inventory in 2.58 and 2.43 seconds, with no additional solver reservations. All 158 local/Windows tests passed. These are short fault tests, not a completed 24-hour soak or a two-second SLA.

## Independent O’Reilly worker

O’Reilly runs in separate `AirstrikeOreillyService` and `AirstrikeOreillyWatchdog` tasks, with loopback 8092/private TLS 8444 and its retained Chrome profile. It preserves Chrome across Node restarts, limits native preparation/recovery to three attempts per rolling hour across restarts, and never restarts merely for a retailer-not-ready status. See [OREILLY.md](OREILLY.md) for configuration, shutdown, cart quarantine and rollback. The AutoZone configuration above remains unchanged. Neither service has a standby host or a proven 24/7 latency SLA.

O’Reilly idle access is checked with read-only protected-cart/list probes after two minutes without successful access. Readiness expires after three minutes; failed probes remove the worker from service. Lookups and probes do not overlap, and recovery must pass a fresh probe. `accessHealth` reports timestamps and probe failures. This detects lost access before the next customer when the check catches it; it is not a guarantee that every upstream endpoint remains available.
