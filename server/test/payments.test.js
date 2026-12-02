import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { once } from "node:events";
import express from "express";
import Payment from "../src/models/payment.js";
import Booking from "../src/models/booking.js";
import ArtisanOnboarding from "../src/models/artisanOnboarding.js";
import Notification from "../src/models/notification.js";
import User from "../src/models/User.js";
import { paymentProvider, platformFeePercent } from "../src/services/paymentProvider.js";
import { release, retryPayment } from "../src/services/escrow.js";
import { paystackWebhook } from "../src/controllers/payment.controller.js";

// Exercises the Paystack client against a stubbed fetch: no network, no keys.
const SECRET = "sk_test_payments_tests_only";
function useEnv(t, values) {
  const previous = {};
  for (const [key, value] of Object.entries(values)) { previous[key] = process.env[key]; if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  t.after(() => { for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } });
}
// Answers Paystack calls from a table of "METHOD /path" -> data | Error | (body) => data.
function stubPaystack(t, routes) {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options = {}) => {
    const { pathname } = new URL(url);
    const key = `${options.method} ${pathname}`;
    const body = options.body ? JSON.parse(options.body) : undefined;
    calls.push({ key, body, headers: options.headers });
    const route = Object.entries(routes).find(([pattern]) => key === pattern || (pattern.endsWith("*") && key.startsWith(pattern.slice(0, -1))));
    if (!route) throw new Error(`Unexpected Paystack call ${key}`);
    const answer = typeof route[1] === "function" ? route[1](body) : route[1];
    if (answer instanceof Error) throw answer;
    if (answer?.rejected) return new Response(JSON.stringify({ status: false, message: answer.rejected }), { status: 400 });
    return new Response(JSON.stringify({ status: true, message: "ok", data: answer }), { status: 200 });
  });
  return calls;
}

test("Paystack client sends kobo amounts with the secret key and maps responses", async t => {
  useEnv(t, { PAYMENT_PROVIDER: "paystack", PAYSTACK_SECRET_KEY: SECRET });
  const calls = stubPaystack(t, {
    "POST /transaction/initialize": { authorization_url: "https://checkout.paystack.com/abc", access_code: "abc", reference: "atx-1" },
    "GET /transaction/verify/atx-1": { status: "success", amount: 2500050, currency: "NGN", reference: "atx-1", paid_at: "2026-12-01T10:00:00.000Z" },
    "GET /transaction/verify/atx-2": { status: "abandoned", amount: 2500050, currency: "NGN" },
    "POST /transferrecipient": { recipient_code: "RCP_123" },
    "POST /transfer": body => ({ status: body.reference.endsWith("otp") ? "otp" : body.reference.endsWith("pending") ? "pending" : "success" }),
    "POST /refund": { status: "pending" },
  });
  const provider = paymentProvider();
  const { authorizationUrl } = await provider.initialize({ email: "a@example.com", amount: 2500050, reference: "atx-1", callbackUrl: "http://app/user/bookings?booking=1", metadata: { bookingId: "1" } });
  assert.equal(authorizationUrl, "https://checkout.paystack.com/abc");
  assert.equal(calls[0].headers.Authorization, `Bearer ${SECRET}`);
  assert.deepEqual(calls[0].body, { email: "a@example.com", amount: 2500050, reference: "atx-1", currency: "NGN", callback_url: "http://app/user/bookings?booking=1", metadata: { bookingId: "1" } });
  assert.deepEqual(await provider.verifyCharge({ reference: "atx-1" }), { paid: true, amount: 2500050, currency: "NGN", paidAt: "2026-12-01T10:00:00.000Z" });
  assert.equal((await provider.verifyCharge({ reference: "atx-2" })).paid, false);
  const account = { amount: 100, bankCode: "058", accountNumber: "0123456789", accountName: "ADA OBI", reason: "Booking" };
  assert.deepEqual(await provider.transfer({ ...account, reference: "atx-payout-ok" }), { status: "success" });
  assert.deepEqual(calls.find(c => c.key === "POST /transferrecipient").body, { type: "nuban", name: "ADA OBI", account_number: "0123456789", bank_code: "058", currency: "NGN" });
  assert.deepEqual(calls.find(c => c.key === "POST /transfer").body, { source: "balance", amount: 100, recipient: "RCP_123", reference: "atx-payout-ok", reason: "Booking", currency: "NGN" });
  assert.equal((await provider.transfer({ ...account, reference: "atx-payout-pending" })).status, "pending");
  const otp = await provider.transfer({ ...account, reference: "atx-payout-otp" });
  assert.equal(otp.status, "failed"); assert.match(otp.reason, /OTP/);
  assert.deepEqual(await provider.refund({ reference: "atx-1", amount: 2500050 }), { status: "pending" });
  assert.deepEqual(calls.at(-1).body, { transaction: "atx-1", amount: 2500050 });
});

test("payments fail closed without configuration and the fee is validated", t => {
  useEnv(t, { PAYMENT_PROVIDER: undefined, PAYSTACK_SECRET_KEY: undefined, PLATFORM_FEE_PERCENT: undefined });
  t.mock.method(console, "error", () => {});
  assert.throws(() => paymentProvider(), error => error.statusCode === 503);
  process.env.PAYMENT_PROVIDER = "paystack";
  assert.throws(() => paymentProvider(), error => error.statusCode === 503 && /PAYSTACK_SECRET_KEY/.test(error.message));
  assert.equal(platformFeePercent(), 0);
  for (const [raw, expected] of [["12.5", 12.5], ["0", 0], ["100", 100], ["-1", 0], ["150", 0], ["ten", 0]]) {
    process.env.PLATFORM_FEE_PERCENT = raw; assert.equal(platformFeePercent(), expected);
  }
});

test("a payout whose outcome is unknown is checked, never sent again", async t => {
  useEnv(t, { PAYMENT_PROVIDER: "paystack", PAYSTACK_SECRET_KEY: SECRET });
  t.mock.method(console, "error", () => {});
  const id = "666666666666666666666666";
  let record = { _id: id, bookingId: "777777777777777777777777", artisanId: "444444444444444444444444", artisanOwnerId: "222222222222222222222222", customerId: "111111111111111111111111", status: "held", amount: 2000000, payoutAmount: 1800000, currency: "NGN", payoutAttempts: 0, payoutReference: "" };
  const matches = filter => Object.entries(filter).every(([key, value]) => value?.$in ? value.$in.includes(record[key]) : String(record[key]) === String(value));
  t.mock.method(Payment, "findById", async () => ({ ...record }));
  t.mock.method(Payment, "findOneAndUpdate", async (filter, update) => {
    if (!matches(filter)) return null;
    record = { ...record, ...update.$set };
    for (const [key, amount] of Object.entries(update.$inc || {})) record[key] += amount;
    return { ...record };
  });
  t.mock.method(ArtisanOnboarding, "findOne", async () => ({ payout: { bankCode: "058", accountNumber: "0123456789", accountName: "ADA OBI", verifiedAt: new Date() } }));
  t.mock.method(Booking, "findById", async () => ({ title: "Fix the sink" }));
  t.mock.method(Notification, "create", async data => data);
  t.mock.method(User, "find", () => ({ select: () => ({ lean: async () => [] }) }));
  // One stub for the whole test (stacked fetch mocks don't unwind cleanly).
  let transferAnswer = new Error("network timeout");
  let transferStatus = new Error("socket hang up");
  const calls = stubPaystack(t, {
    "POST /transferrecipient": { recipient_code: "RCP_1" },
    "POST /transfer": () => transferAnswer,
    "GET /transfer/verify/*": () => transferStatus,
  });

  await release(id);
  assert.equal(record.status, "releasing"); assert.equal(record.payoutReference, `atx-payout-${id}-1`);
  // A retry while the outcome is unknown only asks Paystack; it doesn't create a second transfer.
  await retryPayment({ paymentId: id, status: "completed" });
  assert.equal(record.status, "releasing");
  transferStatus = { status: "success" };
  await retryPayment({ paymentId: id, status: "completed" });
  assert.equal(record.status, "released");
  assert.equal(calls.filter(c => c.key === "POST /transfer").length, 1);
  assert.ok(calls.filter(c => c.key.startsWith("GET /transfer/verify/")).every(c => c.key.endsWith(`atx-payout-${id}-1`)));

  // A definite rejection fails the payout, and the retry uses a new reference.
  record = { ...record, status: "held", payoutAttempts: 0, payoutReference: "" };
  transferAnswer = { rejected: "Insufficient balance" };
  await release(id);
  assert.equal(record.status, "payout_failed"); assert.equal(record.failureReason, "Insufficient balance");
  transferAnswer = { status: "success" };
  await retryPayment({ paymentId: id, status: "completed" });
  assert.equal(record.status, "released"); assert.equal(record.payoutReference, `atx-payout-${id}-2`);
});

test("the Paystack webhook checks the signature over the raw body and re-verifies charges", async t => {
  useEnv(t, { PAYMENT_PROVIDER: "paystack", PAYSTACK_SECRET_KEY: SECRET });
  t.mock.method(console, "error", () => {});
  const lookups = [];
  t.mock.method(Payment, "findOne", async filter => { lookups.push(filter); return null; });
  const app = express();
  app.post("/webhook", express.raw({ type: "*/*" }), paystackWebhook);
  const server = app.listen(0, "127.0.0.1"); await once(server, "listening");
  t.after(() => new Promise(resolve => server.close(resolve)));
  const url = `http://127.0.0.1:${server.address().port}/webhook`;
  const send = (raw, signature) => fetch(url, { method: "POST", headers: { "Content-Type": "application/json", ...(signature ? { "x-paystack-signature": signature } : {}) }, body: raw });
  const sign = raw => crypto.createHmac("sha512", SECRET).update(raw).digest("hex");
  const raw = JSON.stringify({ event: "charge.success", data: { reference: "atx-unknown", amount: 100 } });

  assert.equal((await send(raw)).status, 401);
  assert.equal((await send(raw, sign(raw.replace("100", "999")))).status, 401);
  assert.equal((await send(raw, "a".repeat(10))).status, 401);
  assert.equal(lookups.length, 0);
  // Valid signatures are processed; an unknown reference is acknowledged and ignored.
  assert.equal((await send(raw, sign(raw))).status, 200);
  assert.deepEqual(lookups, [{ reference: "atx-unknown" }]);
  const transfer = JSON.stringify({ event: "transfer.success", data: { reference: "atx-payout-x-1" } });
  assert.equal((await send(transfer, sign(transfer))).status, 200);
  assert.deepEqual(lookups.at(-1), { payoutReference: "atx-payout-x-1" });
  assert.equal((await send("not json", sign("not json"))).status, 400);
  // Without a key the webhook can't be verified and Paystack should retry later.
  delete process.env.PAYSTACK_SECRET_KEY;
  assert.equal((await send(raw, sign(raw))).status, 503);
});
