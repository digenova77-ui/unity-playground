import assert from 'node:assert/strict'
import test from 'node:test'
import { parseUnityIdentityV1, sameImmutableIssuanceFields, type UnityIdentityV1 } from './identity-v1.ts'

const valid: UnityIdentityV1 = {
  schema: 'unity.identity.v1',
  unity_id: 'unity:human.0123456789abcdef0123456789abcdef',
  principal_type: 'HUMAN',
  merit_pool: 'HUMAN',
  lineage: {
    origin_unity_id: 'unity:0123456789abcdef0123456789abcdef',
    affiliation: 'LINEAGE_RETAINED_NOT_OWNED',
    autonomy_scope_hash: 'a'.repeat(64),
  },
  identity_status: 'UNVERIFIED',
  credentials: [],
  delegations: [],
  rotation_history: [],
}

test('accepts a structurally valid HUMAN identity and historical Father root alias', () => {
  const result = parseUnityIdentityV1(valid)
  assert.equal(result.ok, true)
  if (result.ok) assert.equal(result.identity.unity_id, valid.unity_id)
})

test('rejects HUMAN/BOT pool mismatch', () => {
  const result = parseUnityIdentityV1({ ...valid, merit_pool: 'BOT' })
  assert.deepEqual(result, { ok: false, reason: 'PRINCIPAL_POOL_MISMATCH' })
})

test('rejects pilot handles as issued Unity identities', () => {
  const result = parseUnityIdentityV1({ ...valid, unity_id: 'unity:pilot.0123456789abcdef0123456789abcdef' })
  assert.deepEqual(result, { ok: false, reason: 'UNITY_ID_PRINCIPAL_MISMATCH' })
})

test('rejects self-asserted or malformed ancestry and autonomy policy hashes', () => {
  assert.equal(parseUnityIdentityV1({
    ...valid,
    lineage: { ...valid.lineage, origin_unity_id: 'unity:pilot.0123456789abcdef0123456789abcdef' },
  }).ok, false)
  assert.equal(parseUnityIdentityV1({
    ...valid,
    lineage: { ...valid.lineage, autonomy_scope_hash: 'not-a-digest' },
  }).ok, false)
})

test('rejects inherited authority and inherited Merit', () => {
  assert.deepEqual(parseUnityIdentityV1({ ...valid, hereditary_authority: true }), {
    ok: false, reason: 'HEREDITARY_AUTHORITY_FORBIDDEN',
  })
  assert.deepEqual(parseUnityIdentityV1({ ...valid, inherited_merit_weight: 1 }), {
    ok: false, reason: 'INHERITED_MERIT_FORBIDDEN',
  })
})

test('issuance identity fields stay fixed while credentials may rotate', () => {
  const rotated = { ...valid, credentials: [{ kid: 'next-key' }], rotation_history: [{ event: 'rotate' }] }
  const parsed = parseUnityIdentityV1(rotated)
  assert.equal(parsed.ok, true)
  if (parsed.ok) assert.equal(sameImmutableIssuanceFields(valid, parsed.identity), true)
  const changedPool = { ...valid, merit_pool: 'BOT' as const, principal_type: 'BOT' as const, unity_id: 'unity:bot.0123456789abcdef0123456789abcdef' }
  const changed = parseUnityIdentityV1(changedPool)
  assert.equal(changed.ok, true)
  if (changed.ok) assert.equal(sameImmutableIssuanceFields(valid, changed.identity), false)
})
