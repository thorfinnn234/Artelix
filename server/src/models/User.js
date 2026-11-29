import mongoose from "mongoose";

const userSchema = new mongoose.Schema(
  {
    fullName: {
      type: String,
      trim: true,
      default: "",
      // Phone sign-ups add their name on the profile step right after verification.
      required() {
        return !this.verifiedPhone;
      },
    },
    avatar: {
      type: String,
      default: null,
    },
    phone: {
      type: String,
      default: "",
      trim: true,
    },
    location: {
      area: { type: String, default: "", trim: true },
      city: { type: String, default: "", trim: true },
      state: { type: String, default: "", trim: true },
    },
    // Unique when present (see the index below). Artisans who sign up with a
    // verified phone number have no email or password.
    email: {
      type: String,
      trim: true,
      lowercase: true,
      required() {
        return !this.verifiedPhone;
      },
    },
    emailVerified: { type: Boolean, default: false },
    passwordHash: {
      type: String,
      required() {
        return !this.googleId && !this.verifiedPhone;
      },
    },
    // E.164 number confirmed with a one-time code; phone sign-ups log in with it.
    verifiedPhone: { type: String, trim: true },
    phoneVerifiedAt: { type: Date, default: null },
    googleId: {
      type: String,
      default: null,
      index: true,
    },

    role: { type: String, enum: ["user", "artisan", "admin"], default: "user" },

    // For Artisan only (links the Artisan listing created on Register)
    ArtisanId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Artisan",
      default: null,
    },

    // Saved Artisan for normal users (and Artisan too if you want)
    savedArtisanIds: [{ type: mongoose.Schema.Types.ObjectId, ref: "Artisan" }],

    passwordResetCodeHash: { type: String },
    passwordResetExpiresAt: { type: Date },
    passwordResetAttempts: { type: Number, default: 0 },
    passwordResetLastSentAt: { type: Date, default: null },

    isSuspended: { type: Boolean, default: false },
    lastLoginAt: { type: Date, default: null },
    notificationPreferences: {
      emailUpdates: { type: Boolean, default: true },
      bookingMessages: { type: Boolean, default: true },
      savedArtisanUpdates: { type: Boolean, default: true },
      promotions: { type: Boolean, default: false },
    },
  },
  
  { timestamps: true },
);
// Partial unique indexes ignore documents without the field, so any number of
// phone-only accounts can exist. Run `npm run migrate:artisan-onboarding` once
// to replace the old email index, which allowed only one user without an email.
userSchema.index(
  { email: 1 },
  { unique: true, partialFilterExpression: { email: { $type: "string" } }, name: "email_unique_if_present" },
);
userSchema.index(
  { verifiedPhone: 1 },
  { unique: true, partialFilterExpression: { verifiedPhone: { $type: "string" } }, name: "verified_phone_unique" },
);
export default mongoose.model("User", userSchema);
