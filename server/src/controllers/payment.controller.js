import { paystackWebhookProvider } from "../services/paymentProvider.js";
import { handleWebhookEvent } from "../services/escrow.js";

// Paystack calls this for charges, transfers and refunds. The route receives the
// raw body (see server.js) because the signature is computed over the exact bytes.
// Errors return 500 so Paystack retries the event later.
export async function paystackWebhook(req, res) {
  let valid;
  try {
    valid = paystackWebhookProvider.verifyWebhook(req.body, req.get("x-paystack-signature"));
  } catch (error) {
    console.error("[Payments] Webhook received but it can't be verified:", error.message);
    return res.sendStatus(503);
  }
  if (!valid) return res.sendStatus(401);
  let event;
  try { event = JSON.parse(req.body.toString("utf8")); }
  catch { return res.sendStatus(400); }
  try {
    await handleWebhookEvent(event);
    res.sendStatus(200);
  } catch (error) {
    console.error(`[Payments] Webhook ${event?.event} failed:`, error.message);
    res.sendStatus(500);
  }
}
