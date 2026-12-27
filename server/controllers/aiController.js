import Complaint from "../models/Complaint.js";
import ServiceConfig from "../models/ServiceConfig.js";
import {
  processOfficerQuery,
  predictComplaintTrends,
  generateResourceAllocation,
  evaluateBeforeAfterImage,
  analyzeComplaintImage,
  processCitizenChat,
  STANDARD_CIVIC_CATALOG,
} from "../utils/aiService.js";
import { getActiveGeminiModel, getLastGeminiStatus, isGeminiConfigured } from "../utils/geminiClient.js";
import {
  computeSha256,
  findRecycledPhoto,
  evaluatePhotoAuthenticity,
} from "../utils/photoVerification.js";

// 0. AI Status Endpoint (lets frontend display live Gemini status)
export const getAiStatus = async (req, res) => {
  const key = process.env.GEMINI_API_KEY?.trim() || "";
  return res.status(200).json({
    success: true,
    aiEnabled: isGeminiConfigured(),
    keyPrefix: key ? key.slice(0, 4) : null,
    keyLength: key ? key.length : 0,
    provider: "Google Gemini",
    model: getActiveGeminiModel(),
    ...getLastGeminiStatus(),
  });
};

// 1. AI Officer Assistant NLP Query Handler (Gemini + live MongoDB snapshot)
export const queryOfficerAssistant = async (req, res) => {
  try {
    const { query } = req.body;
    const complaints = await Complaint.find().lean();
    const result = await processOfficerQuery(query, complaints);

    return res.status(200).json({
      success: true,
      query,
      result,
    });
  } catch (error) {
    console.error("AI Assistant Error:", error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

// 1B. AI Vision Photo Analysis + Category Verification + 5-Layer Photo Authenticity & Anti-Fraud
export const analyzeComplaintPhoto = async (req, res) => {
  try {
    const {
      imageBase64,
      selectedCategory,
      selectedIssue,
      captureSource = "unknown",
      exif = null,
      dHash = "",
      latitude = null,
      longitude = null,
      localHour = null,
    } = req.body;

    if (!imageBase64) {
      return res.status(400).json({
        success: false,
        message: "Please provide imageBase64 for AI visual analysis.",
      });
    }

    // 1. Compute SHA-256 hash & check MongoDB for recycled/reused photos across locations
    const photoHash = computeSha256(imageBase64);
    const recycledMatch = await findRecycledPhoto({
      sha256: photoHash,
      dHash,
      lat: latitude,
      lng: longitude,
      ComplaintModel: Complaint,
    });

    // Build merged catalog from MongoDB ServiceConfig + standard fallback catalog
    const dbServices = await ServiceConfig.find({ isActive: true }).lean().catch(() => []);
    const catalogMap = new Map();

    for (const item of STANDARD_CIVIC_CATALOG) {
      catalogMap.set(`${item.category}::${item.subcategory}`.toLowerCase(), item);
    }
    for (const s of dbServices) {
      if (s?.category && s?.subcategory) {
        catalogMap.set(`${s.category}::${s.subcategory}`.toLowerCase(), {
          category: s.category,
          subcategory: s.subcategory,
          department: s.department || "General Department",
          priority: s.priority || "Medium",
        });
      }
    }

    // 2. Run Gemini Vision (civic issue check + category/dept match + fake/screenshot/stock/lighting check)
    const aiAnalysis = await analyzeComplaintImage({
      imageBase64,
      selectedCategory,
      selectedIssue,
      catalog: Array.from(catalogMap.values()),
      localHour,
    });

    // 3. Evaluate all 5 authenticity layers and compute 0-100 Photo Trust Score
    const authenticity = evaluatePhotoAuthenticity({
      captureSource,
      exif,
      reportedLat: latitude,
      reportedLng: longitude,
      aiResult: aiAnalysis,
      recycledMatch,
      localHour,
    });

    return res.status(200).json({
      success: true,
      analysis: {
        ...aiAnalysis,
        photoHash,
        photoFingerprint: dHash || "",
        captureSource,
        trustScore: authenticity.trustScore,
        trustLevel: authenticity.trustLevel,
        authenticityBlocked: authenticity.blocked,
        blockType: authenticity.blockType,
        blockReason: authenticity.blockReason,
        verificationFlags: authenticity.flags,
        exifSummary: authenticity.exifSummary,
        recycledMatch: authenticity.recycledMatch,
      },
    });
  } catch (error) {
    console.error("AI Photo Analysis Error:", error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

// 1C. Real AI Citizen Chatbot (Gemini + live ticket lookup + multilingual)
export const handleCitizenChat = async (req, res) => {
  try {
    const { message, history } = req.body;
    if (!message || !String(message).trim()) {
      return res.status(400).json({ success: false, message: "Message is required." });
    }

    // Automatically look up live complaint record if message mentions CIV-XXXXXXXX
    let complaintRecord = null;
    const idMatch = String(message).match(/CIV-\d+/i);
    if (idMatch) {
      const refId = idMatch[0].toUpperCase();
      complaintRecord = await Complaint.findOne({
        complaintId: new RegExp(`^${refId}$`, "i"),
      }).lean();
    }

    const chatResult = await processCitizenChat({
      message: String(message).trim(),
      history: Array.isArray(history) ? history : [],
      complaintRecord,
    });

    return res.status(200).json({
      success: true,
      ...chatResult,
      complaint: complaintRecord || null,
    });
  } catch (error) {
    console.error("Citizen AI Chat Error:", error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

// 2. Predictive Complaint Analytics API
export const getPredictiveAnalytics = async (req, res) => {
  try {
    const complaints = await Complaint.find().lean();
    const analytics = predictComplaintTrends(complaints);

    return res.status(200).json({
      success: true,
      analytics,
    });
  } catch (error) {
    console.error("Predictive Analytics Error:", error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

// 3. Intelligent Resource Allocation API
export const getResourceAllocations = async (req, res) => {
  try {
    const complaints = await Complaint.find().lean();
    const allocations = generateResourceAllocation(complaints);

    return res.status(200).json({
      success: true,
      allocations,
    });
  } catch (error) {
    console.error("Resource Allocation Error:", error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

// 4. AI Before & After Image Analysis API (Gemini Vision + optional DB save)
export const evaluateImageRepair = async (req, res) => {
  try {
    const { beforeImage, afterImage, category, issue, complaintId } = req.body;
    const result = await evaluateBeforeAfterImage(beforeImage, afterImage, { category, issue });

    // Persist confidence score on ticket when complaintId is supplied
    if (complaintId && result?.aiPowered && typeof result.repairScore === "number") {
      await Complaint.findOneAndUpdate(
        { $or: [{ complaintId }, ...(complaintId.match(/^[0-9a-fA-F]{24}$/) ? [{ _id: complaintId }] : [])] },
        {
          $set: {
            aiRepairConfidence: result.confidence || 0,
            aiSimilarityScore: result.repairScore || 0,
          },
        }
      ).catch(() => {});
    }

    return res.status(200).json({
      success: true,
      evaluation: result,
    });
  } catch (error) {
    console.error("Image Analysis Error:", error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

// 5. Emergency Response Mode Trigger API
export const triggerEmergencyOverride = async (req, res) => {
  try {
    const { complaintId, emergencyType } = req.body;

    const complaint = await Complaint.findOne({
      $or: [
        ...(String(complaintId).match(/^[0-9a-fA-F]{24}$/) ? [{ _id: complaintId }] : []),
        { complaintId: complaintId },
      ],
    });

    if (!complaint) {
      return res.status(404).json({ success: false, message: "Grievance ticket not found." });
    }

    complaint.isEmergency = true;
    complaint.emergencyType = emergencyType || "CRITICAL CIVIC EMERGENCY";
    complaint.priority = "High";
    complaint.impactScore = 200;
    complaint.impactLevel = "Critical";

    complaint.timeline.push({
      stage: `CRITICAL EMERGENCY ACTIVATED (${complaint.emergencyType})`,
      timestamp: new Date(),
      officer: "Emergency Command Center",
      remarks: "Priority overridden to Top-of-Queue Emergency Response.",
      statusColor: "red",
    });

    await complaint.save();

    return res.status(200).json({
      success: true,
      message: `Emergency Response Mode activated for Ticket #${complaint.complaintId}. Overridden to Top-of-Queue.`,
      complaint,
    });
  } catch (error) {
    console.error("Emergency Override Error:", error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

// 6. Active Emergencies API
export const getActiveEmergencies = async (req, res) => {
  try {
    const emergencies = await Complaint.find({
      isEmergency: true,
      status: { $nin: ["Closed", "Resolved", "Completed"] },
    }).lean();

    return res.status(200).json({
      success: true,
      count: emergencies.length,
      emergencies,
    });
  } catch (error) {
    console.error("Emergencies Error:", error);
    return res.status(500).json({ success: false, message: error.message });
  }
};
