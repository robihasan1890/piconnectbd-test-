// Called when the Pi SDK says the payment is ready for server approval.
const { cors, fail, readBody, needEnv, pi, checkPayment } = require("./_lib");

module.exports = async (req, res) => {
  if (cors(req, res)) return;
  try {
    const miss = needEnv();
    if (miss) return fail(res, 500, miss);
    const { paymentId, accessToken } = readBody(req);

    const c = await checkPayment(paymentId, accessToken);
    if (c.error) return fail(res, c.status, c.error);
    if (c.post.featured) return fail(res, 409, "This post is already featured");

    if (!(c.payment.status && c.payment.status.developer_approved)) {
      const a = await pi("/payments/" + encodeURIComponent(paymentId) + "/approve", "POST");
      if (!a.ok) { console.error("pi approve failed:", a.status, JSON.stringify(a.data)); return fail(res, 502, "Pi did not approve the payment"); }
    }
    res.status(200).json({ ok: true });
  } catch (e) {
    console.error("pay-approve failed:", e && e.message);
    fail(res, 500, "Server error");
  }
};
