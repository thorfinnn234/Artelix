import mongoose from "mongoose";

export const VERIFICATION_STEPS = ["identity", "portfolio", "payout"];

const reviewEventSchema = new mongoose.Schema(
  {
    action: { type: String, enum: ["submitted", "approved", "rejected"], required: true },
    reason: { type: String, default: "" },
    steps: [{ type: String, enum: VERIFICATION_STEPS }],
    by: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    at: { type: Date, default: Date.now },
  },
  { _id: false },
);

// Private verification record, one per artisan listing. It is kept out of the
// Artisan document because public endpoints return Artisan documents as they are.
const artisanOnboardingSchema = new mongoose.Schema(
  {
    artisanId: { type: mongoose.Schema.Types.ObjectId, ref: "Artisan", required: true, unique: true },
    ownerId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },

    // Only the outcome of the NIN check is kept. The NIN and the selfie are sent
    // to the identity provider for that one request and never stored.
    identity: {
      ninVerified: { type: Boolean, default: false },
      ninVerifiedName: { type: String, default: "", trim: true },
      ninVerifiedAt: { type: Date, default: null },
    },

    // Account confirmed with the bank. accountNumber never leaves the server
    // unmasked; it is kept for payouts until a provider recipient code replaces it.
    payout: {
      bankCode: { type: String, default: "" },
      bankName: { type: String, default: "" },
      accountNumber: { type: String, default: "" },
      accountName: { type: String, default: "" },
      verifiedAt: { type: Date, default: null },
    },

    // Set whenever portfolio photos are added or removed during verification.
    portfolioUpdatedAt: { type: Date, default: null },

    submittedAt: { type: Date, default: null },
    reviewedAt: { type: Date, default: null },
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    // Set on rejection; cleared when the artisan resubmits or is approved.
    rejectionReason: { type: String, default: "", maxlength: 1000 },
    rejectedSteps: [{ type: String, enum: VERIFICATION_STEPS }],
    history: [reviewEventSchema],
  },
  { timestamps: true },
);

export default mongoose.model("ArtisanOnboarding", artisanOnboardingSchema);
