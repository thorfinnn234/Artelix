import { useState } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, Check, Clock, ShieldCheck } from "lucide-react";
import { submitOnboarding } from "../services/artisanService";
import { VERIFICATION_STEPS, errorMessage, formatDate } from "../utils/verificationSteps";

const SHOWN_FOR = ["pending", "submitted", "rejected"];

function stepDetail(key, state) {
  if (key === "identity" && state.complete) return `Verified as ${state.verifiedName}`;
  if (key === "portfolio") {
    return state.count >= state.minimum
      ? `${state.count} photos added`
      : `${state.count} of ${state.minimum} photos added`;
  }
  if (key === "payout" && state.complete) return `${state.bankName} · ${state.accountNumberMasked}`;
  return "";
}

function StepRow({ meta, number, state }) {
  const label = state.needsChanges ? "Needs changes" : state.complete ? "Done" : "To do";
  const badge = state.needsChanges ? "badge-suspended" : state.complete ? "badge-active" : "badge-pending";
  const action = !state.editable ? "View" : state.needsChanges ? "Fix" : state.complete ? "Edit" : "Start";
  const marker = state.complete
    ? "bg-green-500 text-white"
    : state.needsChanges
      ? "bg-red-50 text-red-600 dark:bg-red-500/10 dark:text-red-400"
      : "bg-gray-100 text-gray-500 dark:bg-dark-border dark:text-gray-300";

  return (
    <li className="py-3 flex items-center gap-3">
      <span className={`w-8 h-8 rounded-full flex items-center justify-center text-sm font-bold shrink-0 ${marker}`} aria-hidden="true">
        {state.complete ? <Check size={16} /> : state.needsChanges ? "!" : number}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-gray-900 dark:text-gray-100">{meta.title}</p>
        <p className="text-xs text-gray-400 truncate">{stepDetail(meta.key, state) || meta.description}</p>
      </div>
      <span className={`${badge} hidden sm:inline-block shrink-0`}>{label}</span>
      <Link to={meta.to} className="text-sm font-semibold text-green-600 dark:text-green-400 hover:underline shrink-0"
            aria-label={`${action}: ${meta.title} (${label})`}>
        {action}
      </Link>
    </li>
  );
}

function Banner({ status, rejection, submittedAt }) {
  if (status === "submitted") {
    return (
      <div role="status" className="mb-4 flex items-start gap-3 rounded-lg border border-blue-200 dark:border-blue-500/30 bg-blue-50 dark:bg-blue-500/10 p-4 text-blue-800 dark:text-blue-200">
        <Clock size={20} className="mt-0.5 shrink-0" aria-hidden="true" />
        <div>
          <p className="text-sm font-bold">Your verification is under review.</p>
          <p className="text-sm mt-1">
            Submitted {formatDate(submittedAt)}. We'll notify you as soon as it's reviewed; you'll start receiving jobs once you're approved.
          </p>
        </div>
      </div>
    );
  }
  if (status === "rejected") {
    return (
      <div role="alert" className="mb-4 flex items-start gap-3 rounded-lg border border-red-200 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 p-4 text-red-800 dark:text-red-200">
        <AlertTriangle size={20} className="mt-0.5 shrink-0" aria-hidden="true" />
        {rejection ? (
          <div className="min-w-0">
            <p className="text-sm font-bold">Your verification needs changes.</p>
            <p className="text-sm mt-1 break-words whitespace-pre-line"><strong>Reason: </strong>{rejection.reason}</p>
            <p className="text-sm mt-1">Fix the steps marked “Needs changes” below, then resubmit.</p>
          </div>
        ) : (
          // Rejected before step-level reviews existed; the reason is in the appeal panel.
          <div className="min-w-0">
            <p className="text-sm font-bold">Your listing wasn't approved.</p>
            <p className="text-sm mt-1">Complete the checklist below and submit it for review to get verified.</p>
          </div>
        )}
      </div>
    );
  }
  return (
    <div role="status" className="mb-4 flex items-start gap-3 rounded-lg border border-amber-200 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 p-4 text-amber-800 dark:text-amber-200">
      <ShieldCheck size={20} className="mt-0.5 shrink-0" aria-hidden="true" />
      <div>
        <p className="text-sm font-bold">Complete verification to start receiving jobs.</p>
        <p className="text-sm mt-1">Finish the 3 steps below in any order. Your progress is saved as you go.</p>
      </div>
    </div>
  );
}

// Dashboard checklist for artisans who are not yet approved: progress, the three
// steps, and "Submit for review". Renders nothing once the artisan is approved.
export default function VerificationChecklist({ onboarding, loading, error, onRetry, onChange }) {
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");

  if (loading) {
    return (
      <div className="card mb-6" role="status">
        <div className="h-5 bg-gray-200 dark:bg-dark-border rounded w-1/3 mb-4 animate-pulse" />
        <div className="h-2 bg-gray-200 dark:bg-dark-border rounded-full mb-4 animate-pulse" />
        {[...Array(3)].map((_, i) => <div key={i} className="h-10 bg-gray-200 dark:bg-dark-border rounded mb-2 animate-pulse" />)}
        <span className="sr-only">Loading your verification checklist…</span>
      </div>
    );
  }
  if (error) {
    return (
      <div role="alert" className="booking-error">
        {error}{" "}
        <button type="button" onClick={onRetry} className="underline font-semibold">Try again</button>
      </div>
    );
  }
  if (!onboarding || !SHOWN_FOR.includes(onboarding.status)) return null;

  const { status, steps, completedCount, totalSteps, canSubmit, rejection, submittedAt } = onboarding;
  const percent = Math.round((completedCount / totalSteps) * 100);

  const submit = async () => {
    setSubmitting(true);
    setSubmitError("");
    try {
      const data = await submitOnboarding();
      onChange(data.onboarding);
    } catch (err) {
      setSubmitError(errorMessage(err, "We couldn't submit your verification. Try again."));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="mb-6" aria-labelledby="verification-title">
      <Banner status={status} rejection={rejection} submittedAt={submittedAt} />
      <div className="card">
        <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between mb-3">
          <h2 id="verification-title" className="font-heading font-semibold text-gray-900 dark:text-gray-100">
            Verification checklist
          </h2>
          <p className="text-sm font-semibold text-gray-700 dark:text-gray-300">{completedCount} of {totalSteps} complete</p>
        </div>
        <div
          role="progressbar"
          aria-label="Verification progress"
          aria-valuemin={0}
          aria-valuemax={totalSteps}
          aria-valuenow={completedCount}
          aria-valuetext={`${completedCount} of ${totalSteps} complete`}
          className="h-2 rounded-full bg-gray-100 dark:bg-dark-border overflow-hidden mb-2"
        >
          <div className="h-full bg-green-500 rounded-full transition-all duration-500 motion-reduce:transition-none" style={{ width: `${percent}%` }} />
        </div>

        <ol className="divide-y divide-gray-100 dark:divide-dark-border">
          {VERIFICATION_STEPS.map((meta, index) => (
            <StepRow key={meta.key} meta={meta} number={index + 1} state={steps[meta.key]} />
          ))}
        </ol>

        {status !== "submitted" && (
          <div className="mt-2 pt-4 border-t border-gray-100 dark:border-dark-border flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <p className="text-xs text-gray-400">
              {canSubmit
                ? "Everything's ready. Submit for review when you're happy with it."
                : rejection
                  ? "Update the steps marked “Needs changes”, then resubmit."
                  : `Complete all ${totalSteps} steps to submit for review.`}
              {" "}
              <Link to="/artisan/onboarding/profile" className="text-green-600 dark:text-green-400 font-semibold hover:underline">
                Edit basic profile
              </Link>
            </p>
            <button type="button" onClick={submit} disabled={!canSubmit || submitting}
                    className="btn-primary shrink-0 disabled:opacity-50 disabled:cursor-not-allowed">
              {submitting ? "Submitting…" : rejection ? "Resubmit for review" : "Submit for review"}
            </button>
          </div>
        )}
        {submitError && <p role="alert" className="booking-error mt-3 mb-0">{submitError}</p>}
      </div>
    </section>
  );
}
