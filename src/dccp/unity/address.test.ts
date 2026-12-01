import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import {
  AddressFormatError,
  coreCauseAddress,
  decodeAddress,
  decodeEfuseAddress,
  decodeUnityAddress,
  deriveEfuseAddress,
  encodeUnityAddress,
  PAYLOAD_BITS,
  shardId,
  SparseUnityIndex,
  unityPayloadBytes,
} from './address.ts'

const ZERO_U1 = 'u1aaaaaaaaaaaaaaaaaaaaaaaaaaaakhae'
const ZERO_E1 = 'e1kjvolo2j24ybhl7of2pi2mpktp5dtwk7'
const MAX_U1 = 'u17777777777777777777777777777lxqt'
const MAX_E1 = 'e1fea2tgxc74ayvzngxeyp7untnph2chka'
const SAMPLE_PAYLOAD = 866620306559407857942053458845202989581268n
const SAMPLE_U1 = 'u1t4weu7q3lwadnrfj4l33dvoiua6urdog'
const SAMPLE_E1 = 'e1c2fj7j2ykbplr2nlmxcjxa5pncbyeqpy'
const CORE_CAUSE_E1 = 'e1m5376xcusoq22cndbjqir5izydoiqi4b'
const MAX_PAYLOAD = (1n << 140n) - 1n

const recordFor = (payload: bigint) => ({
  payload,
  kind: 'flesh' as const,
  standing: 'unbound' as const,
  issuanceReceipt: 'a'.repeat(64),
  encompassed: 0,
  issuedAt: 1,
})

test('native u1/e1 golden vectors match the Oct-4 address specification', async () => {
  assert.equal(await encodeUnityAddress(0n), ZERO_U1)
  assert.equal(await deriveEfuseAddress(ZERO_U1), ZERO_E1)
  assert.equal(await encodeUnityAddress(MAX_PAYLOAD), MAX_U1)
  assert.equal(await deriveEfuseAddress(MAX_U1), MAX_E1)
  assert.equal(await encodeUnityAddress(SAMPLE_PAYLOAD), SAMPLE_U1)
  assert.equal(await deriveEfuseAddress(SAMPLE_U1), SAMPLE_E1)
  assert.equal(await coreCauseAddress(), CORE_CAUSE_E1)
  await assert.rejects(
    () => deriveEfuseAddress(ZERO_E1),
    (error: unknown) => error instanceof AddressFormatError && error.reason === 'WRONG_ADDRESS_KIND',
  )
})

test('decode preserves the exact 140-bit payload and kind', async () => {
  const unity = await decodeUnityAddress(SAMPLE_U1)
  assert.equal(unity.kind, 'unity')
  assert.equal(unity.payload, SAMPLE_PAYLOAD)
  assert.equal(unity.payloadBytes.length, 18)
  assert.ok((unity.payloadBytes[0] as number) < 16)
  const efuse = await decodeEfuseAddress(SAMPLE_E1)
  assert.equal(efuse.kind, 'efuse')
  assert.equal(efuse.payload, (await decodeAddress(SAMPLE_E1)).payload)
})

test('payload bytes are 18-byte big-endian with the top four bits zero', () => {
  const bytes = unityPayloadBytes(MAX_PAYLOAD)
  assert.equal(bytes.length, 18)
  assert.equal(bytes[0], 0x0f)
  assert.equal(BigInt('0x' + Buffer.from(bytes).toString('hex')), MAX_PAYLOAD)
})

test('kind-bound checksums prevent u1/e1 substitution', async () => {
  const unity = await decodeAddress(ZERO_U1)
  const efuse = await decodeAddress(ZERO_E1)
  assert.equal(unity.kind, 'unity')
  assert.equal(efuse.kind, 'efuse')
  await assert.rejects(
    () => decodeUnityAddress(ZERO_E1),
    (error: unknown) => error instanceof AddressFormatError && error.reason === 'WRONG_ADDRESS_KIND',
  )
  await assert.rejects(
    () => decodeEfuseAddress(ZERO_U1),
    (error: unknown) => error instanceof AddressFormatError && error.reason === 'WRONG_ADDRESS_KIND',
  )
})

test('malformed addresses are not confused with well-formed unissued addresses', async () => {
  await assert.rejects(
    () => decodeAddress('u1short'),
    (error: unknown) => error instanceof AddressFormatError && error.reason === 'INVALID_LENGTH',
  )
  await assert.rejects(
    () => decodeAddress('x1' + ZERO_U1.slice(2)),
    (error: unknown) => error instanceof AddressFormatError && error.reason === 'INVALID_PREFIX',
  )
  await assert.rejects(
    () => decodeAddress(ZERO_U1.slice(0, 10) + '!' + ZERO_U1.slice(11)),
    (error: unknown) => error instanceof AddressFormatError && error.reason === 'INVALID_ALPHABET',
  )
  await assert.rejects(
    () => decodeAddress(ZERO_U1.slice(0, -1) + 'b'),
    (error: unknown) => error instanceof AddressFormatError && error.reason === 'CHECKSUM_MISMATCH',
  )
  const unissued = await encodeUnityAddress(7n)
  const index = new SparseUnityIndex()
  assert.equal(await index.lookup(unissued), null)
})

test('independent Node SHA-256 cross-check agrees with the checksum domain', async () => {
  const bytes = unityPayloadBytes(SAMPLE_PAYLOAD)
  const digest = createHash('sha256')
    .update(Buffer.from('unity-id-v1', 'utf8'))
    .update(Buffer.from(bytes))
    .digest()
  const expected20 = BigInt('0x' + digest.subarray(0, 3).toString('hex')) >> 4n
  const encoded = await encodeUnityAddress(SAMPLE_PAYLOAD)
  const check = encoded.slice(-4)
  const alphabet = 'abcdefghijklmnopqrstuvwxyz234567'
  let parsed = 0n
  for (const char of check) parsed = (parsed << 5n) | BigInt(alphabet.indexOf(char))
  assert.equal(parsed, expected20)
})

test('shard routing is sparse and uses the first k payload bits', () => {
  assert.equal(shardId(0n, 16), 0n)
  assert.equal(shardId(MAX_PAYLOAD, 16), 65535n)
  assert.equal(shardId(MAX_PAYLOAD, PAYLOAD_BITS), MAX_PAYLOAD)
  assert.equal(shardId(SAMPLE_PAYLOAD, 4), SAMPLE_PAYLOAD >> 136n)
  assert.equal(shardId(SAMPLE_PAYLOAD, 32), SAMPLE_PAYLOAD >> 108n)
  assert.throws(() => shardId(0n, 0), /INVALID_SHARD_BITS/)
  assert.throws(() => shardId(0n, 141), /INVALID_SHARD_BITS/)
})

test('sparse index registers only receipt-verified u1 records and is idempotent', async () => {
  const index = new SparseUnityIndex(16)
  const address = await encodeUnityAddress(SAMPLE_PAYLOAD)
  const record = recordFor(SAMPLE_PAYLOAD)
  let verifierCalls = 0
  const verifier = async ({ unityId, issuanceReceipt }: { unityId: string; issuanceReceipt: string }) => {
    verifierCalls++
    return unityId === address && issuanceReceipt === record.issuanceReceipt
  }

  const first = await index.registerIssued(address, record, verifier)
  assert.equal(first.ok, true)
  if (!first.ok) return
  assert.equal(first.idempotent, false)
  assert.equal(index.size, 1)
  assert.equal(index.allocatedShardCount, 1)
  assert.deepEqual(await index.lookup(address), record)

  const second = await index.registerIssued(address, record, verifier)
  assert.equal(second.ok, true)
  if (!second.ok) return
  assert.equal(second.idempotent, true)
  assert.equal(index.size, 1)
  assert.equal(verifierCalls, 1)
})

test('sparse index refuses unverified receipts, e1 addresses, and extra profile fields', async () => {
  const index = new SparseUnityIndex()
  const address = await encodeUnityAddress(42n)
  const record = recordFor(42n)
  assert.deepEqual(
    await index.registerIssued(address, record, async () => false),
    { ok: false, reason: 'ISSUANCE_RECEIPT_UNVERIFIED' },
  )
  assert.deepEqual(
    await index.registerIssued(await deriveEfuseAddress(address), record, async () => true),
    { ok: false, reason: 'EFUSE_ADDRESS_NOT_INDEXED' },
  )
  assert.deepEqual(
    await index.registerIssued(address, { ...record, email: 'not-index-data' }, async () => true),
    { ok: false, reason: 'RECORD_INVALID' },
  )
  assert.deepEqual(
    await index.registerIssued(address, record, undefined as never),
    { ok: false, reason: 'RECEIPT_VERIFIER_REQUIRED' },
  )
  assert.equal(index.size, 0)
  assert.equal(index.allocatedShardCount, 0)
})

test('sparse index refuses a conflicting second record for the same payload', async () => {
  const index = new SparseUnityIndex()
  const address = await encodeUnityAddress(99n)
  const first = recordFor(99n)
  const second = { ...first, standing: 'dormant' as const }
  assert.equal((await index.registerIssued(address, first, async () => true)).ok, true)
  assert.deepEqual(
    await index.registerIssued(address, second, async () => true),
    { ok: false, reason: 'ADDRESS_ALREADY_REGISTERED' },
  )
  assert.equal(index.size, 1)
})

test('concurrent registration of the same issued ID is serialized and counted once', async () => {
  const index = new SparseUnityIndex()
  const address = await encodeUnityAddress(12345n)
  const record = recordFor(12345n)
  let verifierCalls = 0
  const verifier = async () => {
    verifierCalls++
    await new Promise((resolve) => setTimeout(resolve, 5))
    return true
  }
  const [a, b] = await Promise.all([
    index.registerIssued(address, record, verifier),
    index.registerIssued(address, record, verifier),
  ])
  assert.equal(a.ok, true)
  assert.equal(b.ok, true)
  assert.equal([a, b].filter((result) => result.ok && !result.idempotent).length, 1)
  assert.equal([a, b].filter((result) => result.ok && result.idempotent).length, 1)
  assert.equal(index.size, 1)
  assert.equal(verifierCalls, 1)
})
