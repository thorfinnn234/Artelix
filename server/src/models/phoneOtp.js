import mongoose from "mongoose";

// Throttling state for phone verification codes, one document per number.
// The code itself is issued and checked by the OTP provider (services/otpService.js);
// this record enforces the resend cooldown, hourly cap, attempt limit and expiry
// whichever provider is configured.
const phoneOtpSchema = new mongoose.Schema(
  {
    phone: { type: String, required: true, unique: true }, // E.164
    lastSentAt: { type: Date, required: true },
    windowStartedAt: { type: Date, required: true },
    sendCount: { type: Number, default: 0 },
    attempts: { type: Number, default: 0 },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true },
);

// MongoDB deletes the record an hour after its code expires; by then the
// hourly send window it tracks has also ended.
phoneOtpSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 60 * 60 });

export default mongoose.model("PhoneOtp", phoneOtpSchema);
