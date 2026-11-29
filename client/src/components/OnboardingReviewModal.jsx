import { useEffect, useState } from "react";
import { CheckCircle2, X, XCircle } from "lucide-react";
import { approveOnboarding, getOnboardingReview, rejectOnboarding } from "../services/adminService";
import {
  STEP_TITLES,
  VERIFICATION_STEPS,
  errorMessage,
  formatDate,
  formatNigerianPhone,
  listingLocation,
  listingStatusBadge,
} from "../utils/verificationSteps";

// Same words in any order and case, e.g. "ADE BELLO" and "Bello Ade".
const nameKey = (name) => String(name || "").toUpperCase().split(/\s+/).filter(Boolean).sort().join(" ");

function Section({ title, complete, children }) {
  return (
    <section className="border border-gray-100 dark:border-dark-border rounded-lg p-4">
      <div className="flex items-center justify-between gap-3 mb-2">
        <h3 className="font-heading font-semibold text-sm text-gray-900 dark:text-gray-100">{title}</h3>
        {complete !== undefined && (
          complete
            ? <span className="badge-active inline-flex items-center gap-1"><CheckCircle2 size={12} aria-hidden="true" />Complete</span>
            : <span className="badge-suspended inline-flex items-center gap-1"><XCircle size={12} aria-hidden="true" />Missing</span>
        )}
      </div>
      {children}
    </section>
  );
}

function Field({ label, children }) {
  return (
    <div className="flex flex-col sm:flex-row sm:justify-between gap-0.5 sm:gap-3 py-1 text-sm">
      <span className="text-gray-400">{label}</span>
      <span className="text-gray-900 dark:text-gray-100 font-medium sm:text-right break-words">{children || "—"}</span>
    </div>
  );
}

function NameCheck({ label, name, against }) {
  if (!name || !against) return null;
  const matches = nameKey(name) === nameKey(against);
  return (
    <p className={`text-2xs mt-1 ${matches ? "text-green-600 dark:text-green-400" : "text-amber-600 dark:text-amber-400"}`}>
      {matches ? `Matches the ${label}.` : `Differs from the ${label} (${against}). Check before approving.`}
    </p>
  );
}

// Admin review of one artisan's verification: profile, ID result, portfolio
// and payout account, with approve or reject-with-reason.
export default function OnboardingReviewModal({ artisanId, onClose, onDecision }) {
  const [details, setDetails] = useState(null);
  const [loadError, setLoadError] = useState("");
  const [mode, setMode] = useState("review"); // "review" | "reject"
  const [reason, setReason] = useState("");
  const [steps, setSteps] = useState([]);
  const [saving, setSaving] = useState(false);
  const [actionError, setActionError] = useState("");

  useEffect(() => {
    let active = true;
    getOnboardingReview(artisanId)
      .then((data) => { if (active) setDetails(data); })
      .catch((err) => { if (active) setLoadError(errorMessage(err, "Unable to load this artisan.")); });
    return () => { active = false; };
  }, [artisanId]);

  useEffect(() => {
    const onKey = (event) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const toggleStep = (key) => {
    setSteps((current) => (current.includes(key) ? current.filter((step) => step !== key) : [...current, key]));
  };

  const act = async (decision) => {
    setSaving(true);
    setActionError("");
    try {
      if (decision === "approve") {
        await approveOnboarding(artisanId);
        onDecision(`${details.artisan.name} is approved and now visible to customers.`);
      } else {
        await rejectOnboarding(artisanId, reason.trim(), steps);
        onDecision(`${details.artisan.name} was asked to update: ${steps.map((step) => STEP_TITLES[step]).join(", ")}.`);
      }
    } catch (err) {
      setActionError(errorMessage(err, "That action could not be completed."));
      setSaving(false);
    }
  };

  const artisan = details?.artisan;
  const owner = details?.owner;
  const state = details?.onboarding;
  const reviewable = artisan?.status === "submitted";
  const rejectReady = reason.trim().length >= 5 && steps.length > 0;

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-start sm:items-center justify-center p-4 overflow-y-auto"
         onClick={(event) => event.target === event.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-labelledby="review-title"
           className="bg-white dark:bg-dark-surface w-full max-w-2xl rounded-xl p-5 sm:p-6 my-8">
        <div className="flex items-start justify-between gap-3 mb-4">
          <div className="min-w-0">
            <h2 id="review-title" className="font-heading font-bold text-lg text-gray-900 dark:text-gray-100 truncate">
              {artisan ? artisan.name : "Artisan review"}
            </h2>
            {artisan && (
              <p className="text-xs text-gray-400 mt-0.5">
                {artisan.category} · {listingLocation(artisan)}
                {state?.submittedAt ? ` · submitted ${formatDate(state.submittedAt)}` : ""}
              </p>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {artisan && <span className={`${listingStatusBadge(artisan.status)} capitalize`}>{artisan.status}</span>}
            <button type="button" onClick={onClose} aria-label="Close" className="p-1.5 rounded-md text-gray-400 hover:bg-gray-100 dark:hover:bg-dark-card">
              <X size={18} />
            </button>
          </div>
        </div>

        {loadError ? (
          <p role="alert" className="booking-error">{loadError}</p>
        ) : !details ? (
          <div role="status" className="flex flex-col gap-3">
            {[...Array(4)].map((_, i) => <div key={i} className="h-16 bg-gray-100 dark:bg-dark-card rounded-lg animate-pulse" />)}
            <span className="sr-only">Loading artisan details…</span>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <Section title="Profile">
              <Field label="Full name">{owner?.fullName}</Field>
              <Field label="Phone">{formatNigerianPhone(owner?.phone || artisan.phone)}{owner?.phoneVerified ? " (verified)" : ""}</Field>
              <Field label="Trade">{artisan.category}</Field>
              <Field label="State">{artisan.state === "FCT" ? "FCT (Abuja)" : artisan.state}</Field>
              <Field label="Local government area">{artisan.lga}</Field>
              <Field label="Service areas">{artisan.serviceAreas.join(", ")}</Field>
              <Field label="Joined">{formatDate(owner?.createdAt || artisan.createdAt)}</Field>
              {artisan.bio && <p className="text-sm text-gray-600 dark:text-gray-300 mt-2 whitespace-pre-line break-words">{artisan.bio}</p>}
            </Section>

            <Section title="ID verification" complete={state.steps.identity.complete}>
              {state.steps.identity.verifiedAt ? (
                <>
                  <Field label="Name on NIN record">{state.steps.identity.verifiedName}</Field>
                  <NameCheck label="profile name" name={state.steps.identity.verifiedName} against={owner?.fullName} />
                  <Field label="Verified">{formatDate(state.steps.identity.verifiedAt)}</Field>
                </>
              ) : (
                <p className="text-sm text-gray-400">Not verified yet.</p>
              )}
            </Section>

            <Section title={`Portfolio (${state.steps.portfolio.count} photo${state.steps.portfolio.count === 1 ? "" : "s"})`} complete={state.steps.portfolio.complete}>
              {state.steps.portfolio.items.length ? (
                <ul className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                  {state.steps.portfolio.items.map((item) => (
                    <li key={item._id}>
                      <a href={item.imageUrl} target="_blank" rel="noreferrer" title={item.title}
                         className="block rounded-md overflow-hidden focus:outline-none focus:ring-2 focus:ring-green-500">
                        <img src={item.imageUrl} alt={item.title} className="w-full h-20 object-cover bg-gray-100 dark:bg-dark-card" />
                      </a>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-gray-400">No photos uploaded.</p>
              )}
            </Section>

            <Section title="Payout account" complete={state.steps.payout.complete}>
              {state.steps.payout.verifiedAt ? (
                <>
                  <Field label="Bank">{state.steps.payout.bankName}</Field>
                  <Field label="Account number">{state.steps.payout.accountNumberMasked}</Field>
                  <Field label="Account name">{state.steps.payout.accountName}</Field>
                  <NameCheck label="name on the NIN record" name={state.steps.payout.accountName} against={state.steps.identity.verifiedName} />
                </>
              ) : (
                <p className="text-sm text-gray-400">No account added.</p>
              )}
            </Section>

            {details.history.length > 0 && (
              <Section title="History">
                <ol className="flex flex-col gap-1.5 text-xs text-gray-500 dark:text-gray-400">
                  {details.history.map((event, index) => (
                    <li key={index}>
                      <span className="capitalize font-semibold text-gray-700 dark:text-gray-200">{event.action}</span>
                      {" "}{formatDate(event.at)}{event.by && event.action !== "submitted" ? ` by ${event.by}` : ""}
                      {event.reason && <span className="block break-words">“{event.reason}” ({event.steps.map((step) => STEP_TITLES[step]).join(", ")})</span>}
                    </li>
                  ))}
                </ol>
              </Section>
            )}

            {actionError && <p role="alert" className="booking-error mb-0">{actionError}</p>}

            {!reviewable ? (
              <p className="text-sm text-gray-400">This artisan isn't waiting for review (status: {artisan.status}).</p>
            ) : mode === "reject" ? (
              <div className="border border-red-200 dark:border-red-500/30 rounded-lg p-4">
                <fieldset>
                  <legend className="text-sm font-semibold text-gray-900 dark:text-gray-100">Which steps need changes?</legend>
                  <div className="flex flex-wrap gap-x-5 gap-y-2 mt-2">
                    {VERIFICATION_STEPS.map((step) => (
                      <label key={step.key} className="flex items-center gap-2 text-sm cursor-pointer">
                        <input type="checkbox" checked={steps.includes(step.key)} onChange={() => toggleStep(step.key)} className="w-4 h-4 accent-red-500" />
                        {step.short}
                      </label>
                    ))}
                  </div>
                </fieldset>
                <label htmlFor="reject-reason" className="block text-sm font-semibold text-gray-900 dark:text-gray-100 mt-4">
                  Reason for the artisan
                </label>
                <textarea id="reject-reason" value={reason} onChange={(e) => setReason(e.target.value)} rows={3} maxLength={1000}
                          placeholder="e.g. The photos are too dark to see the finished work. Please add clearer ones."
                          className="input mt-1 resize-none" />
                <p className="text-2xs text-gray-400 mt-1">The artisan sees this on their dashboard and can update only the steps you pick.</p>
                <div className="flex flex-col sm:flex-row gap-3 mt-4">
                  <button type="button" onClick={() => { setMode("review"); setActionError(""); }} className="btn-outline flex-1">Back</button>
                  <button type="button" onClick={() => act("reject")} disabled={saving || !rejectReady}
                          className="flex-1 py-2.5 rounded-md text-sm font-semibold text-white bg-red-500 hover:bg-red-600 disabled:opacity-60 transition-colors">
                    {saving ? "Rejecting…" : "Reject and notify artisan"}
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-col sm:flex-row gap-3">
                <button type="button" onClick={() => { setMode("reject"); setActionError(""); }}
                        className="btn-outline flex-1 text-red-500 border-red-200 hover:bg-red-50 dark:hover:bg-red-500/10">
                  Reject…
                </button>
                <button type="button" onClick={() => act("approve")} disabled={saving} className="btn-primary flex-1 disabled:opacity-60">
                  {saving ? "Approving…" : "Approve and verify"}
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
