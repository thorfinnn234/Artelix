import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import User from "../models/User.js";
import { RegisterSchema, loginSchema } from "../validators/auth.validators.js";

export function signToken(user) {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error("JWT_SECRET missing in .env");
  return jwt.sign(
    { sub: user._id.toString(), role: user.role },
    secret,
    { expiresIn: "7d" }
  );
}

export function serializeUser(user) {
  return {
    id:                      user._id,
    fullName:                user.fullName,
    email:                   user.email,
    role:                    user.role,
    artisanId:               user.ArtisanId,
    avatar:                  user.avatar,
    phone:                   user.phone,
    location:                user.location,
    emailVerified:           user.emailVerified,
    googleConnected:         Boolean(user.googleId),
    isSuspended:             user.isSuspended,
    lastLoginAt:             user.lastLoginAt,
    notificationPreferences: user.notificationPreferences,
    savedArtisanCount:       user.savedArtisanIds?.length ?? 0,
    createdAt:               user.createdAt,
    updatedAt:               user.updatedAt,
  };
}

export async function Register(req, res) {
  const parsed = RegisterSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ 
      message: "Invalid input", 
      errors: parsed.error.flatten() 
    });
  }

  const { fullName, email, password } = parsed.data;
  const role         = parsed.data.role ?? "user";

  if (role === "admin") {
    return res.status(403).json({ message: "Admin Register is not allowed." });
  }

  // Artisans sign up with a verified phone number (POST /api/auth/artisan/otp/send).
  if (role === "artisan") {
    return res.status(410).json({
      message: "Artisan sign-up now uses phone verification. Go to /register/artisan to join as an artisan.",
    });
  }

  const existing = await User.findOne({ email });
  if (existing) return res.status(409).json({ message: "Email already Registered." });

  const passwordHash = await bcrypt.hash(password, 10);

  const user = await User.create({
    fullName,
    email,
    passwordHash,
    role,
  });

  const token = signToken(user);

  return res.status(201).json({
    message: "Register successful",
    token,
    user: serializeUser(user),
    artisan: null,
  });
}

export async function login(req, res) {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ 
      message: "Invalid input", 
      errors: parsed.error.flatten() 
    });
  }

  const { email, password } = parsed.data;

  const user = await User.findOne({ email });
  if (!user) return res.status(401).json({ message: "Invalid email or password." });

  const ok = await bcrypt.compare(password, user.passwordHash);
  if (!ok) return res.status(401).json({ message: "Invalid email or password." });

  user.lastLoginAt = new Date();
  await user.save();

  const token = signToken(user);

  return res.json({
    message: "Login successful",
    token,
    user: serializeUser(user),
  });
}
