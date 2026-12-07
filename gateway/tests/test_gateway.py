import asyncio
import hashlib
import json
import tempfile
import unittest
from pathlib import Path

import httpx
from app import create_app

KEY = 'as_test_example_customer'
WORKER_TOKEN = 'private-worker-token-' + 'x' * 40


class GatewayTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.path = Path(self.tmp.name) / 'customers.toml'
        self.path.write_text('[[customer]]\nkey_sha256="' + hashlib.sha256(KEY.encode()).hexdigest() + '"\n')
        self.calls = []
        self.status, self.payload = 200, {'dataComplete': True, 'parts': [], 'count': 0}
        self.fail = False
        self.gate = None
        async def upstream(request):
            self.calls.append(request)
            if self.gate:
                await self.gate.wait()
            if self.fail:
                raise httpx.ConnectError('private diagnostic', request=request)
            return httpx.Response(self.status, json=self.payload)
        self.worker = httpx.AsyncClient(transport=httpx.MockTransport(upstream))
        self.app = create_app({'PARTS_UPSTREAM_URL': 'https://worker.example:8443',
                               'PARTS_UPSTREAM_TOKEN': WORKER_TOKEN, 'PARTS_CUSTOMERS': str(self.path)}, self.worker)
        self.client = httpx.AsyncClient(transport=httpx.ASGITransport(app=self.app), base_url='https://api.tryairstrike.com')
        self.headers = {'Authorization': 'Bearer ' + KEY, 'Content-Type': 'application/json'}

    async def asyncTearDown(self):
        await self.client.aclose()
        await self.worker.aclose()
        self.tmp.cleanup()

    async def post(self, data=None, **kwargs):
        return await self.client.post('/v1/parts/search', json=data or {'plate': 'DEMO123', 'state': 'NC', 'component': 'battery'}, headers=self.headers, **kwargs)

    async def test_authorization_and_revocation(self):
        self.assertEqual((await self.client.post('/v1/parts/search', json={})).status_code, 401)
        self.assertFalse(self.calls)
        self.assertEqual((await self.post()).status_code, 200)
        self.path.write_text('')
        self.assertEqual((await self.post()).status_code, 401)
        self.path.unlink()
        self.assertEqual((await self.post()).status_code, 401)

    async def test_forwarded_contract_and_secret_isolation(self):
        response = await self.post()
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.headers['cache-control'], 'no-store')
        self.assertEqual(response.headers['x-request-id'], response.json()['requestId'])
        request = self.calls[0]
        self.assertEqual(str(request.url), 'https://worker.example:8443/v1/parts/search')
        self.assertEqual(request.headers['authorization'], 'Bearer ' + WORKER_TOKEN)
        self.assertNotIn(KEY, response.text)
        self.assertNotIn(WORKER_TOKEN, response.text)

    async def test_body_query_and_type_validation(self):
        for data in ['{', '[]']:
            self.assertEqual((await self.client.post('/v1/parts/search', content=data, headers=self.headers)).status_code, 400)
        self.assertEqual((await self.post({'component': 'x' * 2050})).status_code, 413)
        self.assertEqual((await self.client.post('/v1/parts/search?a=1', json={}, headers=self.headers)).status_code, 400)
        self.assertEqual((await self.client.post('/v1/parts/search', content='{}', headers={'Authorization': 'Bearer '+KEY})).status_code, 415)
        self.assertFalse(self.calls)

    async def test_incomplete_and_transport_failures_are_not_success(self):
        self.payload = {'dataComplete': False, 'parts': []}
        self.assertEqual((await self.post()).status_code, 503)
        self.status = 401
        self.assertEqual((await self.post()).status_code, 503)
        self.fail = True
        response = await self.post()
        self.assertEqual(response.status_code, 503)
        self.assertNotIn('private diagnostic', response.text)

    async def test_busy_and_rate_limits(self):
        self.status, self.payload = 429, {'error': {'code': 'LOOKUP_BUSY'}, 'retryAfterSeconds': 10}
        self.assertEqual((await self.post()).headers['retry-after'], '10')
        for _ in range(9):
            await self.post()
        response = await self.post()
        self.assertEqual(response.status_code, 429)
        self.assertEqual(response.json()['error']['code'], 'RATE_LIMITED')
        self.assertEqual(len(self.calls), 10)

    async def test_parallel_load_has_no_unbounded_queue(self):
        self.gate = asyncio.Event()
        pending = [asyncio.create_task(self.post()) for _ in range(4)]
        for _ in range(100):
            if len(self.calls) == 4:
                break
            await asyncio.sleep(.001)
        response = await self.post()
        self.assertEqual(response.status_code, 429)
        self.assertEqual(len(self.calls), 4)
        self.gate.set()
        self.assertTrue(all(r.status_code == 200 for r in await asyncio.gather(*pending)))

    async def test_docs_cors_and_private_routes(self):
        response = await self.client.options('/v1/parts/search', headers={'Origin': 'https://docs.tryairstrike.com', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'Authorization, Content-Type'})
        self.assertEqual(response.headers['access-control-allow-origin'], 'https://docs.tryairstrike.com')
        for route in ['/readyz', '/v1/lookup', '/v1/pool/prepare', '/openapi.json']:
            self.assertEqual((await self.client.get(route, headers=self.headers)).status_code, 404)


    async def test_retailer_routing_timeout_and_distinct_worker_credentials(self):
        app = create_app({'PARTS_UPSTREAM_URL': 'https://worker.example:8443',
                          'PARTS_UPSTREAM_TOKEN': WORKER_TOKEN, 'PARTS_CUSTOMERS': str(self.path),
                          'OREILLY_UPSTREAM_URL': 'https://oreilly.example:8444',
                          'OREILLY_UPSTREAM_TOKEN': 'oreilly-private-' + 'y' * 40}, self.worker)
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url='https://api.tryairstrike.com') as client:
            for retailer, host, seconds in [('oreilly', 'oreilly.example', 90), ('autozone', 'worker.example', 12)]:
                result = await client.post('/v1/parts/search', json={'retailer': retailer, 'plate': 'DEMO123', 'state': 'NC', 'component': 'battery'}, headers=self.headers)
                self.assertEqual(result.status_code, 200)
                request = self.calls[-1]
                self.assertEqual(request.url.host, host)
                self.assertEqual(request.extensions['timeout']['read'], seconds)
                self.assertNotIn(KEY, request.headers['authorization'])
                if retailer == 'oreilly':
                    self.assertNotEqual(request.headers['authorization'], 'Bearer ' + WORKER_TOKEN)
                    self.assertEqual(json.loads(request.content)['retailer'], 'oreilly')
                else:
                    self.assertNotIn('retailer', json.loads(request.content))

    async def test_unknown_or_unconfigured_retailer_never_reaches_autozone(self):
        for retailer, expected in [('napa', 400), (None, 400), ('oreilly', 503)]:
            response = await self.post({'retailer': retailer, 'vin': 'DEMO', 'component': 'battery'})
            self.assertEqual(response.status_code, expected)
        self.assertFalse(self.calls)
