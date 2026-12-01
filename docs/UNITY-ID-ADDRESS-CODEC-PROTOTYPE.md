# Unity ID address codec — implementation tranche

**Status:** CODE / PROTOTYPE. Not an issuer, not a production identity service, and not an adopted authorization policy.

## What this tranche implements

- u1 Unity ID address encoding and validation.
- e1 eFuse address validation and deterministic derivation from a valid u1 payload.
- Kind-bound 20-bit transcription checksums using the specified SHA-256 domain tags.
- The deterministic core-cause e1 address.
- A sparse, in-memory index prototype using the first k payload bits for routing (default k = 16).
- Registration of an already-issued u1 record only when a caller-supplied issuance-receipt verifier returns true.

## What it deliberately does not do

- It does not mint or issue Unity IDs.
- It does not authenticate a human, AI, bot, node, or service.
- It does not establish biological or legal personhood.
- It does not bind a wallet or prove key custody.
- It does not authorize an operation or implement a Trinity policy.
- It does not persist the index, create a production trie, or enumerate/preallocate the address space.
- It does not implement child-handle-to-bridgehead registration; the existing child-seat model and the address-space rule that children have no Unity IDs still need reconciliation.

SparseUnityIndex.registerIssued is intentionally a registration seam, not an issuer. The external verifier must be the eventual Trinity issuance-receipt verifier. With no verifier, failed verification, or verifier error, no record is added.

## Address format

- u1 = Unity ID; e1 = eFuse address.
- Payload: 28 lowercase base32 characters = 140 bits.
- Full address: 34 characters (prefix + payload + 4-character checksum).
- Alphabet: lowercase RFC 4648 base32 (a-z, 2-7).
- Checksum: first 20 bits of SHA-256(domain_tag || payload_bytes).
- Payload bytes: 18-byte big-endian integer, with the top four bits zero.
- Domain tags: unity-id-v1, efuse-addr-v1, efuse-derive-v1, core-cause-v1.
- e1 payload is derived from the first 140 bits of SHA-256("efuse-derive-v1" || u1_payload_bytes); it is not separately indexed.

The format is an address space, not a preallocated table. A syntactically valid address may be unissued. Malformed input raises a format error; a well-formed but unissued u1 lookup returns null.

## Identity boundary

The public index record contains only: payload, kind (flesh or code), standing (bound, unbound, or dormant), issuance-receipt hash, encompassed-child count, and logical issuance ticks. It has no name, email, biometric, or personal-profile field.

kind is a coarse organism/entity classification, not a personhood score. A Unity ID identifies; it does not grant authority. Character, organism taxonomy, legal status, wallet control, and Trinity authorization remain separate questions. If a future product needs organism taxonomy or personal details, those belong in a separately governed, sealed profile—not in this public address index.

## Existing pilot remains separate

src/dccp/unity/unityid.ts remains the local unity:pilot.* WebAuthn handle. Its own source comment says it is not an issuance by the Unity Network. This tranche does not silently relabel or migrate those local handles into u1 IDs.

## Verification performed for this tranche

- 11 focused Node tests pass, including the three published address vectors, the core-cause address, an independent Node SHA-256 checksum cross-check, malformed-input rejection, e1/u1 separation, sparse routing, receipt-gated registration, idempotency, and concurrent duplicate registration.
- address.ts passes a strict standalone TypeScript check with ES2022 and DOM libraries.
- Full repository typecheck/build and end-to-end Trinity integration have not been run by this tranche.
