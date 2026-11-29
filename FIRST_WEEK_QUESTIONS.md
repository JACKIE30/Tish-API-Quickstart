# First-Week Developer Questions & Documentation Updates

Five questions partner engineers consistently raise during their first week integrating the TISH Partner API, the support answer to give, and the concrete documentation change each question should trigger.

---

## 1. "Does `PATH` in the signature include `?user_id=usr_42`, or just `/v1/balance`?"

**Answer: **
Include the full path **and** raw query string exactly as transmitted on the wire—`/v1/balance?user_id=usr_42`—without the protocol or host (`https://api.tish.example`). Signing the query string ensures an intermediary cannot swap `user_id` in transit without invalidating `X-Signature`. If a query value is URL-encoded on the wire (for example, `user_id=usr%2042`), sign the exact encoded string you send.

**Doc change: **
Add a **Canonical Signing Examples** table under **Authentication & Request Signing** showing side-by-side `METHOD`, `PATH`, `TIMESTAMP`, and `BODY` values for both `POST /v1/grants` and `GET /v1/balance?user_id=usr_42`, plus a one-line callout stating that URL-encoded query parameters must be signed exactly as sent.

---

## 2. "My JSON payload has the exact right fields—why am I still getting `401 bad_signature`?"

**Answer: **
HMAC-SHA256 verifies the exact raw UTF-8 bytes sent in the HTTP body, not the parsed JSON structure. The most common cause is **double serialization**: signing `JSON.stringify(payload)` in one place, then passing the JavaScript object `payload` to an HTTP client (like Axios or Got) that serializes it again with different spacing, key order, or Unicode escaping. Serialize your object to a string **once**, sign that string, and pass that exact string as the request body.

**Doc change: **
Add a **Serialize Once, Sign, Send** subsection under **Troubleshooting Errors (`401 bad_signature`)** with a short Wrong-vs.-Right code snippet comparing `axios.post(url, payload)` (re-serializes) against passing a pre-serialized `rawBody` string to `fetch` or `axios`.

---

## 3. "When retrying a timed-out `POST /v1/grants`, should I reuse `X-Timestamp` and `X-Signature` along with `Idempotency-Key`?"

**Answer: **
No. Reuse only `Idempotency-Key` and the exact raw request body. Generate a **fresh** `X-Timestamp` and recompute `X-Signature` on every retry attempt. If your retry queue holds a failed request for more than 300 seconds and reuses the original signed headers, the server will reject it with `401 stale_timestamp`.

**Doc change: **
Add a **Retry Matrix** table to the idempotency and troubleshooting sections explicitly splitting headers into two groups:
* **Keep identical across retries:** `Idempotency-Key`, raw `BODY` bytes, `METHOD`, `PATH`.
* **Regenerate on every attempt:** `X-Timestamp`, `X-Signature`.

---

## 4. "How long is an `Idempotency-Key` stored, can two partners collide, and what happens if the first attempt returned a `4xx` or `5xx`?"

**Answer: **
* **Scoping:** Keys are scoped to your `X-Key-Id`, so two partners using `order-123` will never collide.
* **Retention:** Completed keys are stored for **24 hours**; after expiry, the same key is treated as a new request.
* **Failed attempts:** Only requests that pass authentication and reach the grant handler are recorded. Requests rejected with `401` (bad signature or stale timestamp) or transient `5xx` errors are not locked to the key, so you can safely retry them with the same `Idempotency-Key`.

**Doc change: **
Add an **Idempotency Lifecycle** subsection under **Authentication & Request Signing** documenting key scope (`X-Key-Id`), retention TTL (24 hours), maximum key length (e.g., 255 characters), recommended key formats (`grant_<internal_id>` or UUIDv4), and which HTTP status codes are cached vs. retryable.

---

## 5. "How do we rotate our Partner Secret in production without causing `401 bad_signature` errors during deployment?"

**Answer: **
Use dual-key overlap so both keys remain valid during rollout:
1. Create a **second** key pair in the Partner Portal (`Settings - API Keys`) while keeping the current key active.
2. Deploy the new `X-Key-Id` and Partner Secret to your production services.
3. Confirm in the Partner Portal logs that 100% of live traffic is arriving under the new `X-Key-Id`.
4. Revoke the old key pair.

**Doc change: **
Add a **Zero-Downtime Key Rotation** section directly after **1. Get an API Key** detailing the four-step dual-key rotation workflow and noting that multiple active `X-Key-Id` pairs are supported per partner account.
