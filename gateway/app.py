"""Customer-authenticated ingress for the private Parts API worker."""
from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import math
import os
import ssl
import time
import tomllib
import uuid
from contextlib import asynccontextmanager
from pathlib import Path

import httpx
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

log = logging.getLogger("parts.gateway")


class Customers:
    def __init__(self, path):
        self.path = Path(path)
        self.stamp = None
        self.hashes = set()

    def accepts(self, key):
        if not key or len(key) > 256:
            return False
        try:
            stamp = self.path.stat().st_mtime_ns
            if stamp != self.stamp:
                with self.path.open("rb") as file:
                    rows = tomllib.load(file).get("customer", [])
                self.hashes = {row["key_sha256"] for row in rows if not row.get("disabled", False)}
                self.stamp = stamp
        except (OSError, ValueError, KeyError):
            # Never keep accepting cached keys if the source is unavailable/corrupt.
            self.stamp = None
            self.hashes.clear()
            return False
        return hashlib.sha256(key.encode()).hexdigest() in self.hashes


class RateLimit:
    def __init__(self, per_minute=60, burst=10, now=time.monotonic):
        self.rate, self.burst, self.now = per_minute / 60, burst, now
        self.buckets = {}

    def check(self, key):
        now = self.now()
        tokens, at = self.buckets.get(key, (self.burst, now))
        tokens = min(self.burst, tokens + (now - at) * self.rate)
        if tokens < 1:
            self.buckets[key] = (tokens, now)
            return max(1, math.ceil((1 - tokens) / self.rate))
        self.buckets[key] = (tokens - 1, now)
        # Keys are authenticated before insertion. Expire inactive/revoked entries.
        if len(self.buckets) > 1000:
            self.buckets = {k: v for k, v in self.buckets.items() if now - v[1] < 3600}
        return 0


def create_app(env=None, client=None, now=time.monotonic):
    env = os.environ if env is None else env
    upstream = env.get("PARTS_UPSTREAM_URL", "").rstrip("/")
    token = env.get("PARTS_UPSTREAM_TOKEN", "")
    if not upstream.startswith("https://") or len(token) < 32:
        raise ValueError("An HTTPS worker URL and private worker token are required")
    oreilly_upstream = env.get("OREILLY_UPSTREAM_URL", "").rstrip("/")
    oreilly_token = env.get("OREILLY_UPSTREAM_TOKEN", "")
    if bool(oreilly_upstream) != bool(oreilly_token) or (oreilly_upstream and
            (not oreilly_upstream.startswith("https://") or len(oreilly_token) < 32)):
        raise ValueError("O'Reilly requires an HTTPS worker URL and private token")
    customers = Customers(env.get("PARTS_CUSTOMERS", "/etc/delivery-api/customers.toml"))
    limiter = RateLimit(now=now)
    active = 0
    owned = client is None
    if owned:
        context = ssl.create_default_context(cafile=env["PARTS_UPSTREAM_CA"])
        client = httpx.AsyncClient(verify=context, trust_env=False, follow_redirects=False,
                                  timeout=httpx.Timeout(12, connect=2, write=3, pool=1),
                                  limits=httpx.Limits(max_connections=4, max_keepalive_connections=4))

    @asynccontextmanager
    async def lifespan(app):
        yield
        if owned:
            await client.aclose()

    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)
    app.add_middleware(CORSMiddleware, allow_origins=["https://docs.tryairstrike.com"],
                       allow_methods=["POST"], allow_headers=["Authorization", "Content-Type"],
                       expose_headers=["X-Request-Id", "Retry-After"], max_age=600)

    @app.get("/healthz", include_in_schema=False)
    async def health():
        return {"alive": True}

    @app.post("/v1/parts/search")
    async def search(request: Request):
        nonlocal active
        request_id = str(uuid.uuid4())
        headers = {"Cache-Control": "no-store", "X-Request-Id": request_id}

        def error(status, code, message, retry=None):
            body = {"requestId": request_id, "error": {"code": code, "message": message}}
            extra = {}
            if retry:
                body["retryAfterSeconds"] = retry
                extra["Retry-After"] = str(retry)
            return JSONResponse(body, status_code=status, headers=headers | extra)

        authorization = request.headers.get("authorization", "")
        scheme, _, key = authorization.partition(" ")
        if scheme.lower() != "bearer" or not customers.accepts(key):
            return error(401, "UNAUTHORIZED", "A valid Airstrike API key is required.")
        if request.url.query:
            return error(400, "INVALID_INPUT", "Send search fields in the JSON body, not query parameters.")
        if request.headers.get("content-type", "").split(";")[0].lower() != "application/json":
            return error(415, "UNSUPPORTED_MEDIA_TYPE", "Use Content-Type: application/json.")
        body = bytearray()
        async for chunk in request.stream():
            body.extend(chunk)
            if len(body) > 2048:
                return error(413, "BODY_TOO_LARGE", "The request body must not exceed 2 KB.")
        try:
            parsed = json.loads(body)
        except (ValueError, UnicodeDecodeError):
            return error(400, "INVALID_JSON", "Send a JSON object.")
        if not isinstance(parsed, dict):
            return error(400, "INVALID_INPUT", "Send a JSON object.")
        retailer = parsed.get("retailer", "autozone")
        if retailer not in ("autozone", "oreilly"):
            return error(400, "INVALID_INPUT", "Supported retailers: autozone, oreilly.")
        if retailer == "oreilly" and not oreilly_upstream:
            return error(503, "RETAILER_UNAVAILABLE", "O'Reilly inventory is temporarily unavailable.")
        target, worker_token = (oreilly_upstream, oreilly_token) if retailer == "oreilly" else (upstream, token)
        # Preserve the deployed AutoZone input contract on its unchanged worker.
        if retailer == "autozone" and "retailer" in parsed:
            parsed = {k: v for k, v in parsed.items() if k != "retailer"}
            body = json.dumps(parsed).encode()
        retry = limiter.check(hashlib.sha256(key.encode()).hexdigest())
        if retry:
            return error(429, "RATE_LIMITED", "Too many requests for this API key.", retry)
        if active >= 4:
            return error(429, "LOOKUP_BUSY", "The parts service is busy; retry shortly.", 3)
        active += 1
        started = time.monotonic()
        try:
            async with asyncio.timeout(95 if retailer == "oreilly" else 15):
                response = await client.post(target + "/v1/parts/search", content=bytes(body),
                                             headers={"Authorization": "Bearer " + worker_token,
                                                      "Content-Type": "application/json"},
                                             timeout=httpx.Timeout(90 if retailer == "oreilly" else 12, connect=2, write=3, pool=1))
            if response.status_code not in {200, 400, 413, 422, 429, 503, 504}:
                return error(503, "LOOKUP_UNAVAILABLE", "The parts service is temporarily unavailable.")
            try:
                payload = response.json()
                if not isinstance(payload, dict):
                    raise ValueError()
            except ValueError:
                return error(503, "LOOKUP_UNAVAILABLE", "The parts service returned an invalid response.")
            if response.status_code == 200 and payload.get("dataComplete") is not True:
                return error(503, "INCOMPLETE_COVERAGE", "Complete inventory could not be verified.")
            payload["requestId"] = request_id
            if response.status_code == 429:
                headers["Retry-After"] = str(payload.get("retryAfterSeconds", 10))
            return JSONResponse(payload, status_code=response.status_code, headers=headers)
        except (httpx.HTTPError, TimeoutError):
            return error(503, "LOOKUP_UNAVAILABLE", "The parts service is temporarily unavailable.", 10)
        finally:
            active -= 1
            log.info("parts_lookup request_id=%s duration_ms=%.1f", request_id,
                     (time.monotonic() - started) * 1000)

    return app
