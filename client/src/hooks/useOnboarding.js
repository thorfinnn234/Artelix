import { useCallback, useEffect, useState } from "react";
import { getMyOnboarding } from "../services/artisanService";

// Loads the signed-in artisan's verification checklist.
export default function useOnboarding() {
  const [onboarding, setOnboarding] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const data = await getMyOnboarding();
      setOnboarding(data.onboarding);
      setError("");
    } catch (err) {
      setError(err.response?.data?.message || "We couldn't load your verification. Check your connection and try again.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // For "Try again" buttons.
  const reload = useCallback(() => {
    setLoading(true);
    setError("");
    return load();
  }, [load]);

  return { onboarding, setOnboarding, loading, error, reload };
}
