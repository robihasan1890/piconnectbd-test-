// Shared helpers for the payment API. Files starting with "_" are not exposed as routes.
// Secrets come only from environment variables (set in Vercel), never from code.

const PI_API = "https://api.minepi.com/v2";
const FEATURE_AMOUNT = 0.5;

function cors(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Cache-Control", "no-store");
  if (req.method === "OPTIONS") { res.status(204).end(); return true; }
  if (req.method !== "POST") { res.status(405).json({ ok: false, error: "POST only" }); return true; }
  return false;
}

function fail(res, status, error) {
  res.status(status).json({ ok: false, error });
}

function readBody(req) {
  let b = req.body;
  if (typeof b === "string") { try { b = JSON.parse(b); } catch (e) { b = {}; } }
  return b && typeof b === "object" ? b : {};
}

function needEnv() {
  const miss = ["PI_NETWORK_API_KEY", "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"].filter((k) => !process.env[k]);
  return miss.length ? "Server is not configured: missing " + miss.join(", ") : null;
}

// Who is calling? Always asked from Pi with the user's access token, never from the request body.
async function getPiUser(accessToken) {
  if (typeof accessToken !== "string" || accessToken.length < 10) return null;
  const r = await fetch(PI_API + "/me", { headers: { Authorization: "Bearer " + accessToken } });
  if (!r.ok) return null;
  const me = await r.json();
  return me && me.username && me.uid ? me : null;
}

async function pi(path, method, body) {
  const r = await fetch(PI_API + path, {
    method: method || "GET",
    headers: { Authorization: "Key " + process.env.PI_NETWORK_API_KEY, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try { data = await r.json(); } catch (e) {}
  return { ok: r.ok, status: r.status, data };
}

async function sb(path, method, body, prefer) {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  // New-style keys (sb_secret_...) are not JWTs and must be sent only in the apikey header.
  const headers = { apikey: key, "Content-Type": "application/json" };
  if (key.startsWith("eyJ")) headers.Authorization = "Bearer " + key;
  if (prefer) headers.Prefer = prefer;
  const r = await fetch(process.env.SUPABASE_URL.replace(/\/$/, "") + "/rest/v1/" + path, {
    method: method || "GET", headers, body: body ? JSON.stringify(body) : undefined,
  });
  let data = null;
  const text = await r.text();
  if (text) { try { data = JSON.parse(text); } catch (e) { data = text; } }
  return { ok: r.ok, status: r.status, data };
}

// Checks everything about a payment that must be true before we touch it.
// Returns { error, status } on failure, or { payment, post, me } on success.
const bad = (status, error) => { console.error("checkPayment rejected:", status, error); return { status, error }; };

async function checkPayment(paymentId, accessToken) {
  if (typeof paymentId !== "string" || !/^[A-Za-z0-9_-]{6,100}$/.test(paymentId)) return bad(400, "Bad payment id");
  const me = await getPiUser(accessToken);
  if (!me) return bad(401, "Login expired. Reopen the app and log in again.");

  const got = await pi("/payments/" + encodeURIComponent(paymentId));
  if (!got.ok || !got.data) { console.error("pi payment lookup failed:", got.status, JSON.stringify(got.data)); return bad(404, "Payment not found at Pi"); }
  const payment = got.data;

  if (payment.direction !== "user_to_app") return bad(400, "Wrong payment direction");
  if (Number(payment.amount) !== FEATURE_AMOUNT) return bad(400, "Wrong amount");
  if (payment.user_uid !== me.uid) return bad(403, "This payment belongs to another user");
  const st = payment.status || {};
  if (st.cancelled || st.user_cancelled) return bad(409, "Payment was cancelled");

  const postId = payment.metadata && payment.metadata.postId;
  if (!Number.isInteger(postId) || postId < 1) return bad(400, "Missing post id");

  const q = await sb("posts?id=eq." + postId + "&select=id,owner,featured");
  if (!q.ok) console.error("posts lookup failed:", q.status, JSON.stringify(q.data));
  const post = q.ok && Array.isArray(q.data) ? q.data[0] : null;
  if (!post) return bad(404, "Post not found");
  if (post.owner !== me.username) return bad(403, "This is not your post");

  return { payment, post, me };
}

module.exports = { cors, fail, readBody, needEnv, getPiUser, pi, sb, checkPayment, FEATURE_AMOUNT };
