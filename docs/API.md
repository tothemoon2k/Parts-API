# Customer API v1

`POST /v1/parts/search` accepts a vehicle identifier and component and returns the available pickup inventory. This initial implementation searches **AutoZone's 18 Charlotte, North Carolina city stores**. A plate's state identifies its registration; it does not change the search area. Other retailers and locations are not yet supported.

Production base URL: **https://api.tryairstrike.com**. Use your existing Airstrike customer API key. Both live and test keys read real inventory; this endpoint never places an order or reserves stock. Public reference: https://docs.tryairstrike.com/#tag/parts.

## Input

Send `Content-Type: application/json` and `Authorization: Bearer <API_KEY>`.

```json
{"plate":"DEMO123","state":"MI","component":"front brake pads"}
```

Or use `{"vin":"<17-character VIN>","component":"battery"}`. Supply exactly one identifier form. Spaces/hyphens in plates and casing are normalized. Common component aliases and qualifiers are supported; arbitrary typo correction is not promised. The example plate is illustrative.

Only `vin`, `plate`, `state`, and `component` are accepted. Unsupported fields such as `quantity`, `part_number`, `city` or `radius` return 400 instead of silently changing the meaning of the request. The older internal `/v1/lookup` endpoint retains its existing behavior.

## Output

The `parts` array is the raw available list: **one row per retailer SKU per store**, with `quantity > 0` and an observed price. The same SKU at ten stores produces ten rows. Distinct catalog variants for a shared SKU are retained in that row's `fitment` array; they do not multiply its stock quantity. `count` counts rows, not unique products or units.

Each row contains:

- `retailer`, `sku`, `partNumber`, `name`, `brand`, `manufacturer` (null if unknown).
- `productUrl`, `images`, `description`, `features`, `specifications`.
- `store`: retailer store ID, name, street address, city, state, ZIP, phone, coordinates, URL, hours and timezone. Hours retain the retailer format identified by `hoursFormat`.
- `quantity`: retailer-reported pickup sale units; `pickupAvailable`, `warranty`, `observedAt` (UTC).
- `price`, `currency` (`USD`), `coreCharge`, `upfrontPrice`, `taxIncluded` (`false`). These monetary numbers are dollars, not cents. A missing core charge stays null; upfront price stays null when it cannot be established.
- `fitment`: variant IDs, variant part names/brands, retailer fitment status, position, all typed notes/qualifiers, requested component matches and detail completeness.

Rows sort by `price` ascending, excluding core charges and tax, then SKU and store ID for ties. Prices can vary between stores. Quantities are observations, not reservations. Sets, pairs and volumes are not converted into an order quantity.

The envelope contains `requestId`, normalized `input`, resolved `vehicle`, `componentQuery`, fixed `location`, `dataComplete`, `fitmentComplete`, `coverage`, `count`, `sort`, `lookupTimeMs`, `parts` and `errors`. `componentQuery` retains component requirements and requested amounts. `lookupTimeMs` measures the lookup engine; preparation, client network and HTTP response formatting are excluded. It is not a latency guarantee.

`coverage` reports expected and fully checked stores, their IDs, unique catalog SKU count and expected/observed inventory cells. A fully checked store has completed catalog reads for every requested category and known quantities/prices for every candidate SKU, including zero-stock SKUs. Thus missing data cannot masquerade as out of stock. Scope is the retailer city directory, excluding surrounding cities.

`dataComplete: true` means the entire requested catalog/details/inventory was obtained. `fitmentComplete` remains false when factory equipment is unconfirmed; preserve and display fitment restrictions. Complete zero-stock or empty-catalog searches return HTTP 200 with `parts: []`. Incomplete upstream searches may return observed rows with `dataComplete: false` and a non-2xx status; those rows must not be presented as the complete city result.

## Status and errors

| Status | Meaning |
| --- | --- |
| 200 | Complete inventory, possibly an empty available list. |
| 400 | Invalid JSON/input, conflicting identifiers or unsupported fields. |
| 401 | Missing/invalid bearer token. |
| 413 | Request exceeds 2 KB. |
| 422 | Vehicle or component could not be resolved unambiguously. |
| 415 | Content-Type is not application/json. |
| 429 | Rate limit or lookup capacity reached; follow the `Retry-After` header. |
| 503 | Service not ready or upstream data incomplete/unavailable. |
| 504 | Lookup deadline exceeded; any included rows are partial. |

Before a lookup starts, errors use `{ "requestId": "...", "error": { "code": "INVALID_INPUT", "message": "..." } }`. Once a lookup runs, errors appear in the result envelope's `errors` array. Every response on this route has an `X-Request-Id` header. Error messages do not expose raw upstream requests, browser state or connection diagnostics. Responses use `Cache-Control: no-store`.

The per-key request allowance is 60/minute with a burst of 10. One distinct inventory lookup runs at a time; identical overlapping inputs may share a lookup. Set a 20-second client timeout. Warm results are typically a few seconds, but startup, recovery and retailer availability can produce 503 responses. Latency and continuous availability are not guaranteed.

Machine-readable contract: [openapi.json](openapi.json). The legacy diagnostic and preparation endpoints are internal; they are not intended for customer exposure.
