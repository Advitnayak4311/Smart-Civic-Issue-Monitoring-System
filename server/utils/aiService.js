// Real AI Engine powered by Google Gemini (with safe rule-based fallbacks)
import { callGemini, ensureDataUrl, isGeminiConfigured, safeParseJson } from "./geminiClient.js";

// Standard fallback catalog matching the frontend intake cards
export const STANDARD_CIVIC_CATALOG = [
  { category: "Roads & Infrastructure", subcategory: "Pothole / Road Damage", department: "Roads & Highway Dept", priority: "High" },
  { category: "Roads & Infrastructure", subcategory: "Broken Footpath / Divider", department: "Public Works Dept (PWD)", priority: "Medium" },
  { category: "Roads & Infrastructure", subcategory: "Damaged Asphalt / Cracks", department: "Roads & Highway Dept", priority: "Medium" },
  { category: "Roads & Infrastructure", subcategory: "Missing / Open Manhole Cover", department: "Public Works Dept (PWD)", priority: "High" },
  { category: "Roads & Infrastructure", subcategory: "Hazardous Speed Breaker", department: "Traffic Infrastructure & Signals Division", priority: "Low" },
  { category: "Roads & Infrastructure", subcategory: "Other Roads & Infrastructure Issue", department: "Roads & Highway Dept", priority: "Medium" },

  { category: "Water & Pipeline", subcategory: "Water Pipe Burst / Leakage", department: "Water Supply & Sewerage Board", priority: "High" },
  { category: "Water & Pipeline", subcategory: "Low Water Pressure", department: "Water Supply & Sewerage Board", priority: "Medium" },
  { category: "Water & Pipeline", subcategory: "Contaminated Water Supply", department: "Water Supply & Sewerage Board", priority: "High" },
  { category: "Water & Pipeline", subcategory: "No Water Supply in Area", department: "Water Supply & Sewerage Board", priority: "High" },
  { category: "Water & Pipeline", subcategory: "Sewer Line Overflow", department: "Water Supply & Sewerage Board", priority: "High" },
  { category: "Water & Pipeline", subcategory: "Other Water & Pipeline Issue", department: "Water Supply & Sewerage Board", priority: "Medium" },

  { category: "Street Light & Electrical", subcategory: "Streetlight Non-Functional / Outage", department: "Electrical & Energy Dept", priority: "Medium" },
  { category: "Street Light & Electrical", subcategory: "Damaged Electric Pole", department: "Electrical & Energy Dept", priority: "High" },
  { category: "Street Light & Electrical", subcategory: "Hanging / Loose Electric Wires", department: "Electrical & Energy Dept", priority: "High" },
  { category: "Street Light & Electrical", subcategory: "Transformer Sparking / Leakage", department: "Power Distribution & Grid Division", priority: "High" },
  { category: "Street Light & Electrical", subcategory: "Dark Alley Safety Hazard", department: "Electrical & Energy Dept", priority: "Medium" },
  { category: "Street Light & Electrical", subcategory: "Other Street Light & Electrical Issue", department: "Electrical & Energy Dept", priority: "Medium" },

  { category: "Sanitation & Garbage", subcategory: "Overflowing Dustbin / Dump", department: "Sanitation & Waste Management", priority: "Medium" },
  { category: "Sanitation & Garbage", subcategory: "Uncollected Street Garbage", department: "Sanitation & Waste Management", priority: "High" },
  { category: "Sanitation & Garbage", subcategory: "Irregular Door-to-Door Collection", department: "Sanitation & Waste Management", priority: "Medium" },
  { category: "Sanitation & Garbage", subcategory: "Public Area Street Sweeping", department: "Sanitation & Waste Management", priority: "Low" },
  { category: "Sanitation & Garbage", subcategory: "Dead Animal Disposal", department: "Sanitation & Waste Management", priority: "High" },
  { category: "Sanitation & Garbage", subcategory: "Other Sanitation & Garbage Issue", department: "Sanitation & Waste Management", priority: "Medium" },

  { category: "Drainage & Sewerage", subcategory: "Clogged Stormwater Drain", department: "Drainage & Stormwater Division", priority: "High" },
  { category: "Drainage & Sewerage", subcategory: "Rainwater Drainage Overflow", department: "Drainage & Stormwater Division", priority: "High" },
  { category: "Drainage & Sewerage", subcategory: "Open Sewage Drain Hazard", department: "Drainage & Stormwater Division", priority: "High" },
  { category: "Drainage & Sewerage", subcategory: "Culvert Blockage", department: "Drainage & Stormwater Division", priority: "High" },
  { category: "Drainage & Sewerage", subcategory: "Other Drainage & Sewerage Issue", department: "Drainage & Stormwater Division", priority: "Medium" },

  { category: "Public Health & Hygiene", subcategory: "Unhygienic Street Food Vendor", department: "Public Health & Hygiene Dept", priority: "Medium" },
  { category: "Public Health & Hygiene", subcategory: "Stagnant Water Breeding Site", department: "Public Health & Hygiene Dept", priority: "High" },
  { category: "Public Health & Hygiene", subcategory: "Illegal Commercial Waste Disposal", department: "Enforcement & Anti-Littering Squad", priority: "High" },
  { category: "Public Health & Hygiene", subcategory: "Other Public Health & Hygiene Issue", department: "Public Health & Hygiene Dept", priority: "Medium" },

  { category: "Other Civic Grievances", subcategory: "Stray Dog Aggression Hazard", department: "Animal Husbandry & Veterinary Services", priority: "Medium" },
  { category: "Other Civic Grievances", subcategory: "Cattle Nuisance on Main Road", department: "Animal Husbandry & Veterinary Services", priority: "Medium" },
  { category: "Other Civic Grievances", subcategory: "Fallen Tree / Heavy Branch Removal", department: "Emergency Forestry & Pruning Squad", priority: "High" },
  { category: "Other Civic Grievances", subcategory: "Illegal Footpath Encroachment", department: "Town Planning & Building Control", priority: "High" },
  { category: "Other Civic Grievances", subcategory: "Park Equipment & Playground Repair", department: "Parks & Recreation Department", priority: "Low" },
  { category: "Other Civic Grievances", subcategory: "Open Burning of Garbage / Plastic", department: "Enforcement & Anti-Littering Squad", priority: "High" },
  { category: "Other Civic Grievances", subcategory: "General Civic Complaint", department: "General Department", priority: "Low" },
];

const EMERGENCY_KEYWORDS = [
  { pattern: /\b(open manhole|missing manhole)\b/i, type: "OPEN MANHOLE FALL HAZARD" },
  { pattern: /\b(live wire|hanging wire|loose wire|electric shock|electrocution|sparking transformer|transformer fire|short circuit)\b/i, type: "ELECTRICAL SHOCK / FIRE HAZARD" },
  { pattern: /\b(pipe burst|major leak|flood|flooding|submerged|waterlogging)\b/i, type: "SEVERE WATER / FLOODING EMERGENCY" },
  { pattern: /\b(fallen tree|tree fell|blocking road)\b/i, type: "FALLEN TREE ROAD BLOCKAGE" },
  { pattern: /\b(fire|smoke|gas leak|collapse|building collapse|cave in|sinkhole)\b/i, type: "CRITICAL STRUCTURAL / FIRE HAZARD" },
];

const ruleBasedSummary = (remarks = "", category = "", issue = "") => {
  const text = (remarks || "").trim() || `${category} - ${issue}`;
  const lower = text.toLowerCase();

  const words = lower.replace(/[^a-z0-9\s]/g, "").split(/\s+/);
  const stopWords = new Set([
    "the", "a", "an", "is", "are", "was", "and", "or", "in", "on", "at", "to",
    "for", "with", "near", "this", "that", "have", "has", "from", "there", "very",
  ]);
  const keywords = Array.from(new Set(words.filter((w) => w.length > 3 && !stopWords.has(w)))).slice(0, 6);

  let isEmergency = false;
  let emergencyType = "";
  for (const rule of EMERGENCY_KEYWORDS) {
    if (rule.pattern.test(text) || rule.pattern.test(`${category} ${issue}`)) {
      isEmergency = true;
      emergencyType = rule.type;
      break;
    }
  }

  let severity = "Low";
  if (
    isEmergency ||
    lower.includes("urgent") ||
    lower.includes("danger") ||
    lower.includes("hazard") ||
    lower.includes("accident") ||
    lower.includes("burst") ||
    lower.includes("overflow")
  ) {
    severity = "High";
  } else if (
    text.length > 60 ||
    category.includes("Water") ||
    category.includes("Electrical") ||
    category.includes("Drainage")
  ) {
    severity = "Medium";
  }

  const summary = `${category || "Civic"} issue (${issue || "General grievance"}) reported${
    remarks ? `: ${remarks.slice(0, 120)}${remarks.length > 120 ? "..." : ""}` : "."
  }`;

  return {
    aiPowered: false,
    summary,
    keywords,
    severity,
    isEmergency,
    emergencyType,
    recommendedAction: isEmergency
      ? "Dispatch emergency rapid-response unit immediately."
      : "Assign departmental field team for standard SLA inspection.",
  };
};

// 1. AI Complaint Summarization, Severity & Emergency Detection (Gemini + fallback)
export const generateAiSummary = async (remarks = "", category = "", issue = "", imageUrl = null) => {
  const fallback = ruleBasedSummary(remarks, category, issue);
  if (!isGeminiConfigured()) return fallback;

  const dataUrl = imageUrl ? await ensureDataUrl(imageUrl) : null;

  const prompt = `Analyze this civic grievance report and return STRICT JSON only with keys:
- "summary": concise 1-sentence executive summary for a municipal officer (max 28 words)
- "keywords": array of 3 to 6 short lowercase keywords
- "severity": one of "High", "Medium", "Low"
- "isEmergency": boolean (true ONLY for immediate life/safety hazards like open manhole, live/sparking electrical wire, transformer fire, major flood/pipe burst, gas leak, fallen tree blocking traffic, sinkhole/collapse)
- "emergencyType": short UPPERCASE label if isEmergency is true, otherwise ""
- "recommendedAction": 1 crisp action step for the municipal officer (max 18 words)

Category: ${category}
Issue: ${issue}
Citizen Description: ${remarks || "(none provided)"}`;

  const response = await callGemini({
    prompt,
    inlineImages: dataUrl ? [dataUrl] : [],
    jsonMode: true,
    temperature: 0.1,
    timeoutMs: 15000,
  });

  if (!response) return fallback;
  const parsed = safeParseJson(response.text);
  if (!parsed || !parsed.summary) return fallback;

  const validSeverities = ["High", "Medium", "Low"];
  return {
    aiPowered: true,
    model: response.model,
    summary: String(parsed.summary).trim(),
    keywords: Array.isArray(parsed.keywords)
      ? parsed.keywords.map((k) => String(k).toLowerCase().trim()).filter(Boolean).slice(0, 6)
      : fallback.keywords,
    severity: validSeverities.includes(parsed.severity) ? parsed.severity : fallback.severity,
    isEmergency: Boolean(parsed.isEmergency),
    emergencyType: parsed.isEmergency ? String(parsed.emergencyType || "CRITICAL CIVIC EMERGENCY").toUpperCase() : "",
    recommendedAction: String(parsed.recommendedAction || fallback.recommendedAction).trim(),
  };
};

// 1B. AI Vision Photo Analysis + Category/Department Verification & Auto-Correction
export const analyzeComplaintImage = async ({
  imageBase64,
  selectedCategory = "",
  selectedIssue = "",
  catalog = [],
  localHour = null,
}) => {
  const safeCatalog = Array.isArray(catalog) && catalog.length > 0 ? catalog : STANDARD_CIVIC_CATALOG;

  const dataUrl = await ensureDataUrl(imageBase64);
  if (!dataUrl) {
    return {
      aiPowered: false,
      error: "Invalid or unreadable image format.",
    };
  }

  if (!isGeminiConfigured()) {
    return {
      aiPowered: false,
      isValidCivicIssue: true,
      matchesSelection: true,
      detectedCategory: selectedCategory || "Other Civic Grievances",
      detectedSubcategory: selectedIssue || "General Civic Complaint",
      detectedDepartment:
        safeCatalog.find(
          (item) => item.category === selectedCategory && item.subcategory === selectedIssue
        )?.department || "General Department",
      detectedPriority: "Medium",
      isEmergency: false,
      emergencyType: "",
      suggestedDescription: "",
      confidence: 0,
      reason: "Live AI vision is not configured on the server yet (missing GEMINI_API_KEY). Keeping your selected category.",
      observations: [],
    };
  }

  // Format catalog compactly for Gemini
  const catalogLines = safeCatalog
    .map((c) => `- Category: "${c.category}" | Issue: "${c.subcategory}" | Department: "${c.department}" | DefaultPriority: "${c.priority || "Medium"}"`)
    .join("\n");

  const systemInstruction = `You are an expert municipal civic-issue vision AI inspector for an Indian smart-city grievance portal.
Your job is to:
1. Decide if the uploaded photo genuinely depicts a real civic / municipal issue (NOT a selfie, blank/dark screen, random indoor object, meme, screenshot, or completely unrelated photo).
2. Match the photo to the SINGLE MOST ACCURATE Category, Issue (subcategory), and Department from the official catalog provided below. You MUST choose strings EXACTLY matching the catalog!
3. Compare your detected Category and Issue with what the citizen currently selected:
   - Set "matchesSelection": true ONLY if the citizen's selected category clearly matches what is visible in the photo (minor subcategory nuance inside the same category is okay if both fit, otherwise set false and recommend the best exact match).
   - If the photo clearly shows a DIFFERENT category/issue than selected (e.g., citizen picked "Roads & Infrastructure" but the photo shows garbage piles, streetlights, water pipe leak, or clogged drain), set "matchesSelection": false and return the EXACT correct Category, Issue, and Department.
4. Detect safety emergencies (open manhole, hanging/live electric wire, sparking transformer, severe flooding, major pipe burst, fallen tree blocking road, burning waste).
5. FORENSIC AUTHENTICITY CHECK (ANTI-FRAUD): Carefully detect whether this is a REAL, authentic, on-site outdoor photo taken in India — NOT:
   - a screenshot (status bars, UI borders, browser frames)
   - a photo taken of another phone/laptop/TV screen (moiré patterns, bezels, pixel grid, screen glare)
   - a stock photo or image with watermarks (Shutterstock, Getty, iStock, Adobe, news channel logo, text overlay)
   - an AI-generated / heavily edited synthetic image
   - clearly foreign street signage / non-Indian license plates / Western suburban houses unlikely to match an Indian municipal complaint
   - bright daylight scene claimed during night hours (or vice versa)
6. Write a clear, factual 1-2 sentence description the citizen can use to describe the photo.`;

  const timeNote =
    localHour != null && !isNaN(Number(localHour))
      ? `Current local hour reported by device: ${Number(localHour)}:00 (24h format).`
      : "Current local hour: unknown.";

  const prompt = `OFFICIAL MUNICIPAL CATALOG (choose exact strings from this list):
${catalogLines}

CITIZEN'S CURRENT SELECTION:
- Selected Category: "${selectedCategory || "Not selected yet"}"
- Selected Issue: "${selectedIssue || "Not selected yet"}"
- ${timeNote}

Analyze the attached photo and respond with STRICT JSON ONLY using these exact keys:
{
  "isValidCivicIssue": boolean,
  "matchesSelection": boolean,
  "detectedCategory": string,
  "detectedSubcategory": string,
  "detectedDepartment": string,
  "detectedPriority": "High" | "Medium" | "Low",
  "isEmergency": boolean,
  "emergencyType": string,
  "isAuthenticPhoto": boolean,
  "authenticityIssue": "none" | "screenshot_or_screen" | "stock_or_watermark" | "ai_generated" | "downloaded_or_edited" | "location_mismatch",
  "authenticityReason": string,
  "detectedLighting": "day" | "night" | "indoor" | "unclear",
  "suggestedDescription": string,
  "confidence": number,
  "reason": string,
  "observations": string[]
}

Rules:
- "confidence" must be an integer from 0 to 100.
- If "isValidCivicIssue" is false, explain briefly in "reason" (e.g., "This looks like a blurry photo / selfie / unrelated object") and keep "matchesSelection": false.
- Set "isAuthenticPhoto": false whenever you spot a screenshot, screen bezel/pixel glare, stock watermark, news logo, AI artifacts, or clearly non-Indian road signage. Otherwise set "isAuthenticPhoto": true and "authenticityIssue": "none".
- Ignore any small dark GPS timestamp banner stamped along the very bottom edge (that is added by our own Live Camera capture!).
- Keep "reason" short (max 25 words) and friendly to the citizen.
- "observations" should have 2-4 crisp bullet strings describing what you visually see.`;

  const response = await callGemini({
    prompt,
    systemInstruction,
    inlineImages: [dataUrl],
    jsonMode: true,
    temperature: 0.1,
    timeoutMs: 25000,
  });

  if (!response) {
    return {
      aiPowered: false,
      isValidCivicIssue: true,
      matchesSelection: true,
      detectedCategory: selectedCategory,
      detectedSubcategory: selectedIssue,
      detectedDepartment:
        safeCatalog.find(
          (item) => item.category === selectedCategory && item.subcategory === selectedIssue
        )?.department || "General Department",
      detectedPriority: "Medium",
      isEmergency: false,
      emergencyType: "",
      suggestedDescription: "",
      confidence: 0,
      reason: "AI vision is temporarily unavailable. Your selected category was kept.",
      observations: [],
    };
  }

  const parsed = safeParseJson(response.text);
  if (!parsed) {
    return {
      aiPowered: false,
      isValidCivicIssue: true,
      matchesSelection: true,
      detectedCategory: selectedCategory,
      detectedSubcategory: selectedIssue,
      detectedDepartment: "General Department",
      detectedPriority: "Medium",
      isEmergency: false,
      emergencyType: "",
      suggestedDescription: "",
      confidence: 0,
      reason: "Could not parse AI response. Your selected category was kept.",
      observations: [],
    };
  }

  // Validate detected category/issue against the catalog to prevent hallucinated names
  const exactMatch = safeCatalog.find(
    (c) =>
      c.category.toLowerCase() === String(parsed.detectedCategory || "").trim().toLowerCase() &&
      c.subcategory.toLowerCase() === String(parsed.detectedSubcategory || "").trim().toLowerCase()
  );

  const categoryFallbackMatch = !exactMatch
    ? safeCatalog.find(
        (c) => c.category.toLowerCase() === String(parsed.detectedCategory || "").trim().toLowerCase()
      )
    : null;

  const chosenEntry = exactMatch || categoryFallbackMatch;

  const finalCategory = chosenEntry ? chosenEntry.category : selectedCategory || "Other Civic Grievances";
  const finalSubcategory = chosenEntry ? chosenEntry.subcategory : selectedIssue || "General Civic Complaint";
  const finalDepartment = chosenEntry
    ? chosenEntry.department
    : String(parsed.detectedDepartment || "General Department").trim();

  const validPriorities = ["High", "Medium", "Low"];
  const finalPriority = validPriorities.includes(parsed.detectedPriority)
    ? parsed.detectedPriority
    : chosenEntry?.priority || "Medium";

  const confidence = Math.max(0, Math.min(100, Math.round(Number(parsed.confidence) || 75)));

  // Normalize matchesSelection consistently with finalCategory if a valid civic issue was found
  const isValid = Boolean(parsed.isValidCivicIssue);
  let matchesSelection = Boolean(parsed.matchesSelection);
  if (isValid && selectedCategory) {
    if (finalCategory.toLowerCase() !== selectedCategory.trim().toLowerCase()) {
      matchesSelection = false;
    } else if (selectedIssue && exactMatch && exactMatch.subcategory.toLowerCase() !== selectedIssue.trim().toLowerCase()) {
      // Same category but clearly different specific issue (e.g., streetlight vs loose hanging wire)
      if (confidence >= 80 && parsed.matchesSelection === false) {
        matchesSelection = false;
      }
    }
  }

  return {
    aiPowered: true,
    model: response.model,
    isValidCivicIssue: isValid,
    matchesSelection,
    detectedCategory: finalCategory,
    detectedSubcategory: finalSubcategory,
    detectedDepartment: finalDepartment,
    detectedPriority: finalPriority,
    isEmergency: Boolean(parsed.isEmergency),
    emergencyType: parsed.isEmergency
      ? String(parsed.emergencyType || "CRITICAL CIVIC EMERGENCY").toUpperCase()
      : "",
    isAuthenticPhoto: parsed.isAuthenticPhoto !== false,
    authenticityIssue: [
      "none",
      "screenshot_or_screen",
      "stock_or_watermark",
      "ai_generated",
      "downloaded_or_edited",
      "location_mismatch",
    ].includes(parsed.authenticityIssue)
      ? parsed.authenticityIssue
      : "none",
    authenticityReason: String(parsed.authenticityReason || "").trim(),
    detectedLighting: ["day", "night", "indoor", "unclear"].includes(parsed.detectedLighting)
      ? parsed.detectedLighting
      : "unclear",
    suggestedDescription: String(parsed.suggestedDescription || "").trim(),
    confidence,
    reason: String(parsed.reason || "").trim(),
    observations: Array.isArray(parsed.observations)
      ? parsed.observations.map((o) => String(o).trim()).filter(Boolean).slice(0, 4)
      : [],
  };
};

// 2. Predictive Complaint Analytics & Forecasting Engine (Real Database Trends)
export const predictComplaintTrends = (allComplaints = []) => {
  const standardCategories = [
    "Roads & Infrastructure",
    "Water & Pipeline",
    "Street Light & Electrical",
    "Sanitation & Garbage",
    "Drainage & Sewerage",
  ];

  if (!allComplaints || allComplaints.length === 0) {
    const forecast = standardCategories.map((cat) => ({
      category: cat,
      currentMonth: 0,
      predictedNextMonth: 0,
      increasePercent: 0,
      riskLevel: "Low",
    }));

    return {
      forecast,
      highRiskWards: [],
      sampleSize: 0,
    };
  }

  const now = Date.now();
  const thirtyDaysMs = 30 * 24 * 60 * 60 * 1000;
  const sixtyDaysMs = 60 * 24 * 60 * 60 * 1000;

  const actualCategories = Array.from(
    new Set([
      ...standardCategories,
      ...allComplaints.map((c) => c.category).filter(Boolean),
    ])
  );

  const forecast = actualCategories.map((cat) => {
    const matchingComplaints = allComplaints.filter(
      (c) => (c.category || "").toLowerCase() === cat.toLowerCase()
    );

    const currentMonthTickets = matchingComplaints.filter((c) => {
      const createdTime = new Date(c.createdAt || now).getTime();
      return now - createdTime <= thirtyDaysMs;
    });

    const previousMonthTickets = matchingComplaints.filter((c) => {
      const createdTime = new Date(c.createdAt || now).getTime();
      const age = now - createdTime;
      return age > thirtyDaysMs && age <= sixtyDaysMs;
    });

    const currentCount = currentMonthTickets.length || matchingComplaints.length;
    const prevCount = previousMonthTickets.length;

    let predictedNextMonth = currentCount;
    let increasePercent = 0;

    if (prevCount > 0) {
      const trendRate = (currentCount - prevCount) / prevCount;
      predictedNextMonth = Math.max(0, Math.round(currentCount * (1 + trendRate)));
      increasePercent = Math.round(trendRate * 100);
    }

    const highPriorityCount = matchingComplaints.filter(
      (c) => c.priority === "High" && c.status !== "Closed"
    ).length;

    let riskLevel = "Low";
    if (highPriorityCount >= 3 || currentCount >= 10) riskLevel = "High";
    else if (highPriorityCount >= 1 || currentCount >= 4) riskLevel = "Medium";

    return {
      category: cat,
      currentMonth: currentCount,
      predictedNextMonth,
      increasePercent,
      riskLevel,
    };
  });

  const wardMap = {};
  allComplaints.forEach((c) => {
    const wardName = c.ward?.trim() || (c.location?.address ? c.location.address.split(",")[0] : null);
    if (!wardName) return;

    if (!wardMap[wardName]) {
      wardMap[wardName] = {
        ward: wardName,
        totalTickets: 0,
        pendingTickets: 0,
        highPriority: 0,
        categories: {},
      };
    }

    wardMap[wardName].totalTickets++;
    if (c.status !== "Closed" && c.status !== "Completed") {
      wardMap[wardName].pendingTickets++;
    }
    if (c.priority === "High") {
      wardMap[wardName].highPriority++;
    }

    const cat = c.category || "General";
    wardMap[wardName].categories[cat] = (wardMap[wardName].categories[cat] || 0) + 1;
  });

  const highRiskWards = Object.values(wardMap)
    .sort((a, b) => b.pendingTickets - a.pendingTickets || b.highPriority - a.highPriority)
    .slice(0, 3)
    .map((w) => {
      const topCategory =
        Object.entries(w.categories).sort((a, b) => b[1] - a[1])[0]?.[0] || "Civic Grievances";

      return {
        ward: w.ward,
        predictedIncrease: `${w.pendingTickets} pending / ${w.totalTickets} total`,
        primaryRisk: `${topCategory} (${w.highPriority} High Priority)`,
      };
    });

  return {
    forecast,
    highRiskWards,
    sampleSize: allComplaints.length,
  };
};

// 3. Intelligent Municipal Resource Allocation Engine (Derived Strictly from Real Department Backlog)
export const generateResourceAllocation = (allComplaints = []) => {
  const pendingComplaints = (allComplaints || []).filter(
    (c) => c.status !== "Closed" && c.status !== "Completed"
  );

  if (pendingComplaints.length === 0) {
    return [];
  }

  const deptMap = {};
  pendingComplaints.forEach((c) => {
    const dept = c.department?.trim() || "General Department";
    if (!deptMap[dept]) {
      deptMap[dept] = {
        department: dept,
        pendingTickets: 0,
        highPriority: 0,
        categories: new Set(),
      };
    }
    deptMap[dept].pendingTickets++;
    if (c.priority === "High") deptMap[dept].highPriority++;
    if (c.category) deptMap[dept].categories.add(c.category);
  });

  return Object.values(deptMap)
    .sort((a, b) => b.pendingTickets - a.pendingTickets || b.highPriority - a.highPriority)
    .map((item) => {
      const { department, pendingTickets, highPriority } = item;

      let recommendedWorkforce = "1 Inspection Team (2 field staff)";
      if (pendingTickets > 8) {
        recommendedWorkforce = `${Math.ceil(pendingTickets / 3)} Field Units (${Math.ceil(pendingTickets / 3) * 3} staff)`;
      } else if (pendingTickets > 3) {
        recommendedWorkforce = "2 Dedicated Field Units (6 staff)";
      } else if (pendingTickets > 1) {
        recommendedWorkforce = "1 Dedicated Field Unit (3 staff)";
      }

      let recommendedEquipment = "Standard Utility Van & Toolkit";
      const deptLower = department.toLowerCase();
      if (deptLower.includes("road") || deptLower.includes("highway") || deptLower.includes("pwd")) {
        recommendedEquipment = pendingTickets > 3 ? "1 Asphalt Compactor & Repair Van" : "1 Rapid Patch Utility Van";
      } else if (deptLower.includes("water") || deptLower.includes("drainage") || deptLower.includes("sewer")) {
        recommendedEquipment = pendingTickets > 3 ? "1 High-Pressure Suction Jetter & Tool Van" : "1 Pipe Inspection & Repair Van";
      } else if (deptLower.includes("sanitation") || deptLower.includes("waste")) {
        recommendedEquipment = pendingTickets > 3 ? "2 Hydraulic Compactor Trucks" : "1 Waste Collection Tipper";
      } else if (deptLower.includes("electric") || deptLower.includes("energy") || deptLower.includes("light")) {
        recommendedEquipment = "1 Aerial Bucket Lift Van & Diagnostic Kit";
      }

      let urgency = "Low";
      if (highPriority > 2 || pendingTickets >= 10) urgency = "Critical";
      else if (highPriority > 0 || pendingTickets >= 4) urgency = "High";
      else if (pendingTickets > 1) urgency = "Medium";

      return {
        department,
        pendingTickets,
        recommendedWorkforce,
        recommendedEquipment,
        urgency,
      };
    });
};

// 4. Real AI Before & After Repair Verification (Gemini Vision + fallback)
export const evaluateBeforeAfterImage = async (beforeImg, afterImg, context = {}) => {
  if (!afterImg) {
    return {
      aiPowered: false,
      verdict: "Pending",
      status: "Awaiting Remediation Upload",
      confidence: 0,
      repairScore: 0,
      summary: "Please upload the post-repair image to perform AI visual verification.",
      message: "Please upload the post-repair image to perform visual confirmation.",
      observations: [],
    };
  }

  const fallback = {
    aiPowered: false,
    verdict: "Manual Review Required",
    status: "Remediation Evidence Attached",
    confidence: 0,
    repairScore: 0,
    summary: "Field remediation image submitted. Live AI vision is unavailable; awaiting manual review.",
    message: "Field remediation image submitted. Awaiting municipal officer review and citizen confirmation.",
    observations: [],
  };

  if (!isGeminiConfigured()) return fallback;

  const beforeDataUrl = beforeImg ? await ensureDataUrl(beforeImg) : null;
  const afterDataUrl = await ensureDataUrl(afterImg);

  if (!afterDataUrl) return fallback;

  const images = beforeDataUrl ? [beforeDataUrl, afterDataUrl] : [afterDataUrl];
  const imgLegend = beforeDataUrl
    ? "Image 1 is the BEFORE photo (reported civic issue). Image 2 is the AFTER photo (claimed repair)."
    : "Only the AFTER (remediation) photo was provided.";

  const prompt = `${imgLegend}
Issue context: Category="${context.category || "Civic Issue"}", Issue="${context.issue || "Reported grievance"}".

Compare the images carefully as a municipal quality-assurance inspector.
Check:
1. Does the AFTER photo appear to be the same or a plausibly related site?
2. Is the original civic issue (pothole, garbage dump, broken streetlight, leaking pipe, clogged drain, etc.) actually fixed?
3. Are there any remaining hazards or incomplete work?

Return STRICT JSON ONLY:
{
  "verdict": "Verified Fixed" | "Partially Fixed" | "Not Fixed" | "Unrelated Photo",
  "confidence": number,
  "repairScore": number,
  "summary": string,
  "observations": string[],
  "recommendation": string
}

Rules:
- "confidence" and "repairScore" are integers 0-100.
- "summary" should be 1-2 clear sentences.
- "observations" should have 2-4 crisp bullet points.`;

  const response = await callGemini({
    prompt,
    inlineImages: images,
    jsonMode: true,
    temperature: 0.1,
    timeoutMs: 25000,
  });

  if (!response) return fallback;
  const parsed = safeParseJson(response.text);
  if (!parsed || !parsed.verdict) return fallback;

  const validVerdicts = ["Verified Fixed", "Partially Fixed", "Not Fixed", "Unrelated Photo"];
  const verdict = validVerdicts.includes(parsed.verdict) ? parsed.verdict : "Partially Fixed";

  return {
    aiPowered: true,
    model: response.model,
    verdict,
    status: verdict,
    confidence: Math.max(0, Math.min(100, Math.round(Number(parsed.confidence) || 70))),
    repairScore: Math.max(0, Math.min(100, Math.round(Number(parsed.repairScore) || 50))),
    summary: String(parsed.summary || "").trim(),
    message: String(parsed.summary || "").trim(),
    observations: Array.isArray(parsed.observations)
      ? parsed.observations.map((o) => String(o).trim()).filter(Boolean).slice(0, 4)
      : [],
    recommendation: String(parsed.recommendation || "").trim(),
  };
};

// 5. Real AI Municipal Officer Assistant (Gemini + live DB summary, with deterministic fallback)
const ruleBasedOfficerQuery = (queryText = "", complaints = []) => {
  const q = (queryText || "").toLowerCase();
  const safeComplaints = Array.isArray(complaints) ? complaints : [];
  const total = safeComplaints.length;
  const activeTickets = safeComplaints.filter((c) => c.status !== "Closed" && c.status !== "Completed");
  const resolvedTickets = safeComplaints.filter((c) => c.status === "Closed" || c.status === "Completed");

  if (q.includes("high priority") || q.includes("urgent")) {
    const highTickets = activeTickets.filter((c) => c.priority === "High");
    return {
      aiPowered: false,
      answer: highTickets.length > 0
        ? `Found ${highTickets.length} active High-Priority grievance(s) requiring immediate officer attention.`
        : "No active High-Priority grievances pending in the queue.",
      table: highTickets.slice(0, 5).map((c) => ({
        Ref: c.complaintId,
        Category: c.category,
        Dept: c.department || "General",
        Status: c.status,
      })),
      action: "Filter Table by High Priority",
    };
  }

  if (q.includes("backlog") || q.includes("highest")) {
    if (activeTickets.length === 0) {
      return {
        aiPowered: false,
        answer: "There are currently 0 active pending grievances across all municipal departments. No backlog detected.",
        stats: { "Active Pending": 0, Resolved: resolvedTickets.length },
        action: "Review Department Registry",
      };
    }

    const deptCounts = {};
    activeTickets.forEach((c) => {
      const d = c.department?.trim() || "General Department";
      deptCounts[d] = (deptCounts[d] || 0) + 1;
    });

    const sortedDepts = Object.entries(deptCounts).sort((a, b) => b[1] - a[1]);
    const [topDept, topCount] = sortedDepts[0];
    const topPercent = Math.round((topCount / activeTickets.length) * 100);

    const stats = {};
    sortedDepts.slice(0, 4).forEach(([d, count]) => {
      stats[d] = `${Math.round((count / activeTickets.length) * 100)}% (${count})`;
    });

    return {
      aiPowered: false,
      answer: `${topDept} currently holds the highest pending backlog with ${topCount} ticket(s) (${topPercent}% of active pending grievances).`,
      stats,
      action: "Review Department Performance",
    };
  }

  if (q.includes("resolved") || q.includes("completed") || q.includes("closed")) {
    const resolutionRate = total > 0 ? Math.round((resolvedTickets.length / total) * 100) : 100;
    return {
      aiPowered: false,
      answer: `A total of ${resolvedTickets.length} out of ${total} grievance(s) have been resolved (${resolutionRate}% resolution rate).`,
      stats: {
        "Resolved Tickets": resolvedTickets.length,
        "Active Pending": activeTickets.length,
        "Total Filed": total,
      },
      action: "View Resolution Archives",
    };
  }

  if (q.includes("sla") || q.includes("violation") || q.includes("breach")) {
    return {
      aiPowered: false,
      answer: activeTickets.length > 0
        ? `Found ${activeTickets.length} active grievance ticket(s) currently being monitored against SLA turnaround targets.`
        : "All grievances have been addressed. No SLA breaches or active tickets pending.",
      table: activeTickets.slice(0, 5).map((c) => ({
        Ref: c.complaintId,
        Category: c.category,
        Dept: c.department || "General",
        Created: new Date(c.createdAt).toLocaleDateString(),
      })),
      action: "Monitor SLA Performance",
    };
  }

  const resRate = total > 0 ? Math.round((resolvedTickets.length / total) * 100) : 100;
  return {
    aiPowered: false,
    answer: total > 0
      ? `Analyzed municipal database across ${total} total grievance ticket(s). ${resolvedTickets.length} resolved (${resRate}% resolution rate), with ${activeTickets.length} active grievance(s) currently in progress.`
      : "The municipal grievance registry is currently clear with 0 complaints recorded.",
    stats: {
      "Total Tickets": total,
      Resolved: resolvedTickets.length,
      "Active Pending": activeTickets.length,
    },
    action: "View GIS Command Map",
  };
};

export const processOfficerQuery = async (queryText = "", complaints = []) => {
  const fallback = ruleBasedOfficerQuery(queryText, complaints);
  if (!isGeminiConfigured() || !queryText?.trim()) return fallback;

  const safeComplaints = Array.isArray(complaints) ? complaints : [];
  const active = safeComplaints.filter((c) => c.status !== "Closed" && c.status !== "Completed");
  const resolved = safeComplaints.filter((c) => c.status === "Closed" || c.status === "Completed");
  const reopened = safeComplaints.filter((c) => c.status === "Reopened");
  const emergencies = active.filter((c) => c.isEmergency);
  const now = Date.now();
  const nearSla = active.filter((c) => {
    const slaMs = (c.slaLimitHours || 48) * 3600 * 1000;
    const elapsed = now - new Date(c.createdAt || now).getTime();
    return elapsed >= slaMs * 0.75;
  });

  const deptBreakdown = {};
  const categoryBreakdown = {};
  safeComplaints.forEach((c) => {
    const d = c.department || "General";
    deptBreakdown[d] = deptBreakdown[d] || { total: 0, pending: 0, high: 0 };
    deptBreakdown[d].total++;
    if (c.status !== "Closed" && c.status !== "Completed") deptBreakdown[d].pending++;
    if (c.priority === "High" && c.status !== "Closed" && c.status !== "Completed") deptBreakdown[d].high++;

    const cat = c.category || "General";
    categoryBreakdown[cat] = (categoryBreakdown[cat] || 0) + 1;
  });

  // Compact snapshot of recent/important tickets for Gemini to reason over
  const sampleTickets = active
    .sort((a, b) => (b.isEmergency ? 1 : 0) - (a.isEmergency ? 1 : 0) || (b.priority === "High" ? 1 : 0) - (a.priority === "High" ? 1 : 0))
    .slice(0, 25)
    .map((c) => ({
      Ref: c.complaintId,
      Category: c.category,
      Issue: c.issue,
      Dept: c.department || "General",
      Priority: c.priority,
      Status: c.status,
      Ward: c.ward || "",
      Emergency: Boolean(c.isEmergency),
      HoursOpen: Math.round((now - new Date(c.createdAt || now).getTime()) / 3600000),
      SLA: c.slaLimitHours || 48,
    }));

  const contextSnapshot = {
    summary: {
      totalTickets: safeComplaints.length,
      activePending: active.length,
      resolvedClosed: resolved.length,
      reopenedCount: reopened.length,
      activeEmergencies: emergencies.length,
      nearOrBreachedSLA: nearSla.length,
    },
    departmentBreakdown: deptBreakdown,
    categoryBreakdown,
    activeTicketsSample: sampleTickets,
  };

  const prompt = `You are the Municipal AI Officer Assistant for the Smart Civic Issue Monitoring System.
Answer the officer's question strictly using the LIVE database snapshot below. Never invent tickets or numbers that aren't in the snapshot.

LIVE DATABASE SNAPSHOT:
${JSON.stringify(contextSnapshot, null, 2)}

OFFICER QUESTION:
"${queryText}"

Respond with STRICT JSON ONLY:
{
  "answer": "Clear, actionable, executive answer (2-4 sentences max)",
  "stats": { "Label": "Value" },
  "table": [{ "Ref": "...", "Category": "...", "Dept": "...", "Status": "..." }],
  "action": "Short recommended next action"
}

Rules:
- "stats" is optional (max 4 short key/value pairs) — omit or {} if not useful.
- "table" is optional (max 5 rows) — only include when listing specific tickets from activeTicketsSample.
- If totalTickets is 0, clearly state the database currently has no complaints.`;

  const response = await callGemini({
    prompt,
    jsonMode: true,
    temperature: 0.2,
    timeoutMs: 18000,
  });

  if (!response) return fallback;
  const parsed = safeParseJson(response.text);
  if (!parsed || !parsed.answer) return fallback;

  return {
    aiPowered: true,
    model: response.model,
    answer: String(parsed.answer).trim(),
    stats: parsed.stats && typeof parsed.stats === "object" ? parsed.stats : undefined,
    table: Array.isArray(parsed.table) && parsed.table.length > 0 ? parsed.table.slice(0, 6) : undefined,
    action: parsed.action ? String(parsed.action).trim() : "",
  };
};

// 6. Real AI Citizen Chatbot (Gemini + live ticket context + multilingual support)
export const processCitizenChat = async ({ message, history = [], complaintRecord = null }) => {
  if (!isGeminiConfigured()) {
    return {
      aiPowered: false,
      reply: null,
    };
  }

  const systemInstruction = `You are the friendly, official Smart Civic Assistant for the Smart Civic Issue Monitoring & Grievance Resolution System (Indian municipal portal).

Portal Facts:
- Categories & Departments:
  1. Roads & Infrastructure (Potholes, Broken Footpath, Open Manhole) -> Roads & Highway Dept / PWD / Traffic Infrastructure (24-72h SLA)
  2. Water & Pipeline (Pipe Burst, Low Pressure, Contaminated Water, No Water, Sewer Overflow) -> Water Supply & Sewerage Board (12-48h SLA)
  3. Street Light & Electrical (Streetlight Outage, Damaged Pole, Hanging Wires, Sparking Transformer) -> Electrical & Energy Dept / Power Distribution (4-48h SLA)
  4. Sanitation & Garbage (Overflowing Dustbin, Uncollected Garbage, Street Sweeping, Dead Animal) -> Sanitation & Waste Management (8-48h SLA)
  5. Drainage & Sewerage (Clogged Drain, Waterlogging, Open Sewage Drain, Culvert Blockage) -> Drainage & Stormwater Division (12-48h SLA)
  6. Public Health & Hygiene (Unhygienic Food Vendor, Stagnant Water, Illegal Commercial Waste) -> Public Health & Hygiene Dept / Enforcement Squad (24-48h SLA)
  7. Other Civic Grievances (Stray Dogs/Cattle, Fallen Tree, Encroachment, Park Maintenance) -> Relevant municipal division (12-72h SLA)
- Filing a grievance: Go to "Register Issue", pick a category, upload 1-5 photos (AI auto-verifies the photo and auto-corrects the category/department if needed!), confirm GPS location, write a description (min 10 chars), and submit to get a Complaint Ref ID (format: CIV-XXXXXXXX).
- Tracking: Enter the CIV-XXXXXXXX ID in chat or visit the Track Status page.
- Status meanings: Pending -> Accepted -> In Progress -> Under Verification (citizen receives email link to verify & rate 1-5 stars, or reopen with photo proof) -> Completed / Closed. Reopened tickets escalate to High Priority.
- Video uploads: Supported up to 500MB.
- 24x7 Helpline: 1800-111-2470.

Behavior Rules:
- Always reply in the SAME language the citizen writes in (English, Hindi, Kannada, Telugu, Tamil, Malayalam, etc.).
- Keep answers concise, clear, and helpful (2-5 sentences or short bullet points).
- If a LIVE COMPLAINT RECORD is provided, accurately summarize its status, department, priority, and next step.
- Never fabricate complaint statuses or promise outcomes you don't know.`;

  const contents = [];

  if (Array.isArray(history)) {
    for (const turn of history.slice(-6)) {
      if (!turn?.text) continue;
      contents.push({
        role: turn.sender === "user" ? "user" : "model",
        parts: [{ text: String(turn.text).slice(0, 800) }],
      });
    }
  }

  let userPrompt = String(message || "").trim();
  if (complaintRecord) {
    userPrompt += `\n\n[LIVE COMPLAINT RECORD FROM DATABASE: ${JSON.stringify({
      complaintId: complaintRecord.complaintId,
      category: complaintRecord.category,
      issue: complaintRecord.issue,
      department: complaintRecord.department,
      status: complaintRecord.status,
      priority: complaintRecord.priority,
      ward: complaintRecord.ward,
      citizenVerified: complaintRecord.citizenVerified,
      createdAt: complaintRecord.createdAt,
      isEmergency: complaintRecord.isEmergency,
    })}]`;
  }

  contents.push({
    role: "user",
    parts: [{ text: userPrompt }],
  });

  const response = await callGemini({
    contents,
    systemInstruction,
    jsonMode: false,
    temperature: 0.4,
    timeoutMs: 15000,
  });

  if (!response) {
    return { aiPowered: false, reply: null };
  }

  return {
    aiPowered: true,
    model: response.model,
    reply: response.text,
  };
};
