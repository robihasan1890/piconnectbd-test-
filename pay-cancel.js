// Cancels an unfinished payment (one that never got a transaction) so the user can try again.
const { cors, fail, readBody, needEnv, getPiUser, pi } = require("./_lib");

module.exports = async (req, res) => {
  if (cors(req, res)) return;
  try {
    const miss = needEnv();
    if (miss) return fail(res, 500, miss);
    const { paymentId, accessToken } = readBody(req);
    if (typeof paymentId !== "string" || !/^[A-Za-z0-9_-]{6,100}$/.test(paymentId)) return fail(res, 400, "Bad payment id");
    const me = await getPiUser(accessToken);
    if (!me) return fail(res, 401, "Login expired");
    const got = await pi("/payments/" + encodeURIComponent(paymentId));
    if (!got.ok || !got.data) return fail(res, 404, "Payment not found");
    const p = got.data;
    if (p.user_uid !== me.uid || p.direction !== "user_to_app") return fail(res, 403, "Not your payment");
    if (p.transaction && p.transaction.txid) return fail(res, 409, "Payment already has a transaction");
    const c = await pi("/payments/" + encodeURIComponent(paymentId) + "/cancel", "POST");
    if (!c.ok) return fail(res, 502, "Pi could not cancel the payment");
    res.status(200).json({ ok: true });
  } catch (e) {
    console.error("pay-cancel failed:", e && e.message);
    fail(res, 500, "Server error");
  }
};
