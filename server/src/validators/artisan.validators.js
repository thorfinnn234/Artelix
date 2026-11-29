import { z } from "zod";
import { httpError } from "../utils/httpError.js";
import { isLgaInState, isNigerianState } from "../utils/nigeriaLocations.js";

// Trades offered at artisan sign-up. The labels match the values existing
// listings already use, so category filters match old and new artisans alike.
export const ARTISAN_TRADES = [
  "Plumber",
  "Electrician",
  "Carpenter",
  "Tailor",
  "AC Repair",
  "Painter",
  "Mechanic",
  "Other",
];

export const MIN_PORTFOLIO_PHOTOS = 3;
export const MAX_PORTFOLIO_PHOTOS = 12;
export const MAX_PORTFOLIO_UPLOAD = 10; // photos per request
export const MAX_PHOTO_BYTES = 5 * 1024 * 1024;

export const NIN_PATTERN = /^\d{11}$/;
export const ACCOUNT_NUMBER_PATTERN = /^\d{10}$/; // NUBAN
export const OTP_CODE_PATTERN = /^\d{6}$/;

// Letters (including accented and Yoruba/Igbo/Hausa characters), spaces,
// hyphens, apostrophes and full stops; must start with a letter.
const NAME_PATTERN = /^[\p{L}\p{M}][\p{L}\p{M}' .-]*$/u;
const collapseSpaces = (value) => value.replace(/\s+/g, " ");
const text = (schema) => z.preprocess((value) => (value == null ? "" : value), schema);

export const onboardingProfileSchema = z.object({
  fullName: text(
    z.string()
      .trim()
      .min(3, "Enter your full name.")
      .max(80, "Your name must be 80 characters or fewer.")
      .regex(NAME_PATTERN, "Use only letters, spaces, hyphens or apostrophes in your name.")
      .refine((value) => value.split(/\s+/).length >= 2, "Enter your first and last name.")
      .transform(collapseSpaces),
  ),
  trade: text(z.string().trim().min(1, "Choose your trade.")),
  state: text(z.string().trim().min(1, "Choose your state.")),
  lga: text(z.string().trim().min(1, "Choose your local government area.")),
  bio: text(
    z.string()
      .trim()
      .max(300, "Keep your bio to 300 characters or fewer.")
      .transform(collapseSpaces),
  ),
});

export function parseOnboardingProfile(body) {
  const parsed = onboardingProfileSchema.safeParse(body ?? {});
  if (!parsed.success) {
    throw httpError(parsed.error.issues[0]?.message || "Check your details and try again.");
  }
  const { state, lga } = parsed.data;
  if (!isNigerianState(state)) throw httpError("Choose your state from the list.");
  if (!isLgaInState(state, lga)) throw httpError("Choose a local government area in the state you picked.");
  return parsed.data;
}
