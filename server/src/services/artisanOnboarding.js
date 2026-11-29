import { VERIFICATION_STEPS } from "../models/artisanOnboarding.js";
import { MAX_PORTFOLIO_PHOTOS, MIN_PORTFOLIO_PHOTOS } from "../validators/artisan.validators.js";
import { cleanText } from "../utils/profileValidation.js";

// Rules for the artisan verification checklist, shared by the artisan and admin
// endpoints. Status flow: pending -> submitted -> approved | rejected, and a
// rejected artisan fixes the flagged steps and resubmits.

export const STEP_LABELS = {
  identity: "ID verification",
  portfolio: "Portfolio",
  payout: "Payout account",
};

// When each step last changed; a rejected step counts as fixed once it changes
// after the rejection.
const STEP_UPDATED_AT = {
  identity: (record) => record?.identity?.ninVerifiedAt,
  portfolio: (record) => record?.portfolioUpdatedAt,
  payout: (record) => record?.payout?.verifiedAt,
};

export function isProfileComplete(user, artisan) {
  return Boolean(
    cleanText(user?.fullName)
      && cleanText(artisan?.name)
      && cleanText(artisan?.category)
      && (artisan?.serviceAreas?.length || cleanText(artisan?.address)),
  );
}

export function maskAccountNumber(accountNumber) {
  const value = String(accountNumber || "");
  return value ? `******${value.slice(-4)}` : "";
}

// Steps the artisan may change in the current status.
export function editableSteps(status, record) {
  if (status === "pending") return [...VERIFICATION_STEPS];
  if (status === "rejected") {
    // Only the steps the reviewer flagged can change. Rejections from before
    // step-level reviews flagged nothing, so they reopen every step.
    return record?.rejectedSteps?.length ? [...record.rejectedSteps] : [...VERIFICATION_STEPS];
  }
  return [];
}

// Flagged steps that have not been redone since the rejection.
export function stepsNeedingChanges(status, record) {
  if (status !== "rejected" || !record?.rejectedSteps?.length || !record.reviewedAt) return [];
  const reviewedAt = new Date(record.reviewedAt).getTime();
  return record.rejectedSteps.filter((step) => {
    const updatedAt = STEP_UPDATED_AT[step]?.(record);
    return !(updatedAt && new Date(updatedAt).getTime() > reviewedAt);
  });
}

// The checklist as sent to clients. `portfolio` is the artisan's work photos
// ({ _id, title, imageUrl, createdAt }). The full account number is never included.
export function buildOnboardingState({ user, artisan, onboarding, portfolio = [] }) {
  const status = artisan.status;
  const editable = new Set(editableSteps(status, onboarding));
  const needsChanges = new Set(stepsNeedingChanges(status, onboarding));
  const done = {
    identity: Boolean(onboarding?.identity?.ninVerified),
    portfolio: portfolio.length >= MIN_PORTFOLIO_PHOTOS,
    payout: Boolean(onboarding?.payout?.verifiedAt),
  };
  const step = (name, details) => ({
    complete: done[name] && !needsChanges.has(name),
    editable: editable.has(name),
    needsChanges: needsChanges.has(name),
    ...details,
  });

  const steps = {
    identity: step("identity", {
      verifiedName: onboarding?.identity?.ninVerifiedName || "",
      verifiedAt: onboarding?.identity?.ninVerifiedAt || null,
    }),
    portfolio: step("portfolio", {
      count: portfolio.length,
      minimum: MIN_PORTFOLIO_PHOTOS,
      maximum: MAX_PORTFOLIO_PHOTOS,
      items: portfolio,
    }),
    payout: step("payout", {
      bankCode: onboarding?.payout?.bankCode || "",
      bankName: onboarding?.payout?.bankName || "",
      accountNumberMasked: maskAccountNumber(onboarding?.payout?.accountNumber),
      accountName: onboarding?.payout?.accountName || "",
      verifiedAt: onboarding?.payout?.verifiedAt || null,
    }),
  };

  const completedCount = VERIFICATION_STEPS.filter((name) => steps[name].complete).length;
  const profileComplete = isProfileComplete(user, artisan);
  const rejected = status === "rejected" && cleanText(onboarding?.rejectionReason);

  return {
    status,
    profileComplete,
    profile: {
      fullName: user?.fullName || "",
      trade: artisan.category || "",
      state: artisan.state || "",
      lga: artisan.lga || "",
      bio: artisan.bio || "",
      phone: artisan.phone || "",
    },
    steps,
    completedCount,
    totalSteps: VERIFICATION_STEPS.length,
    canSubmit: ["pending", "rejected"].includes(status)
      && profileComplete
      && completedCount === VERIFICATION_STEPS.length,
    submittedAt: onboarding?.submittedAt || null,
    rejection: rejected
      ? { reason: onboarding.rejectionReason, steps: [...(onboarding.rejectedSteps || [])], at: onboarding.reviewedAt || null }
      : null,
    verifiedAt: artisan.verificationStatus === "verified" ? artisan.verifiedAt || null : null,
  };
}
