// Shared copy and helpers for artisan sign-up and the verification checklist.

export const VERIFICATION_STEPS = [
  {
    key: "identity",
    title: "Verify your identity",
    short: "ID verification",
    description: "Your 11-digit NIN and a quick selfie.",
    to: "/artisan/verification/identity",
  },
  {
    key: "portfolio",
    title: "Show your past work",
    short: "Portfolio",
    description: "At least 3 photos of jobs you've done.",
    to: "/artisan/verification/portfolio",
  },
  {
    key: "payout",
    title: "Add a payout account",
    short: "Payout account",
    description: "The bank account you'll be paid into.",
    to: "/artisan/verification/payout",
  },
];

export const STEP_TITLES = Object.fromEntries(VERIFICATION_STEPS.map((step) => [step.key, step.short]));

export const ACCEPTED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
export const ACCEPT_IMAGES = ACCEPTED_IMAGE_TYPES.join(",");
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

// A message explaining why a chosen file can't be uploaded, or "".
export function imageProblem(file) {
  if (!ACCEPTED_IMAGE_TYPES.includes(file.type)) return `"${file.name}" isn't a JPEG, PNG or WebP photo.`;
  if (file.size > MAX_IMAGE_BYTES) return `"${file.name}" is larger than 5 MB.`;
  return "";
}

// What people type after the +234 prefix (803..., 0803..., with spaces) as the
// 10-digit national number, or "" when it isn't a Nigerian mobile number.
export function nationalMobileNumber(value) {
  const digits = String(value || "").replace(/\D/g, "");
  const local = digits.startsWith("234") ? digits.slice(3) : digits;
  const national = local.startsWith("0") ? local.slice(1) : local;
  return /^[789][01]\d{8}$/.test(national) ? national : "";
}

// "+2348031234567" -> "+234 803 123 4567"
export function formatNigerianPhone(phone) {
  const match = String(phone || "").match(/^\+234(\d{3})(\d{3})(\d{4})$/);
  return match ? `+234 ${match[1]} ${match[2]} ${match[3]}` : String(phone || "");
}

// "Ikeja, Lagos" from a listing's LGA and state, falling back to its service
// areas or address for listings created before states were collected.
export function listingLocation(artisan) {
  const place = [artisan?.lga, artisan?.state].filter(Boolean).join(", ");
  return place || (artisan?.serviceAreas || []).join(", ") || artisan?.address || "";
}

// Badge class for an artisan listing status.
export function listingStatusBadge(status) {
  if (status === "approved") return "badge-active";
  if (status === "pending") return "badge-pending";
  if (status === "submitted") return "badge-submitted";
  return "badge-suspended";
}

export function formatDate(value) {
  return value
    ? new Date(value).toLocaleDateString("en-NG", { day: "numeric", month: "short", year: "numeric" })
    : "";
}

export function errorMessage(err, fallback) {
  return err?.response?.data?.message || fallback;
}
