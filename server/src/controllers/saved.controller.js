import mongoose from "mongoose";
import User from "../models/User.js";
import Artisan from "../models/artisan.js";

// Saved lists show only approved artisans, so a listing that is suspended or
// back under review after being saved disappears until it is approved again.
async function savedItems(userId) {
  const user = await User.findById(userId).populate({
    path: "savedArtisanIds",
    match: { status: "approved" },
  });
  return (user?.savedArtisanIds || []).filter(Boolean).map((artisanDoc) => ({
    ...artisanDoc.toObject(),
    isSaved: true,
  }));
}

// ✅ GET /api/me/saved
export async function getSavedArtisan(req, res) {
  res.json({ items: await savedItems(req.user._id) });
}

// ✅ POST /api/me/saved/:ArtisanId
export async function saveArtisan(req, res) {
  const { ArtisanId } = req.params;

  if (!mongoose.isValidObjectId(ArtisanId)) {
    return res.status(400).json({ message: "Invalid Artisan id" });
  }

  // Only approved Artisan can be saved
  const artisanDoc = await Artisan.findOne({ _id: ArtisanId, status: "approved" });
  if (!artisanDoc) return res.status(404).json({ message: "Artisan not found" });

  // Add without duplicates
  await User.updateOne(
    { _id: req.user._id },
    { $addToSet: { savedArtisanIds: ArtisanId } }
  );

  res.json({
    message: "Artisan saved",
    items: await savedItems(req.user._id),
  });
}

// ✅ DELETE /api/me/saved/:ArtisanId
export async function unsaveArtisan(req, res) {
  const { ArtisanId } = req.params;

  if (!mongoose.isValidObjectId(ArtisanId)) {
    return res.status(400).json({ message: "Invalid Artisan id" });
  }

  await User.updateOne(
    { _id: req.user._id },
    { $pull: { savedArtisanIds: ArtisanId } }
  );

  res.json({
    message: "Artisan unsaved",
    items: await savedItems(req.user._id),
  });
}
