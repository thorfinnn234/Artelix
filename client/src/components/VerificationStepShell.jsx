import { Link, Navigate } from "react-router-dom";
import { Lock } from "lucide-react";
import ArtisanLayout from "../layouts/ArtisanLayout";

function lockedMessage(status) {
  if (status === "submitted") return "Your verification is under review, so this step can't be changed right now.";
  if (status === "approved") return "Your listing is approved, so there's nothing to change here.";
  if (status === "rejected") return "This step was accepted in your last review. Only the steps marked “Needs changes” can be updated.";
  if (status === "suspended") return "Your listing is suspended, so this step can't be changed. Contact support for help.";
  return "This step can't be changed right now.";
}

// Page frame shared by the three verification steps: back link, heading, and
// the loading, error, locked and "changes requested" states.
export default function VerificationStepShell({ step, title, description, onboarding, loading, error, onRetry, children }) {
  if (onboarding && !onboarding.profileComplete) return <Navigate to="/artisan/onboarding/profile" replace />;
  const state = onboarding?.steps?.[step];

  return (
    <ArtisanLayout>
      <div className="max-w-2xl mx-auto">
        <Link to="/artisan/dashboard" className="text-sm font-semibold text-green-600 dark:text-green-400 hover:underline">
          ← Back to dashboard
        </Link>
        <div className="mt-3 mb-6">
          <h1 className="page-title">{title}</h1>
          <p className="text-gray-500 dark:text-gray-400 text-sm mt-1">{description}</p>
        </div>

        {loading ? (
          <div className="card" role="status">
            <div className="h-5 bg-gray-200 dark:bg-dark-border rounded w-1/3 mb-4 animate-pulse" />
            <div className="h-10 bg-gray-200 dark:bg-dark-border rounded mb-3 animate-pulse" />
            <div className="h-10 bg-gray-200 dark:bg-dark-border rounded w-2/3 animate-pulse" />
            <span className="sr-only">Loading…</span>
          </div>
        ) : error ? (
          <div role="alert" className="booking-error">
            {error}{" "}
            <button type="button" onClick={onRetry} className="underline font-semibold">Try again</button>
          </div>
        ) : (
          <>
            {state?.needsChanges && onboarding.rejection && (
              <div role="alert" className="mb-4 rounded-lg border border-red-200 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 p-4 text-sm text-red-800 dark:text-red-200">
                <p className="font-semibold">Changes requested by Artelix</p>
                <p className="mt-1 break-words whitespace-pre-line">{onboarding.rejection.reason}</p>
              </div>
            )}
            {state && !state.editable && (
              <div className="mb-4 flex items-start gap-2 rounded-lg bg-gray-100 dark:bg-dark-card p-3 text-sm text-gray-600 dark:text-gray-300">
                <Lock size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
                <p>{lockedMessage(onboarding.status)}</p>
              </div>
            )}
            {children}
          </>
        )}
      </div>
    </ArtisanLayout>
  );
}
