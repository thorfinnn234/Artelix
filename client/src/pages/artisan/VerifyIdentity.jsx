import { useState } from "react";
import { Link } from "react-router-dom";
import { Camera, CheckCircle2 } from "lucide-react";
import VerificationStepShell from "../../components/VerificationStepShell";
import useOnboarding from "../../hooks/useOnboarding";
import useObjectUrls from "../../hooks/useObjectUrls";
import { verifyIdentity } from "../../services/artisanService";
import { ACCEPT_IMAGES, errorMessage, formatDate, imageProblem } from "../../utils/verificationSteps";

const labelClass = "text-xs font-semibold text-gray-600 dark:text-gray-400 mb-1.5 block";

export default function VerifyIdentity() {
  const { onboarding, setOnboarding, loading, error, reload } = useOnboarding();
  const previews = useObjectUrls();
  const [nin, setNin] = useState("");
  const [selfie, setSelfie] = useState(null); // { file, url }
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");
  const [success, setSuccess] = useState("");
  const [redo, setRedo] = useState(false);

  const identity = onboarding?.steps?.identity;
  const showForm = identity?.editable && (!identity.complete || redo || identity.needsChanges);

  const chooseSelfie = (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const problem = imageProblem(file);
    if (problem) {
      setFormError(problem);
      return;
    }
    if (selfie) previews.revoke(selfie.url);
    setSelfie({ file, url: previews.create(file) });
    setFormError("");
  };

  const submit = async (event) => {
    event.preventDefault();
    if (nin.length !== 11) return setFormError("Your NIN must be exactly 11 digits.");
    if (!selfie) return setFormError("Add a selfie to continue.");
    setSaving(true);
    setFormError("");
    setSuccess("");
    const form = new FormData();
    form.set("nin", nin);
    form.append("selfie", selfie.file);
    try {
      const data = await verifyIdentity(form);
      setOnboarding(data.onboarding);
      setNin("");
      previews.revoke(selfie.url);
      setSelfie(null);
      setRedo(false);
      setSuccess("Your identity is verified.");
    } catch (err) {
      setFormError(errorMessage(err, "We couldn't verify your identity. Try again."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <VerificationStepShell
      step="identity"
      title="Verify your identity"
      description="Customers book with more confidence when they know who's coming. This check happens once."
      onboarding={onboarding}
      loading={loading}
      error={error}
      onRetry={reload}
    >
      {success && (
        <div role="status" className="mb-4 rounded-md bg-green-50 dark:bg-green-500/10 px-4 py-3 text-sm text-green-700 dark:text-green-400">
          {success} <Link to="/artisan/dashboard" className="font-semibold underline">Back to your checklist</Link>
        </div>
      )}

      {identity?.complete && !showForm && (
        <div className="card flex items-start gap-3">
          <CheckCircle2 size={22} className="text-green-500 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <p className="font-semibold text-gray-900 dark:text-gray-100">Identity verified</p>
            <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">
              Verified as <strong>{identity.verifiedName}</strong> on {formatDate(identity.verifiedAt)}.
            </p>
            {identity.editable && (
              <button type="button" onClick={() => setRedo(true)} className="btn-outline text-sm mt-3">Verify again</button>
            )}
          </div>
        </div>
      )}

      {!identity?.complete && !identity?.editable && (
        <div className="card text-sm text-gray-500 dark:text-gray-400">Your identity hasn't been verified yet.</div>
      )}

      {showForm && (
        <form onSubmit={submit} className="card flex flex-col gap-5" noValidate>
          {formError && (
            <div role="alert" className="bg-red-50 dark:bg-red-500/10 text-red-600 dark:text-red-400 text-sm px-4 py-3 rounded-md">
              {formError}
            </div>
          )}

          <div>
            <label htmlFor="nin" className={labelClass}>National Identification Number (NIN)</label>
            <input
              id="nin"
              inputMode="numeric"
              autoComplete="off"
              maxLength={11}
              value={nin}
              onChange={(e) => { setNin(e.target.value.replace(/\D/g, "").slice(0, 11)); setFormError(""); }}
              placeholder="11 digits"
              aria-describedby="nin-help"
              className="input tracking-widest"
            />
            <p id="nin-help" className="text-2xs text-gray-400 mt-1">
              Don't know it? Dial *346# from the phone number linked to your NIN. We check it once and don't keep it;
              we only store whether it was verified.
            </p>
          </div>

          <div>
            <span className={labelClass}>Selfie</span>
            <label className="flex flex-col items-center justify-center gap-2 border-2 border-dashed border-gray-200 dark:border-dark-border rounded-lg p-4 text-center cursor-pointer hover:border-green-500 transition-colors">
              {selfie ? (
                <img src={selfie.url} alt="Your selfie" className="w-40 h-40 object-cover rounded-full" />
              ) : (
                <>
                  <Camera size={28} className="text-gray-300" aria-hidden="true" />
                  <span className="text-sm text-gray-500 dark:text-gray-400">Take a selfie or upload a clear photo of your face</span>
                </>
              )}
              <span className="text-2xs text-green-600 dark:text-green-400 font-semibold">{selfie ? "Retake" : "Choose photo"}</span>
              <input type="file" accept={ACCEPT_IMAGES} capture="user" onChange={chooseSelfie} className="sr-only" />
            </label>
            <p className="text-2xs text-gray-400 mt-1">Face the camera in good light, without sunglasses or a hat. JPEG, PNG or WebP, up to 5 MB.</p>
          </div>

          <div className="flex flex-col sm:flex-row gap-3">
            {identity?.complete && (
              <button type="button" onClick={() => setRedo(false)} className="btn-outline flex-1">Cancel</button>
            )}
            <button type="submit" disabled={saving} className="btn-primary flex-1 disabled:opacity-60 disabled:cursor-not-allowed">
              {saving ? "Verifying…" : "Verify my identity"}
            </button>
          </div>
        </form>
      )}
    </VerificationStepShell>
  );
}
