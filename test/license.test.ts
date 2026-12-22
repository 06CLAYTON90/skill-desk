import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as lic from '../src/license';

// Tests that need the unconfigured (as-shipped-before-setup) state set it explicitly,
// so the suite still passes after tools/configure.py has filled in the real IDs.
function unconfigured<T>(f: () => Promise<T>): Promise<T> {
  const saved = { ...lic.CONFIG };
  lic.CONFIG.organizationId = 'POLAR_ORG_ID_TBD';
  return f().finally(() => Object.assign(lic.CONFIG, saved));
}

function memStore(key?: string, state?: lic.LicenceState): lic.Store & { state?: lic.LicenceState } {
  const s: any = { key, state };
  return {
    getKey: async () => s.key, setKey: async (k: string | undefined) => { s.key = k; },
    getState: () => s.state, setState: async (x: lic.LicenceState | undefined) => { s.state = x; },
    get state() { return s.state; },
  } as any;
}
const DAY = 24 * 3600 * 1000;

test('unconfigured build never unlocks and never calls the network', () => unconfigured(async () => {
  let calls = 0;
  const f: lic.Fetcher = async () => { calls++; return { status: 200 }; };
  assert.equal(lic.isConfigured(), false);
  assert.equal(await lic.validateRemote('k', f), 'invalid');
  assert.equal(await lic.isPro(memStore('k'), f), false);
  assert.equal(calls, 0);
}));

test('no key means not pro', async () => {
  assert.equal(await lic.isPro(memStore(), async () => ({ status: 200 })), false);
});

test('recent ok state is trusted without a network call', async () => {
  const now = 1_000_000_000_000;
  let calls = 0;
  const st = memStore('k', { ok: true, checkedAt: now - DAY, lastOkAt: now - DAY });
  assert.equal(await lic.isPro(st, async () => { calls++; return { status: 404 }; }, now), true);
  assert.equal(calls, 0);
});

test('stale ok state in an unconfigured build is dropped', () => unconfigured(async () => {
  const now = 1_000_000_000_000;
  // validateRemote returns 'invalid' when unconfigured, so exercise grace through a configured copy
  const st = memStore('k', { ok: true, checkedAt: now - 10 * DAY, lastOkAt: now - 10 * DAY });
  // unconfigured => invalid => not pro and state flips to ok:false
  assert.equal(await lic.isPro(st, async () => ({ status: 200 }), now), false);
  assert.equal(st.state?.ok, false);
}));

test('configured: valid, invalid, offline grace', async () => {
  const saved = { ...lic.CONFIG };
  Object.assign(lic.CONFIG, { organizationId: '00000000-0000-4000-8000-000000000000', benefitId: '' });
  try {
    const now = 1_000_000_000_000;
    let body = '';
    const ok: lic.Fetcher = async (_u, i) => { body = i.body; return { status: 200 }; };
    const st = memStore(' key-1 ');
    assert.equal(await lic.isPro(st, ok, now), true);
    assert.deepEqual(JSON.parse(body), { key: 'key-1', organization_id: lic.CONFIG.organizationId });
    assert.equal(await lic.isPro(memStore('k'), async () => ({ status: 404 }), now), false);
    const off: lic.Fetcher = async () => { throw new Error('net'); };
    const within = memStore('k', { ok: true, checkedAt: now - 10 * DAY, lastOkAt: now - 10 * DAY });
    assert.equal(await lic.isPro(within, off, now), true);
    const beyond = memStore('k', { ok: true, checkedAt: now - 40 * DAY, lastOkAt: now - 40 * DAY });
    assert.equal(await lic.isPro(beyond, off, now), false);
    assert.equal(await lic.isPro(memStore('k'), async () => ({ status: 500 }), now), false);
  } finally {
    Object.assign(lic.CONFIG, saved);
  }
});

test('configured: response bodies and status codes', async () => {
  const saved = { ...lic.CONFIG };
  const org = '00000000-0000-4000-8000-000000000000';
  lic.CONFIG.organizationId = org;
  try {
    const cases: [number, unknown, string][] = [
      [200, { status: 'granted', organization_id: org }, 'valid'],
      [200, undefined, 'valid'],
      [200, { status: 'revoked', organization_id: org }, 'invalid'],
      [200, { status: 'disabled', organization_id: org }, 'invalid'],
      [200, { status: 'granted', organization_id: 'other-org' }, 'invalid'],
      [404, { error: 'ResourceNotFound' }, 'invalid'],
      [400, {}, 'invalid'], [422, {}, 'invalid'],
      [429, {}, 'offline'], [500, {}, 'offline'], [503, undefined, 'offline'],
    ];
    for (const [status, body, want] of cases) {
      assert.equal(await lic.validateRemote('k', async () => ({ status, body })), want, `${status} ${JSON.stringify(body)}`);
    }
    // a revoked key flips a stale ok state to not-pro and records it
    const now = 1_000_000_000_000;
    const st = memStore('k', { ok: true, checkedAt: now - 8 * DAY, lastOkAt: now - 8 * DAY });
    assert.equal(await lic.isPro(st, async () => ({ status: 404 }), now), false);
    assert.equal(st.state?.ok, false);
    // a revoked key must NOT come back while offline, even inside the 30-day grace window
    assert.equal(await lic.isPro(st, async () => { throw new Error('offline'); }, now + DAY), false);
    assert.equal(await lic.isPro(st, async () => ({ status: 429 }), now + DAY), false);
    // re-granted on Polar: works again
    assert.equal(await lic.isPro(st, async () => ({ status: 200, body: { status: 'granted', organization_id: org } }), now + DAY), true);
  } finally {
    Object.assign(lic.CONFIG, saved);
  }
});

test('benefit id is sent when configured', async () => {
  const saved = { ...lic.CONFIG };
  Object.assign(lic.CONFIG, { organizationId: 'o', benefitId: 'b' });
  try {
    let sent = '';
    await lic.validateRemote(' k ', async (_u, i) => { sent = i.body; return { status: 404 }; });
    assert.deepEqual(JSON.parse(sent), { key: 'k', organization_id: 'o', benefit_id: 'b' });
  } finally {
    Object.assign(lic.CONFIG, saved);
  }
});
