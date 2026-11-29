# TISH Partner API

The TISH Partner API lets partners grant **TISH** to users and query balances over HTTP. Every request is authenticated with an HMAC-SHA256 signature, and all write endpoints require an `Idempotency-Key` to prevent duplicate grants on retries.

This repository includes a self-contained local mock server and a signed JavaScript client so you can test the full integration locally without an external account.

## Repository Contents

* [`mock_server.js`](./mock_server.js) — Zero-dependency local HTTP server implementing signature verification, timestamp validation, and idempotency.
* [`client_demo.js`](./client_demo.js) — Signed Node.js client demonstrating accepted requests, body tampering rejection, idempotent replays, conflicts, and stale timestamps.
* [`run_demo.js`](./run_demo.js) — Runs the mock server and demo client together in a single command (`npm run demo`).
* [`FIRST_WEEK_QUESTIONS.md`](./FIRST_WEEK_QUESTIONS.md) — Five common first-week developer questions, answers, and corresponding documentation updates.

---

## Prerequisites

* **Node.js 18+** (Node.js 22 LTS or newer recommended). Uses built-in `node:http`, `node:crypto`, and `fetch`—no `npm install` needed.
* **`curl` and `openssl`** (optional, for running the shell examples).

```bash
node -v
```

---

## 1. Get an API Key

### Production
1. Sign in to the **TISH Partner Portal** and open **Settings - API Keys**.
2. Click **Create Key Pair** to generate your public **`X-Key-Id`** and private **Partner Secret**.
3. Copy the Partner Secret immediately (it is shown only once) and store it in your secrets manager or environment variables. Never commit secrets to source control.

### Local Development
This repository ships with pre-configured test credentials accepted by `mock_server.js`. Export them in your shell:

```bash
export TISH_BASE_URL="[http://127.0.0.1:8080](http://127.0.0.1:8080)"
export TISH_KEY_ID="key_test_partner_01"
export TISH_SECRET="sec_test_9f8a7b6c5d4e3f2a"
```

Start the local mock server in a dedicated terminal:

```bash
npm run server
```

```text
TISH mock server listening on [http://127.0.0.1:8080](http://127.0.0.1:8080)
```

---

## 2. Authentication & Request Signing

Every request (`GET` and `POST`) must carry three authentication headers. Every write (`POST`) must also carry an `Idempotency-Key`.

| Header | Required On | Format | Description |
| :--- | :--- | :--- | :--- |
| `X-Key-Id` | All requests | String | Your partner key identifier (e.g., `key_test_partner_01`) |
| `X-Timestamp` | All requests | Unix seconds (10-digit integer) | Current UTC time in whole seconds. Requests more than 300 seconds old are rejected |
| `X-Signature` | All requests | 64-char lowercase hex | HMAC-SHA256 of the canonical signing string, keyed with your Partner Secret |
| `Idempotency-Key` | Writes (`POST`) | Unique string | Caller-generated key (e.g., UUIDv4 or internal order ID) to make retries safe |

### Canonical Signing String

Join four fields with a literal newline (`\n`) and **no trailing newline**:

```text
METHOD + "\n" + PATH + "\n" + TIMESTAMP + "\n" + BODY
```

| Field | Rule | `POST` Example | `GET` Example |
| :--- | :--- | :--- | :--- |
| `METHOD` | Uppercase HTTP verb | `POST` | `GET` |
| `PATH` | Path **including query string** (no scheme or host) | `/v1/grants` | `/v1/balance?user_id=usr_42` |
| `TIMESTAMP` | Exact string sent in `X-Timestamp` | `1764430200` | `1764430205` |
| `BODY` | Exact raw UTF-8 body sent on the wire (`""` for `GET`) | `{"user_id":"usr_42","amount":10,"reason":"signup_bonus"}` | `""` |

### Signing Helper (JavaScript)

```javascript
import crypto from "node:crypto";

export function signRequest(secret, method, path, timestamp, rawBody = "") {
  const canonical = `${method.toUpperCase()}\n${path}\n${timestamp}\n${rawBody}`;
  return crypto
    .createHmac("sha256", secret)
    .update(canonical, "utf8")
    .digest("hex");
}
```

### Verify Your Signing Output

You can check your signing implementation against these fixed values:

* **Secret:** `sec_test_9f8a7b6c5d4e3f2a`
* **Method:** `POST`
* **Path:** `/v1/grants`
* **Timestamp:** `1764430200`
* **Raw Body:** `{"user_id":"usr_42","amount":10,"reason":"signup_bonus"}`

```bash
node -e '
  const crypto = require("node:crypto");
  const canonical = "POST\n/v1/grants\n1764430200\n{\"user_id\":\"usr_42\",\"amount\":10,\"reason\":\"signup_bonus\"}";
  console.log(crypto.createHmac("sha256", "sec_test_9f8a7b6c5d4e3f2a").update(canonical, "utf8").digest("hex"));
'
```

Your helper should return the exact same 64-character lowercase hex digest.

---

## 3. Making Your First Requests

### Grant TISH (`POST /v1/grants`)

#### Using `curl`

```bash
METHOD="POST"
PATH_STR="/v1/grants"
TIMESTAMP=$(date +%s)
BODY='{"user_id":"usr_42","amount":10,"reason":"signup_bonus"}'
IDEM_KEY="grant-usr42-001"

SIG=$(printf '%s\n%s\n%s\n%s' "$METHOD" "$PATH_STR" "$TIMESTAMP" "$BODY" \
  | openssl dgst -sha256 -hmac "$TISH_SECRET" | awk '{print $NF}')

curl -i -X POST "${TISH_BASE_URL}${PATH_STR}" \
  -H "Content-Type: application/json" \
  -H "X-Key-Id: ${TISH_KEY_ID}" \
  -H "X-Timestamp: ${TIMESTAMP}" \
  -H "X-Signature: ${SIG}" \
  -H "Idempotency-Key: ${IDEM_KEY}" \
  --data-raw "${BODY}"
```

#### Using Node.js (`fetch`)

```javascript
import crypto from "node:crypto";

const BASE_URL = process.env.TISH_BASE_URL ?? "[http://127.0.0.1:8080](http://127.0.0.1:8080)";
const KEY_ID = process.env.TISH_KEY_ID ?? "key_test_partner_01";
const SECRET = process.env.TISH_SECRET ?? "sec_test_9f8a7b6c5d4e3f2a";

const method = "POST";
const path = "/v1/grants";
const timestamp = String(Math.floor(Date.now() / 1000));

// Serialize once — sign and transmit this exact string
const rawBody = JSON.stringify({
  user_id: "usr_42",
  amount: 10,
  reason: "signup_bonus",
});

const signature = crypto
  .createHmac("sha256", SECRET)
  .update(`${method}\n${path}\n${timestamp}\n${rawBody}`, "utf8")
  .digest("hex");

const res = await fetch(`${BASE_URL}${path}`, {
  method,
  headers: {
    "Content-Type": "application/json",
    "X-Key-Id": KEY_ID,
    "X-Timestamp": timestamp,
    "X-Signature": signature,
    "Idempotency-Key": "grant-usr42-001",
  },
  body: rawBody,
});

console.log(res.status, await res.json());
```

#### Response (`201 Created`)

```json
{
  "grant_id": "gr_ad20ae9ac6d6",
  "user_id": "usr_42",
  "amount": 10,
  "reason": "signup_bonus",
  "new_balance": 10
}
```

| Field | Type | Description |
| :--- | :--- | :--- |
| `grant_id` | String | Unique server-generated ID for this grant |
| `user_id` | String | User account that received the grant |
| `amount` | Integer | TISH amount credited |
| `reason` | String | Audit reason echoed from the request |
| `new_balance` | Integer | User's total TISH balance after applying the grant |

> **Idempotent replays:** Sending the same `Idempotency-Key` again with the exact same raw body returns the original `201 Created` response (with the same `grant_id` and `new_balance`) without crediting the user twice.

---

### Read a Balance (`GET /v1/balance?user_id=...`)

For `GET` requests, include the query string in `PATH`, use an empty string (`""`) for `BODY`, and omit `Idempotency-Key`.

```bash
METHOD="GET"
PATH_STR="/v1/balance?user_id=usr_42"
TIMESTAMP=$(date +%s)
BODY=""

SIG=$(printf '%s\n%s\n%s\n%s' "$METHOD" "$PATH_STR" "$TIMESTAMP" "$BODY" \
  | openssl dgst -sha256 -hmac "$TISH_SECRET" | awk '{print $NF}')

curl -i -X GET "${TISH_BASE_URL}${PATH_STR}" \
  -H "X-Key-Id: ${TISH_KEY_ID}" \
  -H "X-Timestamp: ${TIMESTAMP}" \
  -H "X-Signature: ${SIG}"
```

#### Response (`200 OK`)

```json
{
  "user_id": "usr_42",
  "balance": 10,
  "currency": "TISH"
}
```

| Field | Type | Description |
| :--- | :--- | :--- |
| `user_id` | String | Queried user identifier |
| `balance` | Integer | Current balance (`0` if no grants have been issued) |
| `currency` | String | Always `"TISH"` |

---

## 4. Running the End-to-End Demo

Run the mock server and signed client together with one command:

```bash
npm run demo
```

*(Or run them separately: `npm run server` in Terminal 1 and `npm run client` in Terminal 2.)*

### Expected Output

```text
1) Valid signed POST /v1/grants (ACCEPTED)
   HTTP 201 -> {"grant_id":"gr_ad20ae9ac6d6","user_id":"usr_42","amount":10,"reason":"signup_bonus","new_balance":10}

2) Body modified AFTER signing (REFUSED: bad_signature)
   HTTP 401 -> {"error":"bad_signature","message":"HMAC-SHA256 signature mismatch."}

3) Same Idempotency-Key replayed with SAME body (REPLAYS FIRST ANSWER)
   HTTP 201 -> {"grant_id":"gr_ad20ae9ac6d6","user_id":"usr_42","amount":10,"reason":"signup_bonus","new_balance":10}

4) Same Idempotency-Key replayed with DIFFERENT body (REFUSED: idempotency_conflict)
   HTTP 409 -> {"error":"idempotency_conflict","message":"Idempotency-Key was already used with a different body."}

5) Request with timestamp 400s in the past (REFUSED: stale_timestamp)
   HTTP 401 -> {"error":"stale_timestamp","message":"Request timestamp is outside the 300s window."}

6) Verify final balance via GET /v1/balance?user_id=usr_42 (still 10, no double grant)
   HTTP 200 -> {"user_id":"usr_42","balance":10,"currency":"TISH"}
```

---

## 5. Troubleshooting Errors

Failed requests return a JSON error object:

```json
{
  "error": "<error_code>",
  "message": "<human-readable explanation>"
}
```

### `401 stale_timestamp`

```json
{"error": "stale_timestamp", "message": "Request timestamp is outside the 300s window."}
```

* **Causes:**
  * Sending milliseconds (`Date.now()`, 13 digits) instead of Unix seconds (10 digits).
  * Host clock drift exceeding 300 seconds from UTC.
  * Reusing cached `X-Timestamp` and `X-Signature` headers across retries.
* **Fix:**
  ```javascript
  // Wrong — milliseconds (13 digits)
  const timestamp = String(Date.now());

  // Right — whole Unix seconds (10 digits)
  const timestamp = String(Math.floor(Date.now() / 1000));
  ```
  Sync your server clock with NTP and generate a fresh `X-Timestamp` and `X-Signature` before every request attempt.

---

### `401 bad_signature`

```json
{"error": "bad_signature", "message": "HMAC-SHA256 signature mismatch."}
```

* **Causes:**
  * **Double serialization:** Signing `JSON.stringify(payload)` in one place, then passing the object `payload` to an HTTP client (such as Axios) that re-serializes it with different whitespace or key order.
  * **Missing query string in `PATH`:** Signing `/v1/balance` instead of `/v1/balance?user_id=usr_42`.
  * **Formatting mismatch:** Trailing `\n` after `BODY`, uppercase hex, Base64 output, or mismatched `X-Key-Id` / secret.
* **Fix:**
  ```javascript
  // Wrong — object is serialized twice; wire bytes may not match signed bytes
  const sig = signRequest(SECRET, "POST", "/v1/grants", ts, JSON.stringify(payload));
  await axios.post(url, payload, { headers: { "X-Signature": sig } });

  // Right — serialize once, sign that string, and send those exact bytes
  const rawBody = JSON.stringify(payload);
  const sig = signRequest(SECRET, "POST", "/v1/grants", ts, rawBody);
  await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Signature": sig },
    body: rawBody,
  });
  ```
  Verify that `METHOD` is uppercase, `PATH` includes any query string, `BODY` is `""` for `GET` requests, and `.digest("hex")` outputs 64 lowercase hex characters.

---

### `409 idempotency_conflict`

```json
{"error": "idempotency_conflict", "message": "Idempotency-Key was already used with a different body."}
```

* **Cause:** Reusing an existing `Idempotency-Key` with a different request payload (for example, changing `amount` from `10` to `25` while keeping the same key).
* **Fix:** Generate a new `Idempotency-Key` (e.g., `crypto.randomUUID()` or `grant_<order_id>`) for every distinct grant. Reuse a key only when retrying the exact same payload after a timeout or `5xx` error:

| Value on Retry | Keep Identical | Regenerate Every Attempt |
| :--- | :---: | :---: |
| `Idempotency-Key` | Yes | — |
| Raw `BODY` bytes | Yes | — |
| `METHOD` and `PATH` | Yes | — |
| `X-Timestamp` | — | Yes |
| `X-Signature` | — | Yes |

---

## API Reference

| Endpoint | Method | Auth Headers | `Idempotency-Key` | Success | Errors |
| :--- | :--- | :---: | :---: | :--- | :--- |
| `/v1/grants` | `POST` | Required | Required | `201 Created` | `400`, `401` (`stale_timestamp`, `bad_signature`), `409` (`idempotency_conflict`) |
| `/v1/balance?user_id=...` | `GET` | Required | Not required | `200 OK` | `400`, `401` (`stale_timestamp`, `bad_signature`) |

---

## Further Reading

See [`FIRST_WEEK_QUESTIONS.md`](./FIRST_WEEK_QUESTIONS.md) for answers to common integration questions (query string signing, serialization issues, retry rules, key scoping, and zero-downtime key rotation).