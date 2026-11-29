import api from "./api";

export const getArtisan = async (params) => {
  const res = await api.get("/artisan", { params });
  return res.data;
};

export const getArtisanById = async (id) => {
  const res = await api.get(`/artisan/${id}`);
  return res.data;
};

export const getArtisanWorks = async (id) => {
  const res = await api.get(`/artisan/${id}/works`);
  return res.data;
};

export const rateArtisan = async (id, rating) => {
  const res = await api.post(`/artisan/${id}/rating`, { rating });
  return res.data;
};

export const getMyArtisan = async () => {
  const res = await api.get("/artisan/me");
  return res.data;
};

export const updateMyArtisan = async (data) => {
  const res = await api.patch("/artisan/me", data);
  return res.data;
};

export const requestArtisanVerification = async (note) => {
  const res = await api.post("/artisan/me/verification-request", { note });
  return res.data;
};

export const getMyWorks = async (params) => {
  const res = await api.get("/artisan/me/works", { params });
  return res.data;
};

export const createMyWork = async (data) => {
  const res = await api.post("/artisan/me/works", data, {
    headers: { "Content-Type": "multipart/form-data" },
  });
  return res.data;
};

export const getSavedArtisan = async () => {
  const res = await api.get("/me/saved");
  return res.data;
};

export const saveArtisan = async (ArtisanId) => {
  const res = await api.post(`/me/saved/${ArtisanId}`);
  return res.data;
};

export const unsaveArtisan = async (ArtisanId) => {
  const res = await api.delete(`/me/saved/${ArtisanId}`);
  return res.data;
};

export const getArtisanReviews = async (id, params) => {
  const res = await api.get(`/artisan/${id}/reviews`, { params });
  return res.data;
};

export const getMyAppeals = async () => {
  const res = await api.get("/artisan/me/appeals");
  return res.data;
};

export const submitAppeal = async (message) => {
  const res = await api.post("/artisan/me/appeal", { message });
  return res.data;
};

// Verification checklist (profile, ID, portfolio, payout, submit)
export const getOnboardingOptions = async () => {
  const res = await api.get("/artisan/onboarding/options");
  return res.data;
};

export const getPayoutBanks = async () => {
  const res = await api.get("/artisan/onboarding/banks");
  return res.data;
};

export const getMyOnboarding = async () => {
  const res = await api.get("/artisan/me/onboarding");
  return res.data;
};

export const saveOnboardingProfile = async (data) => {
  const res = await api.put("/artisan/me/onboarding/profile", data);
  return res.data;
};

export const verifyIdentity = async (formData) => {
  const res = await api.post("/artisan/me/onboarding/identity", formData, {
    headers: { "Content-Type": "multipart/form-data" },
  });
  return res.data;
};

export const uploadPortfolioPhotos = async (formData) => {
  const res = await api.post("/artisan/me/onboarding/portfolio", formData, {
    headers: { "Content-Type": "multipart/form-data" },
  });
  return res.data;
};

export const deletePortfolioPhoto = async (workId) => {
  const res = await api.delete(`/artisan/me/onboarding/portfolio/${workId}`);
  return res.data;
};

export const previewPayoutAccount = async (data) => {
  const res = await api.post("/artisan/me/onboarding/payout/resolve", data);
  return res.data;
};

export const savePayoutAccount = async (data) => {
  const res = await api.put("/artisan/me/onboarding/payout", data);
  return res.data;
};

export const submitOnboarding = async () => {
  const res = await api.post("/artisan/me/onboarding/submit");
  return res.data;
};
