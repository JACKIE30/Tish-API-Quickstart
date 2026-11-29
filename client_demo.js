import crypto from "node:crypto";
import { pathToFileURL } from "node:url";

const BASE_URL = "http://127.0.0.1:8080";
const KEY_ID = "key_test_partner_01";
const SECRET = "sec_test_9f8a7b6c5d4e3f2a";

function signRequest(secret, method, path, timestamp, body) {
  const signingString = `${method}\n${path}\n${timestamp}\n${body}`;
  return crypto.createHmac("sha256", secret).update(signingString, "utf8").digest("hex");
}

async function sendRequest({
  method,
  path,
  bodyStr = "",
  idempotencyKey = null,
  tamperedBodyStr = null,
  timestampOverride = null,
}) {
  const timestamp = timestampOverride ?? String(Math.floor(Date.now() / 1000));
  const signature = signRequest(SECRET, method, path, timestamp, bodyStr);

  const headers = {
    "X-Key-Id": KEY_ID,
    "X-Timestamp": timestamp,
    "X-Signature": signature,
  };

  if (method === "POST") {
    headers["Content-Type"] = "application/json";
  }
  if (idempotencyKey) {
    headers["Idempotency-Key"] = idempotencyKey;
  }

  const wireBody = tamperedBodyStr !== null ? tamperedBodyStr : bodyStr;
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers,
    body: method === "POST" ? wireBody : undefined,
  });

  return { status: res.status, body: await res.json() };
}

export async function runDemo() {
  const idemKey = "grant-usr42-001";
  const grantBody = JSON.stringify({
    user_id: "usr_42",
    amount: 10,
    reason: "signup_bonus",
  });

  console.log("1) Valid signed POST /v1/grants (ACCEPTED)");
  let res = await sendRequest({
    method: "POST",
    path: "/v1/grants",
    bodyStr: grantBody,
    idempotencyKey: idemKey,
  });
  console.log(`   HTTP ${res.status} -> ${JSON.stringify(res.body)}\n`);

  console.log("2) Body modified AFTER signing (REFUSED: bad_signature)");
  const tamperedBody = JSON.stringify({
    user_id: "usr_42",
    amount: 999,
    reason: "signup_bonus",
  });
  res = await sendRequest({
    method: "POST",
    path: "/v1/grants",
    bodyStr: grantBody,
    idempotencyKey: "grant-usr42-002",
    tamperedBodyStr: tamperedBody,
  });
  console.log(`   HTTP ${res.status} -> ${JSON.stringify(res.body)}\n`);

  console.log("3) Same Idempotency-Key replayed with SAME body (REPLAYS FIRST ANSWER)");
  res = await sendRequest({
    method: "POST",
    path: "/v1/grants",
    bodyStr: grantBody,
    idempotencyKey: idemKey,
  });
  console.log(`   HTTP ${res.status} -> ${JSON.stringify(res.body)}\n`);

  console.log("4) Same Idempotency-Key replayed with DIFFERENT body (REFUSED: idempotency_conflict)");
  const differentBody = JSON.stringify({
    user_id: "usr_42",
    amount: 25,
    reason: "signup_bonus",
  });
  res = await sendRequest({
    method: "POST",
    path: "/v1/grants",
    bodyStr: differentBody,
    idempotencyKey: idemKey,
  });
  console.log(`   HTTP ${res.status} -> ${JSON.stringify(res.body)}\n`);

  console.log("5) Request with timestamp 400s in the past (REFUSED: stale_timestamp)");
  const staleTs = String(Math.floor(Date.now() / 1000) - 400);
  res = await sendRequest({
    method: "POST",
    path: "/v1/grants",
    bodyStr: grantBody,
    idempotencyKey: "grant-usr42-003",
    timestampOverride: staleTs,
  });
  console.log(`   HTTP ${res.status} -> ${JSON.stringify(res.body)}\n`);

  console.log("6) Verify final balance via GET /v1/balance?user_id=usr_42 (still 10, no double grant)");
  res = await sendRequest({
    method: "GET",
    path: "/v1/balance?user_id=usr_42",
  });
  console.log(`   HTTP ${res.status} -> ${JSON.stringify(res.body)}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runDemo().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}