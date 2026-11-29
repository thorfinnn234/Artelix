import mongoose from "mongoose";

// A phone sign-up gets its listing at verification, before the basic profile
// step fills in these fields, so they are only required after "pending".
function requiredAfterSignup() {
  return this.status !== "pending";
}

const Artisanchema = new mongoose.Schema(
  {
    name: { type: String, trim: true, default: "", required: requiredAfterSignup },
    category: { type: String, trim: true, default: "", required: requiredAfterSignup },
    phone: { type: String, required: true, trim: true },
    address: { type: String, trim: true, default: "", required: requiredAfterSignup },
    bio: { type: String, trim: true, default: "", maxlength: 300 },
    // Where the artisan works, chosen at sign-up from the list of Nigerian
    // states and their local government areas (utils/nigeriaLocations.js).
    state: { type: String, trim: true, default: "" },
    lga: { type: String, trim: true, default: "" },
    rating: { type: Number, default: 0, min: 0, max: 5 },
    isSaved: { type: Boolean, default: false },
    ownerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    location: {
      lat: { type: Number, default: null },
      lng: { type: Number, default: null },
      address: { type: String, default: "" },
    },

    // Verification: pending -> submitted -> approved | rejected, and rejected
    // can be resubmitted. "suspended" is admin moderation of approved listings.
    // Only "approved" listings are shown to customers.
    status: {
      type: String,
      enum: ["pending", "submitted", "approved", "rejected", "suspended"],
      default: "pending",
    },

    // Availability and service coverage are set by the artisan and drive
    // marketplace discovery. They are separate from moderation status.
    isAvailable: { type: Boolean, default: true },
    serviceAreas: [{ type: String, trim: true, maxlength: 100 }],

    // "verified" means an Artelix administrator has reviewed the artisan's
    // verification request. It does not replace listing approval.
    verificationStatus: {
      type: String,
      enum: ["unverified", "pending", "verified", "rejected"],
      default: "unverified",
    },
    verificationNote: { type: String, default: "", maxlength: 1000 },
    verificationRequestedAt: { type: Date, default: null },
    verifiedAt: { type: Date, default: null },

    // ✅ moved outside status
    moderationReason: { type: String, default: "" },
  },
  { timestamps: true },
);

// ✅ Add indexes for faster queries
Artisanchema.index({ status: 1 });
Artisanchema.index({ category: 1 });
Artisanchema.index({ name: "text" });
Artisanchema.index({ status: 1, isAvailable: 1 });
Artisanchema.index({ serviceAreas: 1 });

export default mongoose.model("Artisan", Artisanchema);
