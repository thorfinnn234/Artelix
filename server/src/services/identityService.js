import { resolveProvider } from "./providerConfig.js";

// Identity checks. Every provider implements:
//   verifyNin(nin, selfie, { fullName }) -> { verified, fullName, reason }
//     nin       11-digit National Identification Number, used for this call only
//     selfie    { buffer, mimetype } live photo, matched against the NIN photo
//     fullName  the name on the artisan's profile (optional hint)
//   verified    true when the NIN exists and the selfie matches its holder
//   fullName    the name on the NIN record
//   reason      artisan-facing explanation when verified is false
// Callers store only the outcome; the NIN and selfie are never saved or logged.
// Choose the provider with IDENTITY_PROVIDER ("mock" for local development).

// Development only: every NIN verifies, except ones starting with 000 (to try
// the failure path). The "verified" name is the artisan's profile name.
const mockProvider = {
  // TODO: integrate Dojah NIN + liveness
  async verifyNin(nin, _selfie, { fullName = "" } = {}) {
    if (nin.startsWith("000")) {
      return { verified: false, reason: "No identity record was found for this NIN. Check the number and try again." };
    }
    return { verified: true, fullName: fullName.trim().toUpperCase() || "MOCK VERIFIED NAME" };
  },
};

const providers = { mock: mockProvider };

const provider = () => resolveProvider("Identity verification", "IDENTITY_PROVIDER", providers);

const identityService = {
  async verifyNin(nin, selfie, options = {}) {
    return provider().verifyNin(nin, selfie, options);
  },
};

export default identityService;
