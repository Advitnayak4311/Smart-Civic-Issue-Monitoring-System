// Photo Authenticity, EXIF Distance, Recycled-Hash Detection & Trust Scoring (0-100)
import crypto from "crypto";
import { calculateHaversineDistance } from "./scoreCalculator.js";

const MAX_EXIF_DISTANCE_METERS = 500;
const MAX_EXIF_AGE_HOURS = 48;
const MAX_PERCEPTUAL_HAMMING_DISTANCE = 8; // <= 8 of 64 bits different = ~87.5%+ visually identical

/**
 * Compute deterministic SHA-256 hash of an image data URL / buffer string.
 */
export const computeSha256 = (imageInput = "") => {
  if (!imageInput || typeof imageInput !== "string") return "";
  const payload = imageInput.includes(",") ? imageInput.split(",")[1] : imageInput;
  const normalized = payload.replace(/\s+/g, "");
  return crypto.createHash("sha256").update(normalized).digest("hex");
};

/**
 * Compute Hamming distance between two 16-char hex perceptual dHash strings (64 bits).
 */
export const hammingDistanceHex = (hexA = "", hexB = "") => {
  if (!hexA || !hexB || hexA.length !== 16 || hexB.length !== 16) return 64;
  try {
    let x = BigInt("0x" + hexA) ^ BigInt("0x" + hexB);
    let count = 0;
    while (x > 0n) {
      count += Number(x & 1n);
      x >>= 1n;
    }
    return count;
  } catch {
    return 64;
  }
};

/**
 * Search MongoDB for any previously filed complaint using the exact same or perceptually
 * identical photo (recycled / downloaded / reused across locations).
 */
export const findRecycledPhoto = async ({ sha256, dHash, lat, lng, ComplaintModel }) => {
  if (!ComplaintModel || (!sha256 && !dHash)) return null;

  // 1. Fast exact SHA-256 lookup
  if (sha256) {
    const exactMatch = await ComplaintModel.findOne({ photoHash: sha256 })
      .select("complaintId category location ward createdAt photoHash photoFingerprint")
      .lean()
      .catch(() => null);

    if (exactMatch) {
      const dist =
        lat != null && lng != null && exactMatch.location?.latitude != null && exactMatch.location?.longitude != null
          ? calculateHaversineDistance(
              Number(lat),
              Number(lng),
              Number(exactMatch.location.latitude),
              Number(exactMatch.location.longitude)
            )
          : null;

      return {
        type: "exact",
        similarity: 100,
        hammingDistance: 0,
        matchedComplaintId: exactMatch.complaintId,
        matchedCategory: exactMatch.category,
        matchedWard: exactMatch.ward || exactMatch.location?.address || "another location",
        matchedAt: exactMatch.createdAt,
        distanceMeters: dist !== Infinity ? dist : null,
      };
    }
  }

  // 2. Perceptual dHash lookup (catches resized, cropped, or recompressed copies)
  if (dHash && dHash.length === 16) {
    const candidates = await ComplaintModel.find({
      photoFingerprint: { $exists: true, $ne: "" },
    })
      .select("complaintId category location ward createdAt photoFingerprint")
      .sort({ createdAt: -1 })
      .limit(500)
      .lean()
      .catch(() => []);

    for (const c of candidates) {
      const distBits = hammingDistanceHex(dHash, c.photoFingerprint);
      if (distBits <= MAX_PERCEPTUAL_HAMMING_DISTANCE) {
        const similarity = Math.round(((64 - distBits) / 64) * 100);
        const geoDist =
          lat != null && lng != null && c.location?.latitude != null && c.location?.longitude != null
            ? calculateHaversineDistance(
                Number(lat),
                Number(lng),
                Number(c.location.latitude),
                Number(c.location.longitude)
              )
            : null;

        return {
          type: "perceptual",
          similarity,
          hammingDistance: distBits,
          matchedComplaintId: c.complaintId,
          matchedCategory: c.category,
          matchedWard: c.ward || c.location?.address || "another location",
          matchedAt: c.createdAt,
          distanceMeters: geoDist !== Infinity ? geoDist : null,
        };
      }
    }
  }

  return null;
};

/**
 * Evaluate all 5 verification layers and compute a 0-100 Photo Trust Score + block decision.
 */
export const evaluatePhotoAuthenticity = ({
  captureSource = "unknown",
  exif = null,
  reportedLat = null,
  reportedLng = null,
  aiResult = null,
  recycledMatch = null,
  localHour = null,
}) => {
  let score = captureSource === "live-camera" ? 95 : 70;
  const flags = [];
  let blockType = null;
  let blockReason = "";

  // Normalize EXIF metrics
  const hasExif = Boolean(exif?.hasExif || exif?.latitude != null || exif?.capturedAt || exif?.device);
  const exifLat = exif?.latitude != null && !isNaN(Number(exif.latitude)) ? Number(exif.latitude) : null;
  const exifLng = exif?.longitude != null && !isNaN(Number(exif.longitude)) ? Number(exif.longitude) : null;
  const device = String(exif?.device || "").trim();
  const capturedAt = String(exif?.capturedAt || "").trim();

  let distanceMeters = null;
  if (exifLat != null && exifLng != null && reportedLat != null && reportedLng != null) {
    const d = calculateHaversineDistance(
      Number(reportedLat),
      Number(reportedLng),
      exifLat,
      exifLng
    );
    distanceMeters = d !== Infinity ? d : null;
  }

  let ageHours = null;
  if (capturedAt) {
    // Parse EXIF date "YYYY:MM:DD HH:MM:SS" or ISO
    const isoCandidate = capturedAt.replace(/^(\d{4}):(\d{2}):(\d{2})/, "$1-$2-$3").replace(" ", "T");
    const parsedTime = new Date(isoCandidate).getTime();
    if (!isNaN(parsedTime)) {
      ageHours = Math.max(0, Math.round(((Date.now() - parsedTime) / 3600000) * 10) / 10);
    }
  }

  // --- CHECK 1: Live Camera Source vs Gallery Upload ---
  if (captureSource === "live-camera") {
    flags.push("LIVE_CAMERA_GPS_STAMPED");
  } else {
    flags.push("GALLERY_UPLOAD_SOURCE");
    score -= 10;

    // Strict rule: downloaded Google images, WhatsApp forwards, screenshots, and edited files
    // do NOT contain genuine camera EXIF metadata — block them!
    if (!hasExif || (!device && !capturedAt && exifLat == null)) {
      score -= 55;
      flags.push("MISSING_CAMERA_EXIF");
      blockType = "downloaded_source";
      blockReason =
        "This file has no original camera metadata (likely downloaded from the internet, forwarded via WhatsApp, or a screenshot). Only real live camera photos or unmodified original camera photos are allowed.";
    }
  }

  // --- CHECK 2: EXIF GPS Distance & Photo Age ---
  if (captureSource !== "live-camera" && hasExif) {
    if (distanceMeters != null && distanceMeters > MAX_EXIF_DISTANCE_METERS) {
      score -= 45;
      flags.push(`EXIF_GPS_MISMATCH_${distanceMeters}M`);
      if (!blockType) {
        blockType = "location_mismatch";
        blockReason = `This photo's GPS metadata is ${distanceMeters >= 1000 ? (distanceMeters / 1000).toFixed(1) + " km" : distanceMeters + " m"} away from your reported complaint location. Please take a real photo directly at the issue site.`;
      }
    } else if (exifLat == null && !blockType) {
      // Has camera device/date EXIF, but GPS tag was stripped/disabled — lower trust & warn clearly
      score -= 20;
      flags.push("EXIF_GPS_MISSING");
      blockType = "missing_exif_gps";
      blockReason =
        "This gallery photo does not contain embedded GPS coordinates to verify it was taken at this location. Please use the Live Camera Capture button so your exact location is verified automatically.";
    }

    if (ageHours != null && ageHours > MAX_EXIF_AGE_HOURS) {
      score -= 35;
      flags.push(`OLD_PHOTO_${Math.round(ageHours)}H`);
      if (!blockType) {
        blockType = "old_photo";
        blockReason = `This photo was taken ${Math.round(ageHours)} hours ago (max allowed: ${MAX_EXIF_AGE_HOURS} hours). Please capture a fresh live photo of the current issue.`;
      }
    }
  }

  // --- CHECK 3: Recycled / Duplicate Photo Hash Check ---
  if (recycledMatch) {
    score -= 60;
    flags.push(`RECYCLED_PHOTO_${recycledMatch.matchedComplaintId}`);
    blockType = "recycled_photo";
    const whereInfo = recycledMatch.distanceMeters != null
      ? ` (${recycledMatch.distanceMeters >= 1000 ? (recycledMatch.distanceMeters / 1000).toFixed(1) + " km" : recycledMatch.distanceMeters + " m"} away)`
      : "";
    blockReason = `This photo matches an existing complaint (${recycledMatch.matchedComplaintId}${whereInfo}, ${recycledMatch.similarity}% visual match). Recycled or reused photos from other complaints cannot be submitted.`;
  }

  // --- CHECK 4: AI Forensic Authenticity Check (Screenshots, Stock, AI-Gen, Signage, Lighting) ---
  if (aiResult?.aiPowered) {
    const authIssue = aiResult.authenticityIssue || "none";
    if (aiResult.isAuthenticPhoto === false || (authIssue && authIssue !== "none")) {
      score -= 55;
      flags.push(`AI_FLAG_${authIssue.toUpperCase()}`);
      if (!blockType) {
        blockType = "downloaded_source";
        blockReason =
          aiResult.authenticityReason ||
          "AI detected that this image appears to be a screenshot, downloaded stock photo, photo of another screen, or manipulated image. Please capture a real photo on site using Live Camera.";
      }
    }

    // Time-of-day lighting sanity check for live camera claims
    if (
      captureSource === "live-camera" &&
      localHour != null &&
      !isNaN(Number(localHour)) &&
      aiResult.detectedLighting
    ) {
      const hr = Number(localHour);
      const isNightNow = hr >= 20 || hr <= 5;
      const isMidDayNow = hr >= 9 && hr <= 16;

      if (isNightNow && aiResult.detectedLighting === "day") {
        score -= 35;
        flags.push("LIGHTING_MISMATCH_DAY_AT_NIGHT");
        if (!blockType) {
          blockType = "downloaded_source";
          blockReason =
            "AI detected bright daylight in this photo even though it is currently night. Please capture the actual site live without pointing at another screen.";
        }
      } else if (isMidDayNow && aiResult.detectedLighting === "night") {
        score -= 20;
        flags.push("LIGHTING_WARNING_NIGHT_IN_DAY");
      }
    }
  }

  // Clamp trust score
  const trustScore = Math.max(0, Math.min(100, Math.round(score)));
  const trustLevel =
    blockType || trustScore < 50
      ? "Suspicious"
      : trustScore >= 85
      ? "Verified Live"
      : "Needs Review";

  return {
    trustScore,
    trustLevel,
    blocked: Boolean(blockType),
    blockType,
    blockReason,
    flags,
    exifSummary: {
      hasExif,
      latitude: exifLat,
      longitude: exifLng,
      capturedAt,
      distanceMeters,
      ageHours,
      device,
    },
    recycledMatch: recycledMatch || null,
  };
};
