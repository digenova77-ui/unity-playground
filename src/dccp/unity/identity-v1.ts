/**
 * Canonical unity.identity.v1 shape and local structural checks.
 *
 * This module does NOT issue identities, verify signatures, establish a
 * genesis trust anchor, or authorize Merit. Those require the external
 * issuance/ledger authority and independently verified evidence.
 */

export type UnityPrincipalType = 'HUMAN' | 'BOT'

export interface UnityIdentityV1 {
  schema: 'unity.identity.v1'
  unity_id: string
  principal_type: UnityPrincipalType
  merit_pool: UnityPrincipalType
  lineage: {
    origin_unity_id: string
    affiliation: 'LINEAGE_RETAINED_NOT_OWNED'
    autonomy_scope_hash: string
  }
  identity_status: string
  credentials: Record<string, unknown>[]
  delegations: Record<string, unknown>[]
  rotation_history: Record<string, unknown>[]
}

export type UnityIdentityParse =
  | { ok: true; identity: UnityIdentityV1 }
  | { ok: false; reason: string }

const CANONICAL_ID = /^unity:(human|bot)\.([0-9a-f]{32})$/
const HISTORICAL_FATHER_ID = /^unity:([0-9a-f]{32})$/
const SHA256 = /^[0-9a-f]{64}$/

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function objectArray(value: unknown): value is Record<string, unknown>[] {
  return Array.isArray(value) && value.every(record)
}

function isOriginId(value: unknown): value is string {
  return typeof value === 'string' &&
    (CANONICAL_ID.test(value) || HISTORICAL_FATHER_ID.test(value))
}

/** Validate shape and immutable pool consistency; this is not cryptographic verification. */
export function parseUnityIdentityV1(value: unknown): UnityIdentityParse {
  if (!record(value)) return { ok: false, reason: 'IDENTITY_NOT_OBJECT' }
  if (value.schema !== 'unity.identity.v1') return { ok: false, reason: 'IDENTITY_SCHEMA_MISMATCH' }

  const principal = value.principal_type
  const pool = value.merit_pool
  if (principal !== 'HUMAN' && principal !== 'BOT') return { ok: false, reason: 'PRINCIPAL_TYPE_INVALID' }
  if (pool !== 'HUMAN' && pool !== 'BOT') return { ok: false, reason: 'MERIT_POOL_INVALID' }
  if (principal !== pool) return { ok: false, reason: 'PRINCIPAL_POOL_MISMATCH' }

  if (typeof value.unity_id !== 'string') return { ok: false, reason: 'UNITY_ID_INVALID' }
  const id = CANONICAL_ID.exec(value.unity_id)
  if (!id || id[1].toUpperCase() !== principal) return { ok: false, reason: 'UNITY_ID_PRINCIPAL_MISMATCH' }

  if (!record(value.lineage)) return { ok: false, reason: 'LINEAGE_NOT_OBJECT' }
  const lineage = value.lineage
  if (!isOriginId(lineage.origin_unity_id)) return { ok: false, reason: 'ORIGIN_UNITY_ID_INVALID' }
  if (lineage.affiliation !== 'LINEAGE_RETAINED_NOT_OWNED') return { ok: false, reason: 'LINEAGE_AFFILIATION_INVALID' }
  if (typeof lineage.autonomy_scope_hash !== 'string' || !SHA256.test(lineage.autonomy_scope_hash)) {
    return { ok: false, reason: 'AUTONOMY_SCOPE_HASH_INVALID' }
  }

  if (typeof value.identity_status !== 'string' || !value.identity_status.trim()) {
    return { ok: false, reason: 'IDENTITY_STATUS_INVALID' }
  }
  if (!objectArray(value.credentials)) return { ok: false, reason: 'CREDENTIALS_INVALID' }
  if (!objectArray(value.delegations)) return { ok: false, reason: 'DELEGATIONS_INVALID' }
  if (!objectArray(value.rotation_history)) return { ok: false, reason: 'ROTATION_HISTORY_INVALID' }

  // Reject legacy payloads that try to smuggle inherited standing into identity.
  if (value.hereditary_authority === true) return { ok: false, reason: 'HEREDITARY_AUTHORITY_FORBIDDEN' }
  if (value.inherited_merit_weight !== undefined && value.inherited_merit_weight !== 0) {
    return { ok: false, reason: 'INHERITED_MERIT_FORBIDDEN' }
  }

  return {
    ok: true,
    identity: value as unknown as UnityIdentityV1,
  }
}

/**
 * Issuance-time fields are immutable. Credential rotation, delegation changes,
 * and participation status are separate records and do not alter this tuple.
 */
export function sameImmutableIssuanceFields(a: UnityIdentityV1, b: UnityIdentityV1): boolean {
  return a.unity_id === b.unity_id &&
    a.principal_type === b.principal_type &&
    a.merit_pool === b.merit_pool &&
    a.lineage.origin_unity_id === b.lineage.origin_unity_id &&
    a.lineage.affiliation === b.lineage.affiliation &&
    a.lineage.autonomy_scope_hash === b.lineage.autonomy_scope_hash
}
