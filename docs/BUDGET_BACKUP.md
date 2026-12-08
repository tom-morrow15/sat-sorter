# Budget backup

Personal budgets are saved as kind `30078` events. The JSON is NIP-44 encrypted to the account's own pubkey before it is signed. The same ciphertext is what every relay receives, including a private relay and `ws://127.0.0.1`.

The queue on the phone stores each month with the same device-key encryption as the budget in local storage (`enc:v1:`). It refuses to write a record that is not sealed. Jobs remember a hash and a status, not the budget text.

## Opaque addresses

Relays store whatever is in the `d` tag. A readable value such as `sat-sorter/budget-data/2026-12` tells every relay operator that the account uses Sat Sorter and which months exist.

Each published `d` tag is HMAC-SHA256 of a logical name under the account's NIP-44 conversation key with itself. That key is `HKDF-Extract(ECDH(secret, own pubkey), "nip44-v2")` from NIP-44. It depends on the secret key, so someone who only knows the pubkey cannot compute a month address or tell the months apart. The logical name is `sat-sorter/budget-data` for the manifest and `sat-sorter/budget-data/YYYY-MM` for a month. It is not written on the event.

How a device gets that key:

- **Secret-key login.** The conversation key is computed on the device. Nothing is asked of a signer and the secret is not sent anywhere.
- **NIP-07, Amber (NIP-55), and NIP-46.** `nip44.encrypt` is not deterministic, and those signers do not return the conversation key unless they implement optional `nip44.getConversationKey`. When they do, the app uses it, which matches a secret-key login of the same key. Otherwise the app reads one kind `30078` event, or creates it once: a single NIP-44 encrypt of the 32-byte key to the account itself. That event's `d` tag is `sha256(pubkey || "|sat-sorter-tag-key-v1")`, so another device with the same signer can find it and decrypt it. The key is then stored with the device encryption, and later saves do not call the signer again.

That one wrap address is the exception. Anyone who reads this document can test whether an account has published it. It does not list months or amounts. Month and manifest addresses are still HMACs under the secret key.

Events published for a month or the manifest carry only the opaque `d` tag. There is no `alt` tag and no `client` tag.

A relay can still see the pubkey, kind `30078`, the opaque `d` value, `created_at`, and the ciphertext. A NIP-09 deletion of an older event (kind `5`) names that event's id and kind `30078` only.

Partner sync is separate. Those events are still addressed with the readable `sat-sorter/budget-data/...` tag on the shared budget key, so the other person's existing app can find them.

## Older versions of the app

This version still reads the old readable `d` tags. When it finds one, it republishes that month under the opaque address and, once that publish is confirmed, sends a kind `5` deletion for the old event id. The deletion does not include the old `d` tag.

An older Sat Sorter only queries the readable tags. Until the deletion lands, it still finds those older copies. It does not see or overwrite the opaque events, because it does not know those addresses. After the old events are deleted, an older version restores nothing. A save from that older version writes readable tags again; the next launch of this version picks those up, moves them, and deletes them again.
