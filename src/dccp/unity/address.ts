/**
 * UniFi³ / Unity ID native address codec and sparse-index prototype.
 *
 * Implements the Oct-4 u1/e1 address format. It does NOT issue identities,
 * prove personhood, authenticate a participant, authorize an action, or call
 * Trinity. SparseUnityIndex.registerIssued accepts only an already-issued
 * address and requires an external issuance-receipt verifier.
 *
 * The index is in-memory prototype code, not a production store. It allocates
 * shards only when a verified record is registered; it never enumerates or
 * preallocates the 2^140 address space.
 */

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567'
const ALPHABET_INDEX = new Map([...ALPHABET].map((char, index) => [char, index]))

export const UNITY_PREFIX = 'u1' as const
export const EFUSE_PREFIX = 'e1' as const
export const PAYLOAD_BITS = 140
export const PAYLOAD_CHARS = 28
export const CHECKSUM_BITS = 20
export const CHECKSUM_CHARS = 4
export const ADDRESS_LENGTH = 34
export const DEFAULT_SHARD_BITS = 16

const MAX_PAYLOAD = (1n << 140n) - 1n
const UNITY_DOMAIN = 'unity-id-v1'
const EFUSE_ADDRESS_DOMAIN = 'efuse-addr-v1'
const EFUSE_DERIVE_DOMAIN = 'efuse-derive-v1'
const CORE_CAUSE_DOMAIN = 'core-cause-v1'

export type AddressKind = 'unity' | 'efuse'

export type DecodedAddress = Readonly<{
  kind: AddressKind
  payload: bigint
  payloadBytes: Uint8Array
}>

export class AddressFormatError extends Error {
  readonly reason: string

  constructor(reason: string) {
    super(reason)
    this.name = 'AddressFormatError'
    this.reason = reason
  }
}

function requirePayload(payload: bigint): void {
  if (typeof payload !== 'bigint' || payload < 0n || payload > MAX_PAYLOAD) {
    throw new RangeError('PAYLOAD_OUT_OF_RANGE')
  }
}

function encodeBase32(value: bigint, chars: number): string {
  if (value < 0n || value >= (1n << BigInt(chars * 5))) {
    throw new RangeError('BASE32_VALUE_OUT_OF_RANGE')
  }
  const output = new Array<string>(chars)
  let rest = value
  for (let i = chars - 1; i >= 0; i--) {
    output[i] = ALPHABET[Number(rest & 31n)] as string
    rest >>= 5n
  }
  return output.join('')
}

function decodeBase32(text: string): bigint {
  let value = 0n
  for (const char of text) {
    const digit = ALPHABET_INDEX.get(char)
    if (digit === undefined) throw new AddressFormatError('INVALID_ALPHABET')
    value = (value << 5n) | BigInt(digit)
  }
  return value
}

/** The 140-bit payload as 18 big-endian bytes, with the top four bits zero. */
export function unityPayloadBytes(payload: bigint): Uint8Array {
  requirePayload(payload)
  const bytes = new Uint8Array(18)
  let rest = payload
  for (let i = bytes.length - 1; i >= 0; i--) {
    bytes[i] = Number(rest & 255n)
    rest >>= 8n
  }
  return bytes
}

function concatBytes(left: Uint8Array, right: Uint8Array): Uint8Array {
  const out = new Uint8Array(left.length + right.length)
  out.set(left, 0)
  out.set(right, left.length)
  return out
}

async function sha256(bytes: Uint8Array): Promise<Uint8Array> {
  if (!globalThis.crypto?.subtle) throw new Error('WEBCRYPTO_UNAVAILABLE')
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes)
  return new Uint8Array(digest)
}

function first140Bits(bytes: Uint8Array): bigint {
  if (bytes.length < 18) throw new RangeError('HASH_TOO_SHORT')
  let value = 0n
  for (let i = 0; i < 18; i++) value = (value << 8n) | BigInt(bytes[i] as number)
  return value >> 4n
}

async function checksum(domain: string, payload: bigint): Promise<string> {
  const tag = new TextEncoder().encode(domain)
  const digest = await sha256(concatBytes(tag, unityPayloadBytes(payload)))
  const first20 =
    (BigInt(digest[0] as number) << 12n) |
    (BigInt(digest[1] as number) << 4n) |
    (BigInt(digest[2] as number) >> 4n)
  return encodeBase32(first20, CHECKSUM_CHARS)
}

async function encodeAddress(
  prefix: typeof UNITY_PREFIX | typeof EFUSE_PREFIX,
  domain: string,
  payload: bigint,
): Promise<string> {
  requirePayload(payload)
  const body = encodeBase32(payload, PAYLOAD_CHARS)
  const check = await checksum(domain, payload)
  return prefix + body + check
}

/** Formats a u1 payload; it does not issue an identity. */
export function encodeUnityAddress(payload: bigint): Promise<string> {
  return encodeAddress(UNITY_PREFIX, UNITY_DOMAIN, payload)
}

function encodeEfuseAddress(payload: bigint): Promise<string> {
  return encodeAddress(EFUSE_PREFIX, EFUSE_ADDRESS_DOMAIN, payload)
}

/** A valid address may still be unissued. */
export async function decodeAddress(address: string): Promise<DecodedAddress> {
  if (typeof address !== 'string' || address.length !== ADDRESS_LENGTH) {
    throw new AddressFormatError('INVALID_LENGTH')
  }
  const prefix = address.slice(0, 2)
  let kind: AddressKind
  if (prefix === UNITY_PREFIX) kind = 'unity'
  else if (prefix === EFUSE_PREFIX) kind = 'efuse'
  else throw new AddressFormatError('INVALID_PREFIX')

  const body = address.slice(2, 2 + PAYLOAD_CHARS)
  const suppliedChecksum = address.slice(2 + PAYLOAD_CHARS)
  const payload = decodeBase32(body)
  const expectedChecksum = await checksum(
    kind === 'unity' ? UNITY_DOMAIN : EFUSE_ADDRESS_DOMAIN,
    payload,
  )
  decodeBase32(suppliedChecksum)
  if (suppliedChecksum !== expectedChecksum) {
    throw new AddressFormatError('CHECKSUM_MISMATCH')
  }
  return { kind, payload, payloadBytes: unityPayloadBytes(payload) }
}

export async function decodeUnityAddress(address: string): Promise<DecodedAddress> {
  const decoded = await decodeAddress(address)
  if (decoded.kind !== 'unity') throw new AddressFormatError('WRONG_ADDRESS_KIND')
  return decoded
}

export async function decodeEfuseAddress(address: string): Promise<DecodedAddress> {
  const decoded = await decodeAddress(address)
  if (decoded.kind !== 'efuse') throw new AddressFormatError('WRONG_ADDRESS_KIND')
  return decoded
}

/** e1 is derived from u1; the derived address is never stored in the index. */
export async function deriveEfuseAddress(unityId: string): Promise<string> {
  const decoded = await decodeUnityAddress(unityId)
  const digest = await sha256(
    concatBytes(new TextEncoder().encode(EFUSE_DERIVE_DOMAIN), decoded.payloadBytes),
  )
  return encodeEfuseAddress(first140Bits(digest))
}

/** Deterministic eFuse address for the core-cause root. */
export async function coreCauseAddress(): Promise<string> {
  const digest = await sha256(new TextEncoder().encode(CORE_CAUSE_DOMAIN))
  return encodeEfuseAddress(first140Bits(digest))
}

/** Route a payload to a sparse shard. No shard is allocated by this function. */
export function shardId(payload: bigint, shardBits = DEFAULT_SHARD_BITS): bigint {
  requirePayload(payload)
  if (!Number.isInteger(shardBits) || shardBits < 1 || shardBits > PAYLOAD_BITS) {
    throw new RangeError('INVALID_SHARD_BITS')
  }
  return payload >> BigInt(PAYLOAD_BITS - shardBits)
}

export type UnityRecordKind = 'flesh' | 'code'
export type UnityStanding = 'bound' | 'unbound' | 'dormant'

/** Public index record: no name, email, biometric, or personal-profile fields. */
export type UnityAddressRecord = Readonly<{
  payload: bigint
  kind: UnityRecordKind
  standing: UnityStanding
  issuanceReceipt: string
  encompassed: number
  issuedAt: number // logical ticks, not wall-clock time
}>

export type IssuanceReceiptVerifier = (input: Readonly<{
  unityId: string
  issuanceReceipt: string
  record: UnityAddressRecord
}>) => boolean | Promise<boolean>

export type RegisterIssuedResult =
  | { ok: true; idempotent: boolean; shard: bigint; record: UnityAddressRecord }
  | { ok: false; reason: string }

const RECORD_KEYS = [
  'encompassed',
  'issuedAt',
  'issuanceReceipt',
  'kind',
  'payload',
  'standing',
] as const

function validateRecord(value: unknown, expectedPayload: bigint): UnityAddressRecord | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const row = value as Record<string, unknown>
  const keys = Object.keys(row).sort()
  const expectedKeys = [...RECORD_KEYS].sort()
  if (keys.length !== expectedKeys.length || keys.some((key, index) => key !== expectedKeys[index])) {
    return null
  }
  if (row.payload !== expectedPayload) return null
  if (row.kind !== 'flesh' && row.kind !== 'code') return null
  if (row.standing !== 'bound' && row.standing !== 'unbound' && row.standing !== 'dormant') {
    return null
  }
  if (typeof row.issuanceReceipt !== 'string' || !/^[0-9a-f]{64}$/.test(row.issuanceReceipt)) {
    return null
  }
  if (!Number.isSafeInteger(row.encompassed) || (row.encompassed as number) < 0) return null
  if (!Number.isSafeInteger(row.issuedAt) || (row.issuedAt as number) < 0) return null
  return Object.freeze({
    payload: expectedPayload,
    kind: row.kind,
    standing: row.standing,
    issuanceReceipt: row.issuanceReceipt,
    encompassed: row.encompassed as number,
    issuedAt: row.issuedAt as number,
  })
}

function sameRecord(a: UnityAddressRecord, b: UnityAddressRecord): boolean {
  return a.payload === b.payload &&
    a.kind === b.kind &&
    a.standing === b.standing &&
    a.issuanceReceipt === b.issuanceReceipt &&
    a.encompassed === b.encompassed &&
    a.issuedAt === b.issuedAt
}

/**
 * In-memory sparse index prototype. It registers only addresses that already
 * have a receipt accepted by the caller-supplied verifier. There is no issue,
 * mint, delete, enumeration, or authorization method here.
 */
export class SparseUnityIndex {
  readonly shardBits: number
  private readonly shards = new Map<bigint, Map<bigint, UnityAddressRecord>>()
  private readonly locks = new Map<bigint, Promise<void>>()
  private count = 0

  constructor(shardBits = DEFAULT_SHARD_BITS) {
    if (!Number.isInteger(shardBits) || shardBits < 1 || shardBits > PAYLOAD_BITS) {
      throw new RangeError('INVALID_SHARD_BITS')
    }
    this.shardBits = shardBits
  }

  get size(): number {
    return this.count
  }

  get allocatedShardCount(): number {
    return this.shards.size
  }

  async registerIssued(
    unityId: string,
    value: unknown,
    verifyReceipt: IssuanceReceiptVerifier,
  ): Promise<RegisterIssuedResult> {
    let decoded: DecodedAddress
    try {
      decoded = await decodeAddress(unityId)
    } catch (error) {
      return {
        ok: false,
        reason: error instanceof AddressFormatError ? error.reason : 'ADDRESS_INVALID',
      }
    }
    if (decoded.kind !== 'unity') return { ok: false, reason: 'EFUSE_ADDRESS_NOT_INDEXED' }
    const record = validateRecord(value, decoded.payload)
    if (!record) return { ok: false, reason: 'RECORD_INVALID' }
    if (typeof verifyReceipt !== 'function') return { ok: false, reason: 'RECEIPT_VERIFIER_REQUIRED' }

    return this.withPayloadLock(decoded.payload, async () => {
      const shard = shardId(decoded.payload, this.shardBits)
      const bucket = this.shards.get(shard)
      const existing = bucket?.get(decoded.payload)
      if (existing) {
        return sameRecord(existing, record)
          ? { ok: true, idempotent: true, shard, record: existing }
          : { ok: false, reason: 'ADDRESS_ALREADY_REGISTERED' }
      }

      let verified = false
      try {
        verified = await verifyReceipt({
          unityId,
          issuanceReceipt: record.issuanceReceipt,
          record,
        })
      } catch {
        verified = false
      }
      if (verified !== true) return { ok: false, reason: 'ISSUANCE_RECEIPT_UNVERIFIED' }

      const target = bucket ?? new Map<bigint, UnityAddressRecord>()
      target.set(decoded.payload, record)
      if (!bucket) this.shards.set(shard, target)
      this.count++
      return { ok: true, idempotent: false, shard, record }
    })
  }

  private async withPayloadLock<T>(payload: bigint, work: () => Promise<T>): Promise<T> {
    const previous = this.locks.get(payload) ?? Promise.resolve()
    let release!: () => void
    const current = new Promise<void>((resolve) => { release = resolve })
    const tail = previous.then(() => current)
    this.locks.set(payload, tail)
    await previous
    try {
      return await work()
    } finally {
      release()
      if (this.locks.get(payload) === tail) this.locks.delete(payload)
    }
  }

  /** Malformed input throws; a well-formed but unissued u1 address returns null. */
  async lookup(unityId: string): Promise<UnityAddressRecord | null> {
    const decoded = await decodeAddress(unityId)
    if (decoded.kind !== 'unity') throw new AddressFormatError('EFUSE_ADDRESS_NOT_INDEXED')
    const bucket = this.shards.get(shardId(decoded.payload, this.shardBits))
    return bucket?.get(decoded.payload) ?? null
  }
}
