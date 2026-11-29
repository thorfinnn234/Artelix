import api from "./api";

export const loginUser = async (email, password) => {
  const res = await api.post("/auth/login", { email, password });
  return res.data;
};

export const registerUser = async (payload) => {
  const res = await api.post("/auth/Register", payload);
  return res.data;
};

// Artisan sign-up / log-in with a phone number and one-time code
export const sendArtisanOtp = async (phone) => {
  const res = await api.post("/auth/artisan/otp/send", { phone });
  return res.data;
};

export const verifyArtisanOtp = async (phone, code) => {
  const res = await api.post("/auth/artisan/otp/verify", { phone, code });
  return res.data;
};