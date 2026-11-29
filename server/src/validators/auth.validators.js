import { z } from "zod";

export const RegisterSchema = z.object({
  fullName: z.string().min(2),
  email:    z.string().email(),
  password: z.string().min(6),

  // "artisan" is accepted here only to answer with a pointer to phone sign-up.
  role: z.enum(["user", "artisan"]).optional(), // ← lowercase
});

export const loginSchema = z.object({
  email:    z.string().email(),
  password: z.string().min(6),
});
