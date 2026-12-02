import crypto from "node:crypto";
import Booking from "../models/booking.js";
import Payment from "../models/payment.js";
import ArtisanOnboarding from "../models/artisanOnboarding.js";
import { notifyUser, notifyAdmins } from "./notify.js";
import { paymentProvider, paymentProviderName, platformFeePercent } from "./paymentProvider.js";
import { httpError } from "../utils/httpError.js";

// Escrow: the customer pays Artelix after accepting a quote, Artelix holds the
// money while the work happens, then pays the artisan when the customer confirms
// completion (or an admin resolves a dispute as completed). A booking cancelled
// after payment is refunded in full.
//
// Every step is idempotent and guarded by a conditional update on the payment's
// status, so a webhook, the customer's return from checkout and an admin retry
// can all run at once without paying out or refunding twice.

export const toKobo = value => Math.round(Number(value) * 100);
export const naira = kobo => new Intl.NumberFormat("en-NG", { style: "currency", currency: "NGN" }).format(kobo / 100);
const entry = (status, note) => ({ status, note: String(note).slice(0, 500), at: new Date() });
const clientUrl = () => String(process.env.CLIENT_URL || "http://localhost:5173").replace(/\/+$/, "");
const customerLink = bookingId => `/user/bookings?booking=${bookingId}`;
const artisanLink = bookingId => `/artisan/jobs?booking=${bookingId}`;
const adminLink = bookingId => `/admin/bookings?booking=${bookingId}`;
const NO_PAYOUT_ACCOUNT = "The artisan has no verified payout bank account.";

async function bookingTitle(bookingId) {
  const booking = await Booking.findById(bookingId);
  return booking?.title || "your booking";
}

export async function createCheckout(booking, email) {
  const amount = toKobo(booking.quote?.price);
  if (!Number.isSafeInteger(amount) || amount <= 0) throw httpError("This quote has no price to pay. Ask the artisan to send a priced quote.");
  const provider = paymentProvider();
  const percent = platformFeePercent();
  const platformFee = Math.round(amount * percent / 100);
  // Paystack transaction references allow letters, digits, "-", "." and "=".
  const reference = `atx-${booking._id}-${crypto.randomBytes(6).toString("hex")}`;
  const payment = await Payment.create({
    bookingId: booking._id, customerId: booking.customerId, artisanId: booking.artisanId, artisanOwnerId: booking.artisanOwnerId,
    provider: paymentProviderName(), reference, amount, platformFeePercent: percent, platformFee, payoutAmount: amount - platformFee,
    history: [entry("pending", "Checkout started.")],
  });
  try {
    const { authorizationUrl } = await provider.initialize({
      email, amount, reference,
      callbackUrl: `${clientUrl()}${customerLink(booking._id)}`,
      metadata: { bookingId: String(booking._id), paymentId: String(payment._id) },
    });
    return { authorizationUrl, reference };
  } catch (error) {
    await Payment.findOneAndUpdate({ _id: payment._id, status: "pending" }, {
      $set: { status: "failed", failureReason: String(error.providerMessage || error.message).slice(0, 500) },
      $push: { history: entry("failed", "Checkout could not be started.") },
    });
    throw error;
  }
}

// Called when the customer returns from checkout and on Paystack's charge.success
// webhook. The charge is always re-verified with the provider; the caller's word
// that it was paid is never trusted.
export async function confirmCharge(paymentOrReference) {
  let payment = typeof paymentOrReference === "string" ? await Payment.findOne({ reference: paymentOrReference }) : paymentOrReference;
  if (!payment) return { outcome: "unknown" };
  if (payment.status === "pending") {
    const result = await paymentProvider().verifyCharge(payment);
    if (!result.paid) return { outcome: "unpaid", payment };
    if (result.amount !== payment.amount || String(result.currency).toUpperCase() !== payment.currency) {
      await Payment.findOneAndUpdate({ _id: payment._id, status: "pending" }, {
        $set: { status: "failed", failureReason: `Charged ${naira(result.amount)} ${result.currency}; expected ${naira(payment.amount)}.` },
        $push: { history: entry("failed", "The charged amount didn't match the booking.") },
      });
      await notifyAdmins({ type: "support", title: "Payment needs review", message: `Payment ${payment.reference} was charged ${naira(result.amount)} but ${naira(payment.amount)} was expected. Refund or reconcile it in Paystack.`, link: adminLink(payment.bookingId) });
      return { outcome: "mismatch", payment };
    }
    await Payment.findOneAndUpdate({ _id: payment._id, status: "pending" }, {
      $set: { status: "held", paidAt: new Date(result.paidAt) },
      $push: { history: entry("held", "Payment received and held by Artelix.") },
    });
    payment = await Payment.findById(payment._id);
  }
  if (payment.status !== "held") return { outcome: payment.status, payment };

  const booking = await Booking.findOneAndUpdate({ _id: payment.bookingId, status: "awaiting_payment", paymentId: null }, {
    $set: { status: "confirmed", paymentId: payment._id, expiresAt: null }, $inc: { __v: 1 },
    $push: { history: { action: "payment", status: "confirmed", actorId: null, note: `Payment of ${naira(payment.amount)} received. Artelix holds it until the customer confirms the work is complete.`, at: new Date() } },
  }, { new: true, runValidators: true });
  if (booking) {
    await Promise.all([
      notifyUser({ userId: booking.customerId, type: "booking", title: "Payment received", message: `Your payment of ${naira(payment.amount)} for "${booking.title}" is held by Artelix. It's released to the artisan only after you confirm the work is complete.`, link: customerLink(booking._id) }),
      notifyUser({ userId: booking.artisanOwnerId, type: "booking", title: "Payment secured", message: `The customer paid ${naira(payment.amount)} for "${booking.title}". The job is confirmed. Artelix holds the payment until the customer confirms completion.`, link: artisanLink(booking._id) }),
    ]);
    return { outcome: "confirmed", payment, booking };
  }
  const current = await Booking.findById(payment.bookingId);
  if (current && String(current.paymentId) === String(payment._id)) return { outcome: "confirmed", payment, booking: current };
  // The booking stopped waiting for this payment: it expired, was cancelled,
  // or a second checkout was paid after the first. Give the money back.
  await refund(payment._id, "The booking was no longer waiting for this payment, so it was refunded automatically.");
  return { outcome: "refunded", payment: await Payment.findById(payment._id) };
}

async function finishPayout(payment, result) {
  if (result.status === "pending") return payment;
  const success = result.status === "success";
  if (success && payment.status === "released") return payment;
  const reason = result.reason || "The payout failed.";
  const updated = await Payment.findOneAndUpdate({ _id: payment._id, status: payment.status, payoutReference: payment.payoutReference }, success
    ? { $set: { status: "released", releasedAt: new Date(), failureReason: "" }, $push: { history: entry("released", `Paid ${naira(payment.payoutAmount)} to the artisan.`) } }
    : { $set: { status: "payout_failed", failureReason: reason }, $push: { history: entry("payout_failed", reason) } },
  { new: true });
  if (!updated) return Payment.findById(payment._id);
  const title = await bookingTitle(payment.bookingId);
  if (success) {
    await notifyUser({ userId: payment.artisanOwnerId, type: "booking", title: "Payout sent", message: `${naira(updated.payoutAmount)} for "${title}" has been sent to your bank account.`, link: artisanLink(payment.bookingId) });
  } else {
    await Promise.all([
      notifyUser({ userId: payment.artisanOwnerId, type: "booking", title: "Payout delayed", message: reason === NO_PAYOUT_ACCOUNT
        ? `We couldn't send your payout of ${naira(updated.payoutAmount)} for "${title}" because you have no verified payout bank account. Add one, then contact support.`
        : `We couldn't send your payout of ${naira(updated.payoutAmount)} for "${title}". Artelix support has been notified and will retry.`, link: artisanLink(payment.bookingId) }),
      notifyAdmins({ type: "support", title: "Payout failed", message: `Payout for "${title}" failed: ${reason}`, link: adminLink(payment.bookingId) }),
    ]);
  }
  return updated;
}

// Pays the artisan their share. Only a payment that is held, or whose previous
// payout definitely failed, starts a new transfer; an attempt with an unknown
// outcome stays "releasing" until checkPayout learns the result, so the artisan
// is never paid twice.
export async function release(paymentId) {
  const current = await Payment.findById(paymentId);
  if (!current || !["held", "payout_failed"].includes(current.status)) return current;
  const provider = paymentProvider();
  const attempt = (current.payoutAttempts || 0) + 1;
  // Paystack transfer references allow lowercase letters, digits, "-" and "_".
  const payoutReference = `atx-payout-${current._id}-${attempt}`;
  const payment = await Payment.findOneAndUpdate({ _id: current._id, status: current.status, payoutAttempts: current.payoutAttempts || 0 }, {
    $set: { status: "releasing", payoutReference, failureReason: "" }, $inc: { payoutAttempts: 1 },
    $push: { history: entry("releasing", `Payout attempt ${attempt} started.`) },
  }, { new: true });
  if (!payment) return Payment.findById(current._id);
  if (payment.payoutAmount <= 0) return finishPayout(payment, { status: "success" });

  const account = (await ArtisanOnboarding.findOne({ artisanId: payment.artisanId }))?.payout;
  if (!account?.verifiedAt || !account.accountNumber || !account.bankCode) return finishPayout(payment, { status: "failed", reason: NO_PAYOUT_ACCOUNT });
  let result;
  try {
    result = await provider.transfer({
      amount: payment.payoutAmount, reference: payoutReference, bankCode: account.bankCode, accountNumber: account.accountNumber,
      accountName: account.accountName, reason: `Artelix booking ${String(payment.bookingId).slice(-8).toUpperCase()}`,
    });
  } catch (error) {
    // A provider rejection means no transfer was made. A network failure might
    // have happened after the transfer was created, so that stays unknown.
    result = error.providerMessage ? { status: "failed", reason: error.providerMessage } : { status: "pending" };
    if (!error.providerMessage) console.error(`[Payments] Payout ${payoutReference} outcome unknown:`, error.message);
  }
  return finishPayout(payment, result);
}

// Asks the provider how a payout ended. A "released" payout is checked again
// when Paystack reports a later failure or reversal.
export async function checkPayout(payment) {
  if (!["releasing", "released"].includes(payment?.status) || !payment.payoutReference) return payment;
  let result;
  try { result = await paymentProvider().transferStatus(payment.payoutReference); }
  catch (error) {
    if (!error.providerMessage || payment.status === "released") return payment;
    result = { status: "failed", reason: `The provider has no completed transfer for this payout: ${error.providerMessage}` };
  }
  return finishPayout(payment, result);
}

export async function finishRefund(payment, result) {
  if (result.status === "pending") return payment;
  const success = result.status === "processed";
  const reason = result.reason || "The refund failed.";
  const updated = await Payment.findOneAndUpdate({ _id: payment._id, status: "refunding" }, success
    ? { $set: { status: "refunded", refundedAt: new Date(), failureReason: "" }, $push: { history: entry("refunded", `Refunded ${naira(payment.amount)} to the customer.`) } }
    : { $set: { status: "refund_failed", failureReason: reason }, $push: { history: entry("refund_failed", reason) } },
  { new: true });
  if (!updated) return Payment.findById(payment._id);
  const title = await bookingTitle(payment.bookingId);
  if (success) {
    await notifyUser({ userId: payment.customerId, type: "booking", title: "Refund processed", message: `${naira(updated.amount)} for "${title}" has been refunded to your original payment method. Your bank may take a few days to show it.`, link: customerLink(payment.bookingId) });
  } else {
    await Promise.all([
      notifyUser({ userId: payment.customerId, type: "booking", title: "Refund delayed", message: `Your refund of ${naira(updated.amount)} for "${title}" is delayed. Artelix support has been notified and will follow up.`, link: customerLink(payment.bookingId) }),
      notifyAdmins({ type: "support", title: "Refund failed", message: `Refund for "${title}" failed: ${reason}`, link: adminLink(payment.bookingId) }),
    ]);
  }
  return updated;
}

// Returns the full amount to the customer.
export async function refund(paymentId, note) {
  const current = await Payment.findById(paymentId);
  if (!current || !["held", "refund_failed"].includes(current.status)) return current;
  const provider = paymentProvider();
  const payment = await Payment.findOneAndUpdate({ _id: current._id, status: current.status }, {
    $set: { status: "refunding", failureReason: "" }, $push: { history: entry("refunding", note) },
  }, { new: true });
  if (!payment) return Payment.findById(current._id);
  let result;
  try { result = await provider.refund({ reference: payment.reference, amount: payment.amount }); }
  catch (error) {
    result = error.providerMessage ? { status: "failed", reason: error.providerMessage } : { status: "pending" };
    if (!error.providerMessage) console.error(`[Payments] Refund for ${payment.reference} outcome unknown:`, error.message);
  }
  if (result.status === "pending") {
    await notifyUser({ userId: payment.customerId, type: "booking", title: "Refund started", message: `We're refunding ${naira(payment.amount)} for "${await bookingTitle(payment.bookingId)}" to your original payment method.`, link: customerLink(payment.bookingId) });
  }
  return finishRefund(payment, result);
}

// Runs after a booking action. Settlement problems are recorded on the payment
// and reported to admins; they never undo the booking change that was saved.
export async function settleBooking(booking) {
  const paymentId = booking?.paymentId?._id || booking?.paymentId;
  if (!paymentId) return null;
  try {
    if (booking.status === "completed") return await release(paymentId);
    if (booking.status === "cancelled") return await refund(paymentId, "Booking cancelled before the work was completed.");
  } catch (error) {
    console.error(`[Payments] Settling booking ${booking._id} failed:`, error.message);
    await notifyAdmins({ type: "support", title: "Payment needs attention", message: `Settling the payment for "${booking.title}" failed: ${error.message}`, link: adminLink(booking._id) });
  }
  return null;
}

// Admin action for a payment stuck in a failed or unconfirmed state.
export async function retryPayment(booking) {
  const payment = booking.paymentId && await Payment.findById(booking.paymentId._id || booking.paymentId);
  if (!payment) throw httpError("This booking has no payment.", 404);
  if (payment.status === "payout_failed") return release(payment._id);
  if (payment.status === "refund_failed") return refund(payment._id, "Refund retried by Artelix support.");
  if (payment.status === "releasing") return checkPayout(payment);
  if (payment.status === "held" && ["completed", "cancelled"].includes(booking.status)) {
    return booking.status === "completed" ? release(payment._id) : refund(payment._id, "Refund started by Artelix support.");
  }
  throw httpError("There's nothing to retry for this payment.", 409);
}

// Paystack webhook events. Charges and transfers are re-checked with the
// provider; refund events are trusted because the signature was verified.
export async function handleWebhookEvent(event) {
  const data = event?.data || {};
  switch (event?.event) {
    case "charge.success":
      if (data.reference) await confirmCharge(String(data.reference));
      break;
    case "transfer.success": case "transfer.failed": case "transfer.reversed": {
      const payment = data.reference && await Payment.findOne({ payoutReference: String(data.reference) });
      if (payment) await checkPayout(payment);
      break;
    }
    case "refund.processed": case "refund.failed": {
      const reference = data.transaction_reference || data.transaction?.reference || data.reference;
      const payment = reference && await Payment.findOne({ reference: String(reference) });
      if (payment?.status === "refunding") {
        await finishRefund(payment, event.event === "refund.processed" ? { status: "processed" } : { status: "failed", reason: "Paystack reported the refund as failed." });
      }
      break;
    }
    default: break;
  }
}
