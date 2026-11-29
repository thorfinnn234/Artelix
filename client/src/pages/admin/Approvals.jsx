import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import AdminLayout from "../../layouts/AdminLayout";
import OnboardingReviewModal from "../../components/OnboardingReviewModal";
import { getOnboardingQueue } from "../../services/adminService";
import { errorMessage, formatDate, formatNigerianPhone, listingLocation } from "../../utils/verificationSteps";

// Review queue: artisans who submitted their verification, oldest first.
export default function AdminApprovals() {
  const [params, setParams] = useSearchParams();
  const [page, setPage] = useState(1);
  const [data, setData] = useState({ items: [], total: 0, totalPages: 1 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const reviewId = params.get("review");

  const load = useCallback(async () => {
    try {
      const result = await getOnboardingQueue({ status: "submitted", page, limit: 12 });
      setData(result);
      setError("");
    } catch (err) {
      setError(errorMessage(err, "Unable to load submissions."));
    } finally {
      setLoading(false);
    }
  }, [page]);

  useEffect(() => {
    load();
  }, [load]);

  const refresh = () => {
    setLoading(true);
    setError("");
    load();
  };
  const goToPage = (next) => {
    setLoading(true);
    setPage(next);
  };
  const closeReview = useCallback(() => setParams({}), [setParams]);
  const decided = (message) => {
    setNotice(message);
    closeReview();
    refresh();
  };

  return (
    <AdminLayout pendingCount={data.total}>
      <div className="mb-6">
        <h1 className="page-title">Verification reviews</h1>
        <p className="text-gray-500 dark:text-gray-400 text-sm mt-1">
          {loading ? "Loading…" : `${data.total} artisan${data.total === 1 ? "" : "s"} waiting for review.`}
          {" "}Approving makes the artisan visible to customers with a Verified badge.
        </p>
      </div>

      {notice && (
        <p role="status" className="mb-4 rounded-md bg-green-50 dark:bg-green-500/10 px-4 py-3 text-sm text-green-700 dark:text-green-400">
          {notice}
        </p>
      )}
      {error && (
        <p role="alert" className="booking-error">
          {error} <button type="button" className="underline font-semibold" onClick={refresh}>Try again</button>
        </p>
      )}

      {loading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4" role="status">
          {[...Array(6)].map((_, i) => (
            <div key={i} className="card">
              <div className="h-12 bg-gray-200 dark:bg-dark-border rounded mb-3 animate-pulse" />
              <div className="h-4 bg-gray-200 dark:bg-dark-border rounded mb-2 w-2/3 animate-pulse" />
              <div className="h-4 bg-gray-200 dark:bg-dark-border rounded w-1/2 animate-pulse" />
            </div>
          ))}
          <span className="sr-only">Loading submissions…</span>
        </div>
      ) : !error && data.items.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-20 text-center">
          <div className="w-16 h-16 rounded-2xl bg-green-50 dark:bg-green-500/10 flex items-center justify-center mb-4 text-3xl">✅</div>
          <h2 className="font-heading font-semibold text-gray-900 dark:text-gray-100 mb-1">All caught up!</h2>
          <p className="text-gray-400 text-sm">No artisans are waiting for review.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {data.items.map((item) => (
            <article key={item._id} className="card border-blue-200 dark:border-blue-500/20">
              <div className="flex items-center gap-3 mb-4">
                <div className="w-12 h-12 rounded-xl bg-green-50 dark:bg-green-500/10 flex items-center justify-center shrink-0">
                  <span className="font-bold text-lg text-green-500">{item.name?.charAt(0).toUpperCase()}</span>
                </div>
                <div className="flex-1 min-w-0">
                  <h2 className="font-heading font-semibold text-gray-900 dark:text-gray-100 truncate">{item.name}</h2>
                  <span className="badge-submitted">Submitted {formatDate(item.submittedAt)}</span>
                </div>
              </div>
              <dl className="flex flex-col gap-1.5 mb-4 text-xs text-gray-500">
                <div className="flex gap-2"><dt className="sr-only">Trade</dt><dd>🏷️ {item.category}</dd></div>
                <div className="flex gap-2"><dt className="sr-only">Location</dt><dd className="truncate">📍 {listingLocation(item)}</dd></div>
                <div className="flex gap-2"><dt className="sr-only">Phone</dt><dd>📞 {formatNigerianPhone(item.phone)}</dd></div>
                <div className="flex gap-2"><dt className="sr-only">Portfolio</dt><dd>🖼️ {item.portfolioCount} portfolio photo{item.portfolioCount === 1 ? "" : "s"}</dd></div>
              </dl>
              <button type="button" onClick={() => { setNotice(""); setParams({ review: item._id }); }} className="btn-primary w-full text-xs py-2.5">
                Review details
              </button>
            </article>
          ))}
        </div>
      )}

      {data.totalPages > 1 && (
        <div className="flex items-center justify-between mt-4">
          <button type="button" className="btn-outline text-sm" disabled={page <= 1} onClick={() => goToPage(page - 1)}>← Prev</button>
          <span className="text-sm text-gray-500">Page {page} of {data.totalPages}</span>
          <button type="button" className="btn-outline text-sm" disabled={page >= data.totalPages} onClick={() => goToPage(page + 1)}>Next →</button>
        </div>
      )}

      {reviewId && (
        <OnboardingReviewModal key={reviewId} artisanId={reviewId} onClose={closeReview} onDecision={decided} />
      )}
    </AdminLayout>
  );
}
