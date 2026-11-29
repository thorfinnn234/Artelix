import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import multer from "multer";
import { httpError } from "../utils/httpError.js";
import { MAX_PHOTO_BYTES, MAX_PORTFOLIO_UPLOAD } from "../validators/artisan.validators.js";

// Same folder the Previous Works photos are served from (server.js serves /uploads).
const artisanWorksDir = path.resolve("uploads", "artisan-works");
const WORK_URL_PREFIX = "/uploads/artisan-works/";
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

// Images are identified by their bytes, never by the file name or the type the
// browser reports, so a renamed HTML or script file cannot be stored as a photo.
export function detectImageType(buffer) {
  if (!buffer || buffer.length < 12) return null;
  if (buffer.subarray(0, 8).equals(PNG_SIGNATURE)) return "png";
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "jpg";
  if (buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP") return "webp";
  return null;
}

// Files stay in memory: selfies are never written to disk, and portfolio
// photos are written only after every file in the request passes the checks.
function memoryUpload(limits) {
  return multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_PHOTO_BYTES, fields: 5, ...limits } });
}

// Turns multer's errors into clear 400 responses.
function withUploadErrors(handler, tooManyMessage) {
  return (req, res, next) => handler(req, res, (error) => {
    if (!error) return next();
    if (error.code === "LIMIT_FILE_SIZE") return next(httpError("Each photo must be 5 MB or smaller."));
    if (error.code === "LIMIT_FILE_COUNT" || error.code === "LIMIT_UNEXPECTED_FILE") return next(httpError(tooManyMessage));
    next(httpError("The upload failed. Use a JPEG, PNG or WebP photo and try again."));
  });
}

export const uploadSelfie = withUploadErrors(
  memoryUpload({ files: 1 }).single("selfie"),
  "Upload a single selfie photo.",
);

export const uploadPortfolio = withUploadErrors(
  memoryUpload({ files: MAX_PORTFOLIO_UPLOAD }).array("photos", MAX_PORTFOLIO_UPLOAD),
  `Upload up to ${MAX_PORTFOLIO_UPLOAD} photos at a time.`,
);

// Saves validated portfolio photos with server-chosen names and returns their public URLs.
export async function savePortfolioPhotos(files = []) {
  const prepared = files.map((file) => {
    const extension = detectImageType(file.buffer);
    if (!extension) throw httpError("Photos must be JPEG, PNG or WebP images.");
    return { name: `${randomUUID()}.${extension}`, buffer: file.buffer };
  });

  await fs.mkdir(artisanWorksDir, { recursive: true });
  const saved = [];
  try {
    for (const file of prepared) {
      await fs.writeFile(path.join(artisanWorksDir, file.name), file.buffer, { flag: "wx" });
      saved.push(`${WORK_URL_PREFIX}${file.name}`);
    }
    return saved;
  } catch (error) {
    await removePortfolioPhotos(saved);
    throw error;
  }
}

// Deletes stored photo files by their public URL; anything outside the works folder is ignored.
export async function removePortfolioPhotos(imageUrls = []) {
  await Promise.all(imageUrls.map((url) => {
    const value = String(url || "");
    const name = value.slice(WORK_URL_PREFIX.length);
    if (!value.startsWith(WORK_URL_PREFIX) || !/^[\w-]+\.(png|jpe?g|webp)$/i.test(name)) return null;
    return fs.unlink(path.join(artisanWorksDir, name)).catch(() => {});
  }));
}
