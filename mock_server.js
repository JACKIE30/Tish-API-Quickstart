import crypto from "node:crypto";
import http from "node:http";
import { pathToFileURL } from "node:url";

export const HOST = "127.0.0.1";
export const PORT = 8080;
const MAX_CLOCK_SKEW_SECONDS = 300;

// Pre-configured local test credentials (matches README.md)
const PARTNERS = {
  key_test_partner_01: "sec_test_9f8a7b6c5d4e3f2a",
};

export function computeSignature(secret, method, path, timestamp, body) {
  const signingString = `${method}\n${path}\n${timestamp}\n${body}`;
  return crypto.createHmac("sha256", secret).update(signingString, "utf8").digest("hex");
}

function safeEqual(a, b) {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

function sendJson(res, statusCode, payload) {
  const encoded = Buffer.from(JSON.stringify(payload), "utf8");
  res.writeHead(statusCode, {
    "Content-Type": "application/json",
    "Content-Length": encoded.length,
  });
  res.end(encoded);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function authenticate(req, rawBody) {
  const keyId = req.headers["x-key-id"];
  const timestampStr = req.headers["x-timestamp"];
  const providedSig = req.headers["x-signature"];

  if (!keyId || !timestampStr || !providedSig) {
    return { error: [401, { error: "bad_signature", message: "Missing required auth headers." }] };
  }

  const secret = PARTNERS[keyId];
  if (!secret) {
    return { error: [401, { error: "bad_signature", message: "Unknown X-Key-Id." }] };
  }

  if (!/^\d+$/.test(timestampStr)) {
    return { error: [401, { error: "stale_timestamp", message: "X-Timestamp must be Unix seconds." }] };
  }

  const nowSeconds = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSeconds - Number(timestampStr)) > MAX_CLOCK_SKEW_SECONDS) {
    return {
      error: [
        401,
        { error: "stale_timestamp", message: "Request timestamp is outside the 300s window." },
      ],
    };
  }

  const expectedSig = computeSignature(secret, req.method, req.url, timestampStr, rawBody);
  if (!safeEqual(expectedSig, providedSig)) {
    return { error: [401, { error: "bad_signature", message: "HMAC-SHA256 signature mismatch." }] };
  }

  return { keyId };
}

export function createTishServer() {
  // In-memory state per server instance
  const balances = new Map();
  // Keyed by `${keyId}:${idempotencyKey}` -> { body, status, response }
  const idempotencyStore = new Map();

  return http.createServer(async (req, res) => {
    const rawBody = req.method === "POST" ? await readBody(req) : "";
    const auth = authenticate(req, rawBody);

    if (auth.error) {
      return sendJson(res, ...auth.error);
    }

    const parsedUrl = new URL(req.url, `http://${HOST}:${PORT}`);

    // GET /v1/balance?user_id=...
    if (req.method === "GET" && parsedUrl.pathname === "/v1/balance") {
      const userId = parsedUrl.searchParams.get("user_id");
      if (!userId) {
        return sendJson(res, 400, { error: "invalid_request", message: "user_id is required." });
      }
      return sendJson(res, 200, {
        user_id: userId,
        balance: balances.get(userId) ?? 0,
        currency: "TISH",
      });
    }

    // POST /v1/grants
    if (req.method === "POST" && parsedUrl.pathname === "/v1/grants") {
      const idemKey = req.headers["idempotency-key"];
      if (!idemKey) {
        return sendJson(res, 400, {
          error: "missing_idempotency_key",
          message: "Idempotency-Key header is required.",
        });
      }

      const storeKey = `${auth.keyId}:${idemKey}`;
      if (idempotencyStore.has(storeKey)) {
        const existing = idempotencyStore.get(storeKey);
        if (existing.body === rawBody) {
          return sendJson(res, existing.status, existing.response);
        }
        return sendJson(res, 409, {
          error: "idempotency_conflict",
          message: "Idempotency-Key was already used with a different body.",
        });
      }

      let payload;
      try {
        payload = JSON.parse(rawBody);
        if (
          typeof payload.user_id !== "string" ||
          !payload.user_id ||
          !Number.isInteger(payload.amount) ||
          payload.amount <= 0 ||
          typeof payload.reason !== "string" ||
          !payload.reason
        ) {
          throw new Error("user_id, positive integer amount, and reason are required.");
        }
      } catch (err) {
        return sendJson(res, 400, { error: "invalid_request", message: err.message });
      }

      const newBalance = (balances.get(payload.user_id) ?? 0) + payload.amount;
      balances.set(payload.user_id, newBalance);

      const response = {
        grant_id: `gr_${crypto.randomBytes(6).toString("hex")}`,
        user_id: payload.user_id,
        amount: payload.amount,
        reason: payload.reason,
        new_balance: newBalance,
      };

      idempotencyStore.set(storeKey, { body: rawBody, status: 201, response });
      return sendJson(res, 201, response);
    }

    return sendJson(res, 404, { error: "not_found" });
  });
}

// Start directly when executed via `node mock_server.js`
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const server = createTishServer();
  server.listen(PORT, HOST, () => {
    console.log(`TISH mock server listening on http://${HOST}:${PORT}`);
  });
}