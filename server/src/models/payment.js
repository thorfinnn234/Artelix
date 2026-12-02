import mongoose from "mongoose";

// Escrow lifecycle of one checkout attempt. A booking can have several pending
// attempts (a customer may abandon checkout and try again), but only the one
// whose charge succeeds first is linked to the booking as booking.paymentId.
//
//   pending ──paid──▶ held ──customer confirms completion──▶ releasing ──▶ released
//                       │                                        └──▶ payout_failed (admin retries)
//                       └──cancelled / dispute cancelled──▶ refunding ──▶ refunded
//                                                               └──▶ refund_failed (admin retries)
//   pending ──initialization or verification problem──▶ failed
export const PAYMENT_STATUSES = ["pending", "held", "releasing", "released", "payout_failed", "refunding", "refunded", "refund_failed", "failed"];

const paymentSchema = new mongoose.Schema({
  bookingId: { type: mongoose.Schema.Types.ObjectId, ref: "Booking", required: true, index: true },
  customerId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  artisanId: { type: mongoose.Schema.Types.ObjectId, ref: "Artisan", required: true },
  artisanOwnerId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  provider: { type: String, required: true },
  reference: { type: String, required: true, unique: true },
  // All amounts are integers in kobo, as payment providers expect.
  amount: { type: Number, required: true, min: 1 },
  currency: { type: String, default: "NGN" },
  platformFeePercent: { type: Number, required: true, min: 0, max: 100 },
  platformFee: { type: Number, required: true, min: 0 },
  payoutAmount: { type: Number, required: true, min: 0 },
  status: { type: String, enum: PAYMENT_STATUSES, default: "pending" },
  paidAt: { type: Date, default: null },
  payoutAttempts: { type: Number, default: 0 },
  payoutReference: { type: String, default: "" },
  releasedAt: { type: Date, default: null },
  refundedAt: { type: Date, default: null },
  failureReason: { type: String, default: "", maxlength: 500 },
  history: [{ status: String, note: { type: String, maxlength: 500 }, at: { type: Date, default: Date.now } }],
}, { timestamps: true });

paymentSchema.index({ status: 1, updatedAt: -1 });

export default mongoose.model("Payment", paymentSchema);
