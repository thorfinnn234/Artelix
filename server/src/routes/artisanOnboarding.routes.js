import { Router } from "express";
import { auth } from "../middleware/auth.js";
import { requireRole } from "../middleware/requireRole.js";
import { uploadPortfolio, uploadSelfie } from "../services/verificationUploads.js";
import {
  addPortfolioPhotos,
  adminGetOnboarding,
  adminListOnboarding,
  approveOnboarding,
  getMyOnboarding,
  getOnboardingOptions,
  listPayoutBanks,
  previewPayoutAccount,
  rejectOnboarding,
  removePortfolioPhoto,
  saveOnboardingProfile,
  savePayoutAccount,
  submitForReview,
  verifyIdentity,
} from "../controllers/artisanOnboarding.controller.js";

// Mounted at /api/artisan before the main artisan router, whose /:id routes
// would otherwise capture these paths.
const router = Router();

router.get("/onboarding/options", auth, requireRole("artisan", "admin"), getOnboardingOptions);
router.get("/onboarding/banks", auth, requireRole("artisan", "admin"), listPayoutBanks);

// Artisan verification checklist
router.get("/me/onboarding", auth, requireRole("artisan"), getMyOnboarding);
router.put("/me/onboarding/profile", auth, requireRole("artisan"), saveOnboardingProfile);
router.post("/me/onboarding/identity", auth, requireRole("artisan"), uploadSelfie, verifyIdentity);
router.post("/me/onboarding/portfolio", auth, requireRole("artisan"), uploadPortfolio, addPortfolioPhotos);
router.delete("/me/onboarding/portfolio/:workId", auth, requireRole("artisan"), removePortfolioPhoto);
router.post("/me/onboarding/payout/resolve", auth, requireRole("artisan"), previewPayoutAccount);
router.put("/me/onboarding/payout", auth, requireRole("artisan"), savePayoutAccount);
router.post("/me/onboarding/submit", auth, requireRole("artisan"), submitForReview);

// Admin review
router.get("/admin/onboarding", auth, requireRole("admin"), adminListOnboarding);
router.get("/admin/onboarding/:id", auth, requireRole("admin"), adminGetOnboarding);
router.patch("/admin/onboarding/:id/approve", auth, requireRole("admin"), approveOnboarding);
router.patch("/admin/onboarding/:id/reject", auth, requireRole("admin"), rejectOnboarding);

export default router;
