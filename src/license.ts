// Pro licence check against Polar's public customer-portal endpoint.
// No access token is shipped: the customer-portal endpoints accept only the key itself.
// Docs: https://polar.sh/docs/features/benefits/validate-license-keys (read 21 Dec 2026).

// Public identifiers of the Polar organisation, license benefit and checkout link (no secrets).
export const CONFIG = {
  organizationId: '78edad84-d88a-4463-b87c-2bfbd34df4ac',
  benefitId: 'af12d8c4-9391-4006-ae9f-145f6137046d',
  checkoutUrl: 'https://buy.polar.sh/polar_cl_Rb5IQKah9L1jcw4pixObjfZVMwJeDBOpa9x8d4YSGnt',
};
const API = 'https://api.polar.sh/v1/customer-portal/license-keys/validate';

const REVALIDATE_MS = 7 * 24 * 3600 * 1000;
const OFFLINE_GRACE_MS = 30 * 24 * 3600 * 1000;

export interface LicenceState { ok: boolean; checkedAt: number; lastOkAt: number }

export interface Store {
  getKey(): Promise<string | undefined>;
  setKey(key: string | undefined): Promise<void>;
  getState(): LicenceState | undefined;
  setState(s: LicenceState | undefined): Promise<void>;
}

/** `body` is the parsed JSON response when there is one. */
export type Fetcher = (url: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<{ status: number; body?: unknown }>;

export const isConfigured = () => !CONFIG.organizationId.endsWith('_TBD');

/** Returns 'valid' | 'invalid' | 'offline'. */
export async function validateRemote(key: string, fetcher: Fetcher): Promise<'valid' | 'invalid' | 'offline'> {
  if (!isConfigured()) return 'invalid';
  const body: Record<string, string> = { key: key.trim(), organization_id: CONFIG.organizationId };
  if (CONFIG.benefitId) body.benefit_id = CONFIG.benefitId;
  try {
    const r = await fetcher(API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (r.status === 200) {
      // Polar answers 200 only for a granted, unexpired key; check the body too in case that changes.
      const b = (r.body && typeof r.body === 'object' ? r.body : {}) as { status?: unknown; organization_id?: unknown };
      if (b.status !== undefined && b.status !== 'granted') return 'invalid';
      if (b.organization_id !== undefined && b.organization_id !== CONFIG.organizationId) return 'invalid';
      return 'valid';
    }
    if ([400, 403, 404, 422].includes(r.status)) return 'invalid';
    return 'offline'; // 429, 5xx, proxies: keep the cached result within the grace period
  } catch {
    return 'offline';
  }
}

/** Decide Pro status, re-checking at most weekly and tolerating 30 days offline. */
export async function isPro(store: Store, fetcher: Fetcher, now = Date.now()): Promise<boolean> {
  const key = await store.getKey();
  if (!key) return false;
  const st = store.getState();
  if (st && st.ok && now - st.checkedAt < REVALIDATE_MS) return true;
  const r = await validateRemote(key, fetcher);
  if (r === 'valid') {
    await store.setState({ ok: true, checkedAt: now, lastOkAt: now });
    return true;
  }
  if (r === 'offline') {
    // only a key whose last answer was "valid" keeps working offline; a revoked key never does
    return !!(st && st.ok && st.lastOkAt && now - st.lastOkAt < OFFLINE_GRACE_MS);
  }
  await store.setState({ ok: false, checkedAt: now, lastOkAt: st?.lastOkAt ?? 0 });
  return false;
}
