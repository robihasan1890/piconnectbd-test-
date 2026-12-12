// Called when the blockchain transaction exists. Completes the payment and features the post, once.
const { cors, fail, readBody, needEnv, pi, sb, checkPayment } = require("./_lib");

module.exports = async (req, res) => {
  if (cors(req, res)) return;
  try {
    const miss = needEnv();
    if (miss) return fail(res, 500, miss);
    const { paymentId, txid, accessToken } = readBody(req);
    if (typeof txid !== "string" || !/^[A-Za-z0-9]{16,128}$/.test(txid)) return fail(res, 400, "Bad transaction id");

    const c = await checkPayment(paymentId, accessToken);
    if (c.error) return fail(res, c.status, c.error);
    const { payment, post, me } = c;

    const piTx = payment.transaction && payment.transaction.txid;
    if (piTx && piTx !== txid) return fail(res, 400, "Transaction id does not match");

    // 1) Record the payment BEFORE completing. pi_payment_id is unique, so repeats cannot double-process.
    const ins = await sb("payments", "POST", {
      pi_payment_id: paymentId, post_id: post.id, pi_username: me.username,
      amount: Number(payment.amount), status: "pending", txid,
    }, "return=minimal");
    if (!ins.ok) {
      const dup = ins.status === 409 || (ins.data && ins.data.code === "23505");
      if (!dup) { console.error("payments insert failed:", ins.status, JSON.stringify(ins.data)); return fail(res, 500, "Could not record payment"); }
      const ex = await sb("payments?pi_payment_id=eq." + encodeURIComponent(paymentId) + "&select=status");
      if (ex.ok && ex.data && ex.data[0] && ex.data[0].status === "completed") {
        return res.status(200).json({ ok: true, already: true });
      }
      // Row exists but was not finished earlier: carry on to finish it.
    }

    // 2) Complete at Pi (skip if Pi already shows it completed).
    if (!(payment.status && payment.status.developer_completed)) {
      const done = await pi("/payments/" + encodeURIComponent(paymentId) + "/complete", "POST", { txid });
      if (!done.ok) { console.error("pi complete failed:", done.status, JSON.stringify(done.data)); return fail(res, 502, "Pi did not complete the payment"); }
    }

    // 3) Feature the post (only if not featured yet) and mark the payment completed.
    const f = await sb("posts?id=eq." + post.id + "&featured=eq.false", "PATCH",
      { featured: true, featured_at: new Date().toISOString() }, "return=minimal");
    if (!f.ok) { console.error("feature failed:", f.status, JSON.stringify(f.data)); return fail(res, 500, "Payment received but the post could not be featured. Contact support."); }
    await sb("payments?pi_payment_id=eq." + encodeURIComponent(paymentId), "PATCH", { status: "completed" }, "return=minimal");

    res.status(200).json({ ok: true });
  } catch (e) {
    console.error("pay-complete failed:", e && e.message);
    fail(res, 500, "Server error");
  }
};
