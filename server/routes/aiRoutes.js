import express from "express";
import {
  getAiStatus,
  queryOfficerAssistant,
  analyzeComplaintPhoto,
  handleCitizenChat,
  getPredictiveAnalytics,
  getResourceAllocations,
  evaluateImageRepair,
  triggerEmergencyOverride,
  getActiveEmergencies,
} from "../controllers/aiController.js";

const router = express.Router();

// AI Provider Status (checks if GEMINI_API_KEY is configured)
router.get("/status", getAiStatus);

// Vision AI: Analyze uploaded complaint photo & verify/auto-correct category & department
router.post("/analyze-image", analyzeComplaintPhoto);

// Citizen AI Chatbot (Gemini + live ticket tracking + multilingual)
router.post("/citizen-chat", handleCitizenChat);

// Phase 5: Active Emergencies
router.get("/emergencies", getActiveEmergencies);

// Phase 5: AI Officer Assistant NLP
router.post("/assistant", queryOfficerAssistant);

// Phase 5: Predictive Analytics & Forecasting
router.get("/predictive-analytics", getPredictiveAnalytics);

// Phase 5: Intelligent Resource Allocation
router.get("/resource-allocation", getResourceAllocations);

// Phase 5: AI Before & After Image Repair Verification
router.post("/image-analysis", evaluateImageRepair);

// Phase 5: Emergency Response Override
router.post("/emergency-trigger", triggerEmergencyOverride);

export default router;
