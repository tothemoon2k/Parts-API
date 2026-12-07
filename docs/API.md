# Parts API

`POST https://api.tryairstrike.com/v1/parts/search` uses an Airstrike customer bearer key. Both live and test keys read real inventory. Supply a VIN **or** plate/state, plus a component. Select one retailer per request; omit `retailer` for AutoZone.

```json
{"retailer":"oreilly","plate":"EXAMPLE","state":"NC","component":"spark plug","quantity":5}
```

The plate is illustrative. For VIN use `{"retailer":"oreilly","vin":"<17-character VIN>","component":"battery"}`. `quantity` is O’Reilly-only, defaults to one, and must be a positive integer. It means retailer sale units: five packs means five packs, not five pieces. The registration state never changes the Charlotte search area.

| Retailer | Coverage | Quantity output | Client timeout |
| --- | --- | --- | --- |
| `autozone` (default) | 18 Charlotte city stores | Directly reported `quantity` | At least 20 seconds |
| `oreilly` | 9 Charlotte city-directory stores | `quantity: null`; `requestedQuantity` and `canFulfillNow: true` confirm the requested amount | At least 120 seconds |

`parts` contains one available SKU/store row, ordered by price ascending. Rows include product identity, brand/manufacturer when supplied, descriptions, images, specifications, fitment notes, store address/contact, price, core charge and observation time. Unknown retailer fields stay null. AutoZone fitment is an array of variants; O’Reilly fitment is an object containing status and notes. The [OpenAPI contract](openapi.json) defines each retailer’s shape.

Prices are USD per sale unit, before tax and separately reported core charges. `count` counts rows, not units. Inventory is a fresh observation, never a reservation. O’Reilly’s `fulfillmentSource` is `retailer_single_unit_availability` for one unit and `retailer_cart_quantity_validation` for larger amounts. Transfers are excluded from current on-hand stock. Exact O’Reilly counts remain unknown; inability to supply five does not establish zero stock.

HTTP 200 requires `dataComplete: true`: all store catalogs, the union of their candidate parts, details and every part/store inventory cell must reconcile. A complete empty result is valid. Never display partial non-2xx results as complete city inventory. `fitmentComplete` can remain false even when inventory coverage is complete; display equipment restrictions before selecting a part.

One distinct search per retailer runs at a time; identical overlapping searches can share work. Keys allow 60 requests/minute with burst 10, subject to worker capacity. Follow `Retry-After` on 429; use bounded backoff for 503/504. Startup, recovery and retailer errors return unavailable rather than cached inventory. Responses carry `X-Request-Id` and `Cache-Control: no-store`.

Measured O’Reilly single-unit runs took 5.31–8.77 seconds over 12 consecutive checks; quantity-five/seventeen spark-plug examples took 35–44 seconds, including guest-cart cleanup. The production release smoke test returned complete nine-store results in 6.16 seconds for one alternator and 43.67 seconds for five spark plugs. `lookupTimeMs` excludes the caller’s network time. These measurements are not a latency or uptime guarantee; multi-unit searches do not currently meet the ten-second target. Both retailers remain subject to upstream availability.

| Status | Meaning |
| --- | --- |
| 200 | Complete inventory, possibly empty |
| 400 | Invalid JSON, unsupported fields or conflicting identifiers |
| 401 | Missing or invalid API key |
| 413 | Body exceeds 2 KB |
| 415 | Use application/json |
| 422 | Ambiguous vehicle or component |
| 429 | Rate limit or worker capacity reached |
| 503 | Service unavailable or incomplete upstream data |
| 504 | Lookup deadline exceeded |
