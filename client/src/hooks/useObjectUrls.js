import { useCallback, useEffect, useRef } from "react";

// Preview URLs for chosen files, revoked when removed or when the page closes.
export default function useObjectUrls() {
  const urls = useRef(new Set());

  useEffect(() => {
    const created = urls.current;
    return () => {
      created.forEach((url) => URL.revokeObjectURL(url));
      created.clear();
    };
  }, []);

  const create = useCallback((file) => {
    const url = URL.createObjectURL(file);
    urls.current.add(url);
    return url;
  }, []);

  const revoke = useCallback((url) => {
    if (!url || !urls.current.has(url)) return;
    URL.revokeObjectURL(url);
    urls.current.delete(url);
  }, []);

  return { create, revoke };
}
