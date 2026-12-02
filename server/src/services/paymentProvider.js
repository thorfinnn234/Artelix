import crypto from "node:crypto";
import { resolveProvider } from "./providerConfig.js";
import { httpError, withDeveloperNote } from "../utils/httpError.js";

// Payment collection, payouts and refunds. Every provider implements:
//   initialize({ email, amount, reference, callbackUrl, metadata }) -> { authorizationUrl }
//   verifyCharge(payment)        -> { paid, amount, currency, paidAt }
//   transfer({ amount, reference, bankCode, accountNumber, accountName, reason })
//                                -> { status: "success" | "pending" | "failed", reason }
//   transferStatus(reference)    -> { status: "success" | "pending" | "failed", reason }
//   refund({ reference, amount }) -> { status: "processed" | "pending" | "failed", reason }
//   verifyWebhook(rawBody, signature) -> boolean
// Amounts are integers in kobo. Choose the provider with PAYMENT_PROVIDER
// ("mock" for local development, "paystack" for real payments).

const PAYSTACK_API = "https://api.paystack.co";

function paystackKey() {
  const key = String(process.env.PAYSTACK_SECRET_KEY || "").trim();
  if (!key) {
    console.error("[Payments] PAYSTACK_SECRET_KEY is not set.");
    throw httpError(withDeveloperNote("Payments are unavailable right now. Please try again later.", "PAYSTACK_SECRET_KEY is not set."), 503);
  }
  return key;
}

async function paystack(method, path, body) {
  let response, json;
  try {
    response = await fetch(`${PAYSTACK_API}${path}`, {
      method,
      headers: { Authorization: `Bearer ${paystackKey()}`, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20000),
    });
    json = await response.json().catch(() => ({}));
  } catch (error) {
    if (error.statusCode) throw error;
    console.error(`[Payments] Paystack ${method} ${path} failed:`, error.message);
    throw httpError("We couldn't reach the payment provider. Please try again.", 502);
  }
  if (!response.ok || json.status !== true) {
    const message = json.message || `HTTP ${response.status}`;
    console.error(`[Payments] Paystack ${method} ${path} rejected:`, message);
    throw Object.assign(httpError(withDeveloperNote("The payment provider rejected this request.", message), 502), { providerMessage: message });
  }
  return json.data;
}

// Paystack transfer statuses that mean the money will not arrive.
const TRANSFER_FAILED = ["failed", "reversed", "abandoned", "rejected", "blocked"];
function transferResult(data) {
  const status = String(data?.status || "").toLowerCase();
  if (status === "success") return { status: "success" };
  if (status === "otp") {
    return { status: "failed", reason: "Paystack asked for an OTP. Disable the transfer OTP in the Paystack dashboard so payouts can be sent automatically." };
  }
  if (TRANSFER_FAILED.includes(status)) return { status: "failed", reason: `Paystack reported the transfer as ${status}.` };
  return { status: "pending" };
}

const paystackProvider = {
  async initialize({ email, amount, reference, callbackUrl, metadata }) {
    const data = await paystack("POST", "/transaction/initialize", {
      email, amount, reference, currency: "NGN", callback_url: callbackUrl, metadata,
    });
    return { authorizationUrl: data.authorization_url };
  },
  async verifyCharge(payment) {
    const data = await paystack("GET", `/transaction/verify/${encodeURIComponent(payment.reference)}`);
    return {
      paid: data.status === "success",
      amount: Number(data.amount),
      currency: data.currency,
      paidAt: data.paid_at || data.paidAt || new Date().toISOString(),
    };
  },
  async transfer({ amount, reference, bankCode, accountNumber, accountName, reason }) {
    // Paystack returns the existing recipient when the account was added before.
    const recipient = await paystack("POST", "/transferrecipient", {
      type: "nuban", name: accountName, account_number: accountNumber, bank_code: bankCode, currency: "NGN",
    });
    const data = await paystack("POST", "/transfer", {
      source: "balance", amount, recipient: recipient.recipient_code, reference, reason, currency: "NGN",
    });
    return transferResult(data);
  },
  async transferStatus(reference) {
    return transferResult(await paystack("GET", `/transfer/verify/${encodeURIComponent(reference)}`));
  },
  async refund({ reference, amount }) {
    const data = await paystack("POST", "/refund", { transaction: reference, amount });
    const status = String(data?.status || "").toLowerCase();
    if (status === "processed") return { status: "processed" };
    if (status === "failed") return { status: "failed", reason: "Paystack reported the refund as failed." };
    return { status: "pending" };
  },
  verifyWebhook(rawBody, signature) {
    if (!signature || !Buffer.isBuffer(rawBody)) return false;
    const expected = crypto.createHmac("sha512", paystackKey()).update(rawBody).digest("hex");
    const given = String(signature);
    return given.length === expected.length && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected));
  },
};

// Development only: checkout returns straight to the app as a successful
// payment, and payouts and refunds succeed immediately. No money moves.
const mockProvider = {
  async initialize({ reference, callbackUrl }) {
    const url = new URL(callbackUrl);
    url.searchParams.set("trxref", reference);
    url.searchParams.set("reference", reference);
    return { authorizationUrl: url.toString() };
  },
  async verifyCharge(payment) {
    return { paid: true, amount: payment.amount, currency: payment.currency, paidAt: new Date().toISOString() };
  },
  async transfer() { return { status: "success" }; },
  async transferStatus() { return { status: "success" }; },
  async refund() { return { status: "processed" }; },
  verifyWebhook() { return false; },
};

const providers = { paystack: paystackProvider, mock: mockProvider };

// Resolving also checks Paystack's key, so callers learn about missing
// configuration before they change any payment state.
export const paymentProvider = () => {
  const provider = resolveProvider("Payments", "PAYMENT_PROVIDER", providers);
  if (provider === paystackProvider) paystackKey();
  return provider;
};
export const paymentProviderName = () => String(process.env.PAYMENT_PROVIDER || "").trim().toLowerCase();
export const paystackWebhookProvider = paystackProvider;

// Artelix's commission as a whole percentage of the booking price (0-100).
export function platformFeePercent() {
  const raw = process.env.PLATFORM_FEE_PERCENT;
  const value = raw == null || String(raw).trim() === "" ? 0 : Number(raw);
  if (!Number.isFinite(value) || value < 0 || value > 100) {
    console.error(`[Payments] PLATFORM_FEE_PERCENT must be between 0 and 100, got "${raw}". Using 0.`);
    return 0;
  }
  return value;
}
