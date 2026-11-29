import { useState } from "react";
import { Link } from "react-router-dom";
import { ImagePlus, Trash2, X } from "lucide-react";
import VerificationStepShell from "../../components/VerificationStepShell";
import useOnboarding from "../../hooks/useOnboarding";
import useObjectUrls from "../../hooks/useObjectUrls";
import { deletePortfolioPhoto, uploadPortfolioPhotos } from "../../services/artisanService";
import { ACCEPT_IMAGES, errorMessage, imageProblem } from "../../utils/verificationSteps";

const PER_UPLOAD = 10;

export default function VerifyPortfolio() {
  const { onboarding, setOnboarding, loading, error, reload } = useOnboarding();
  const previews = useObjectUrls();
  const [selected, setSelected] = useState([]); // [{ id, file, url, caption }]
  const [uploading, setUploading] = useState(false);
  const [removingId, setRemovingId] = useState("");
  const [formError, setFormError] = useState("");
  const [success, setSuccess] = useState("");

  const portfolio = onboarding?.steps?.portfolio;
  const items = portfolio?.items || [];
  const room = portfolio ? Math.max(portfolio.maximum - portfolio.count - selected.length, 0) : 0;
  const stillNeeded = portfolio ? Math.max(portfolio.minimum - portfolio.count, 0) : 0;

  const choose = (event) => {
    const files = [...(event.target.files || [])];
    event.target.value = "";
    if (!files.length) return;
    const problems = files.map(imageProblem).filter(Boolean);
    const valid = files.filter((file) => !imageProblem(file));
    const limit = Math.min(room, PER_UPLOAD - selected.length);
    const accepted = valid.slice(0, Math.max(limit, 0));
    if (valid.length > accepted.length) {
      problems.push(limit > 0
        ? `Only ${limit} more photo${limit === 1 ? "" : "s"} can be added right now.`
        : "You can't add more photos right now. Upload or remove some first.");
    }
    setFormError(problems.join(" "));
    setSuccess("");
    const entries = accepted.map((file) => ({
      id: `${file.name}-${file.size}-${file.lastModified}-${Math.random()}`,
      file,
      url: previews.create(file),
      caption: "",
    }));
    setSelected((current) => [...current, ...entries]);
  };

  const unselect = (id) => {
    const item = selected.find((entry) => entry.id === id);
    if (item) previews.revoke(item.url);
    setSelected((current) => current.filter((entry) => entry.id !== id));
  };

  const setCaption = (id, caption) => {
    setSelected((current) => current.map((entry) => (entry.id === id ? { ...entry, caption } : entry)));
  };

  const upload = async () => {
    if (!selected.length) return;
    setUploading(true);
    setFormError("");
    setSuccess("");
    const form = new FormData();
    selected.forEach((entry) => form.append("photos", entry.file));
    form.set("captions", JSON.stringify(selected.map((entry) => entry.caption.trim())));
    try {
      const data = await uploadPortfolioPhotos(form);
      setOnboarding(data.onboarding);
      selected.forEach((entry) => previews.revoke(entry.url));
      setSelected([]);
      setSuccess(data.message || "Photos added.");
    } catch (err) {
      setFormError(errorMessage(err, "We couldn't upload your photos. Try again."));
    } finally {
      setUploading(false);
    }
  };

  const remove = async (workId) => {
    if (!window.confirm("Remove this photo? It will also be removed from your Previous Works.")) return;
    setRemovingId(workId);
    setFormError("");
    setSuccess("");
    try {
      const data = await deletePortfolioPhoto(workId);
      setOnboarding(data.onboarding);
      setSuccess("Photo removed.");
    } catch (err) {
      setFormError(errorMessage(err, "We couldn't remove that photo. Try again."));
    } finally {
      setRemovingId("");
    }
  };

  return (
    <VerificationStepShell
      step="portfolio"
      title="Show your past work"
      description="Add at least 3 clear photos of jobs you've done. Once you're approved, they appear on your public profile."
      onboarding={onboarding}
      loading={loading}
      error={error}
      onRetry={reload}
    >
      {portfolio && (
        <>
          <div className="card mb-4">
            <div className="flex items-center justify-between gap-3 mb-2">
              <p className="text-sm font-semibold text-gray-900 dark:text-gray-100">
                {portfolio.count} of {portfolio.minimum} required photos
              </p>
              {portfolio.complete && <span className="badge-active">Done</span>}
            </div>
            <div className="h-2 rounded-full bg-gray-100 dark:bg-dark-border overflow-hidden" aria-hidden="true">
              <div className="h-full bg-green-500 rounded-full transition-all duration-500 motion-reduce:transition-none"
                   style={{ width: `${Math.min(portfolio.count / portfolio.minimum, 1) * 100}%` }} />
            </div>
            <p className="text-2xs text-gray-400 mt-2">
              {stillNeeded > 0
                ? `Add ${stillNeeded} more to complete this step.`
                : portfolio.needsChanges
                  ? "Replace or add photos to address the feedback above."
                  : "This step is complete. You can add more photos later from Previous Works."}
            </p>
          </div>

          {formError && <div role="alert" className="booking-error">{formError}</div>}
          {success && (
            <div role="status" className="mb-4 rounded-md bg-green-50 dark:bg-green-500/10 px-4 py-3 text-sm text-green-700 dark:text-green-400">
              {success} {portfolio.complete && <Link to="/artisan/dashboard" className="font-semibold underline">Back to your checklist</Link>}
            </div>
          )}

          {items.length === 0 ? (
            <div className="card text-center py-10 mb-4">
              <ImagePlus size={32} className="mx-auto text-gray-300 mb-2" aria-hidden="true" />
              <p className="font-semibold text-gray-900 dark:text-gray-100">No photos yet</p>
              <p className="text-sm text-gray-400 mt-1">Photos of finished jobs work best: a fitted sink, a rewired panel, a sewn outfit.</p>
            </div>
          ) : (
            <ul className="grid grid-cols-2 sm:grid-cols-3 gap-3 mb-4" aria-label="Your portfolio photos">
              {items.map((item) => (
                <li key={item._id} className="card p-2">
                  <img src={item.imageUrl} alt={item.title} className="w-full h-28 object-cover rounded-md bg-green-50 dark:bg-green-500/10" />
                  <div className="flex items-center justify-between gap-2 mt-2">
                    <p className="text-xs text-gray-500 dark:text-gray-400 truncate">{item.title}</p>
                    {portfolio.editable && (
                      <button type="button" onClick={() => remove(item._id)} disabled={removingId === item._id}
                              aria-label={`Remove photo: ${item.title}`}
                              className="p-1 rounded text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10 disabled:opacity-40 shrink-0">
                        <Trash2 size={14} />
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}

          {portfolio.editable && (
            <div className="card">
              <h2 className="font-heading font-semibold text-gray-900 dark:text-gray-100 mb-3">Add photos</h2>
              {selected.length > 0 && (
                <ul className="flex flex-col gap-3 mb-4" aria-label="Photos ready to upload">
                  {selected.map((entry, index) => (
                    <li key={entry.id} className="flex items-center gap-3">
                      <img src={entry.url} alt={`Selected photo ${index + 1}`} className="w-16 h-16 object-cover rounded-md shrink-0" />
                      <input value={entry.caption} onChange={(e) => setCaption(entry.id, e.target.value)} maxLength={80}
                             placeholder="Caption (optional), e.g. Kitchen sink fitting" aria-label={`Caption for photo ${index + 1}`}
                             className="input text-sm" />
                      <button type="button" onClick={() => unselect(entry.id)} aria-label={`Don't upload photo ${index + 1}`}
                              className="p-2 rounded text-gray-400 hover:text-red-500 shrink-0">
                        <X size={16} />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <div className="flex flex-col sm:flex-row gap-3">
                <label className={`btn-outline flex-1 cursor-pointer ${room === 0 ? "opacity-50 pointer-events-none" : ""}`}>
                  <ImagePlus size={16} className="mr-2" aria-hidden="true" />
                  Choose photos
                  <input type="file" accept={ACCEPT_IMAGES} multiple onChange={choose} disabled={room === 0} className="sr-only" />
                </label>
                <button type="button" onClick={upload} disabled={!selected.length || uploading}
                        className="btn-primary flex-1 disabled:opacity-50 disabled:cursor-not-allowed">
                  {uploading ? "Uploading…" : selected.length ? `Upload ${selected.length} photo${selected.length === 1 ? "" : "s"}` : "Upload"}
                </button>
              </div>
              <p className="text-2xs text-gray-400 mt-2">
                JPEG, PNG or WebP, up to 5 MB each. Up to {portfolio.maximum} photos here.
              </p>
            </div>
          )}
        </>
      )}
    </VerificationStepShell>
  );
}
