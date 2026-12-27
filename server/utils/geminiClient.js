// Shared Google Gemini REST client (zero external dependencies, uses Node built-in fetch)
// Requires GEMINI_API_KEY in environment (server/.env locally or Render Environment Variables).
// Automatically discovers live Flash models via ListModels so outdated model IDs never break.

const STATIC_FALLBACK_MODELS = [
  "gemini-2.5-flash",
  "gemini-2.5-flash-lite",
  "gemini-2.0-flash",
];

let lastGeminiError = null;
let lastGeminiAttempts = [];
let lastWorkingModel = null;
let cachedModels = null;
let cachedModelsAt = 0;
const MODELS_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour

const redactSecrets = (text = "") =>
  String(text).replace(/AQ\.[A-Za-z0-9._-]+|AIza[A-Za-z0-9_-]+/g, "[REDACTED]");

export const getLastGeminiStatus = () => ({
  lastWorkingModel,
  lastGeminiError,
  lastGeminiAttempts,
  discoveredModels: cachedModels || [],
});

export const isGeminiConfigured = () => Boolean(process.env.GEMINI_API_KEY?.trim());

export const getActiveGeminiModel = () =>
  lastWorkingModel || process.env.GEMINI_MODEL?.trim() || cachedModels?.[0] || STATIC_FALLBACK_MODELS[0];

/**
 * Dynamically fetch models enabled for the configured GEMINI_API_KEY and rank Flash models first.
 */
export const discoverGeminiModels = async (apiKey) => {
  const now = Date.now();
  if (cachedModels && cachedModels.length > 0 && now - cachedModelsAt < MODELS_CACHE_TTL_MS) {
    return cachedModels;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);

  try {
    const res = await fetch("https://generativelanguage.googleapis.com/v1beta/models", {
      headers: { "x-goog-api-key": apiKey },
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      lastGeminiError = {
        model: "ListModels",
        status: res.status,
        message: redactSecrets(errText).slice(0, 300),
        at: new Date().toISOString(),
      };
      return STATIC_FALLBACK_MODELS;
    }

    const data = await res.json();
    const models = Array.isArray(data?.models) ? data.models : [];

    // Keep text+vision Gemini models that support generateContent (exclude embeddings, tts, image-gen, robotics, audio-only)
    const usable = models
      .filter((m) => {
        const methods = m?.supportedGenerationMethods || [];
        const name = (m?.name || "").toLowerCase();
        if (!methods.includes("generateContent")) return false;
        if (!name.includes("gemini")) return false;
        if (
          name.includes("embedding") ||
          name.includes("tts") ||
          name.includes("imagen") ||
          name.includes("image") ||
          name.includes("veo") ||
          name.includes("audio") ||
          name.includes("live") ||
          name.includes("robotics") ||
          name.includes("computer-use")
        ) {
          return false;
        }
        return true;
      })
      .map((m) => m.name.replace(/^models\//, ""));

    // Rank fast, reliable, free-tier-friendly models FIRST:
    // 1) *-flash-lite (ultra-fast, highest free quota, great vision & chat)
    // 2) gemini-2.5-flash (proven fast & accurate)
    // 3) gemini-3.x-flash (fallback, newer reasoning models can be slower)
    const scoreModel = (name) => {
      const n = name.toLowerCase();
      let score = 0;
      const vMatch = n.match(/gemini-(\d+(?:\.\d+)?)/);
      const version = vMatch ? parseFloat(vMatch[1]) : 0;

      if (n.includes("flash-lite")) {
        score += 200 + version * 2;
      } else if (n === "gemini-2.5-flash") {
        score += 180;
      } else if (n.includes("flash")) {
        score += 120 + version;
      } else if (n.includes("pro")) {
        score += 40 + version;
      }

      if (n.includes("exp") || n.includes("preview") || n.includes("thinking")) score -= 30;
      return score;
    };

    const ranked = Array.from(new Set(usable)).sort((a, b) => scoreModel(b) - scoreModel(a));

    if (ranked.length > 0) {
      cachedModels = ranked.slice(0, 8);
      cachedModelsAt = now;
      return cachedModels;
    }
  } catch (err) {
    clearTimeout(timer);
    lastGeminiError = {
      model: "ListModels",
      status: 0,
      message: err.name === "AbortError" ? "Timeout" : err.message,
      at: new Date().toISOString(),
    };
  }

  return STATIC_FALLBACK_MODELS;
};

/**
 * Parse a data URL ("data:image/jpeg;base64,...") into a Gemini inlineData part.
 */
const toInlineDataPart = (input) => {
  if (!input || typeof input !== "string") return null;

  const dataUrlMatch = input.match(/^data:([^;]+);base64,(.+)$/s);
  if (dataUrlMatch) {
    return {
      inlineData: {
        mimeType: dataUrlMatch[1],
        data: dataUrlMatch[2].replace(/\s+/g, ""),
      },
    };
  }

  return null;
};

/**
 * Safely parse JSON returned by an LLM (handles optional markdown code fences).
 */
export const safeParseJson = (text) => {
  if (!text || typeof text !== "string") return null;
  const trimmed = text.trim();

  try {
    return JSON.parse(trimmed);
  } catch {
    const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenceMatch) {
      try {
        return JSON.parse(fenceMatch[1].trim());
      } catch {
        // Fall through
      }
    }

    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    if (start !== -1 && end > start) {
      try {
        return JSON.parse(trimmed.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
};

/**
 * Call Google Gemini generateContent endpoint with dynamic model discovery, fallback, and timeout.
 * Returns { text, model } on success, or null if not configured / failed.
 */
export const callGemini = async ({
  prompt,
  systemInstruction = "",
  inlineImages = [],
  contents = null,
  jsonMode = false,
  temperature = 0.2,
  timeoutMs = 20000,
}) => {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;

  const discovered = await discoverGeminiModels(apiKey);
  const customModel = process.env.GEMINI_MODEL?.trim();
  const candidates = [];
  if (customModel) candidates.push(customModel);
  if (lastWorkingModel && !candidates.includes(lastWorkingModel)) candidates.push(lastWorkingModel);
  for (const m of discovered) {
    if (!candidates.includes(m)) candidates.push(m);
  }
  const modelsToTry = candidates.slice(0, 6);

  // Build request contents
  let requestContents = contents;
  if (!requestContents) {
    const parts = [{ text: prompt }];
    for (const img of inlineImages) {
      const part = toInlineDataPart(img);
      if (part) parts.push(part);
    }
    requestContents = [{ role: "user", parts }];
  }

  const body = {
    contents: requestContents,
    generationConfig: {
      temperature,
      ...(jsonMode ? { responseMimeType: "application/json" } : {}),
    },
  };

  if (systemInstruction) {
    body.systemInstruction = {
      parts: [{ text: systemInstruction }],
    };
  }

  const attempts = [];

  for (const model of modelsToTry) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
      const modelBody = {
        ...body,
        generationConfig: {
          ...body.generationConfig,
          // Disable slow hidden reasoning on 2.5/3.x Flash models so UI responds in 1-3 seconds
          ...(model.includes("2.5-flash") || model.match(/gemini-3\.\d+-flash(?!-lite)/)
            ? { thinkingConfig: { thinkingBudget: 0 } }
            : {}),
        },
      };
      const res = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify(modelBody),
        signal: controller.signal,
      });

      clearTimeout(timer);

      if (!res.ok) {
        const errText = await res.text().catch(() => "");
        const sanitized = redactSecrets(errText).slice(0, 260);
        attempts.push({ model, status: res.status, message: sanitized });
        lastGeminiError = { model, status: res.status, message: sanitized, at: new Date().toISOString() };
        lastGeminiAttempts = attempts;
        console.warn(`Gemini model ${model} returned HTTP ${res.status}:`, sanitized);
        // Retry next model on not found / rate-limited / overloaded / unsupported param
        if ([400, 404, 429, 500, 503].includes(res.status)) {
          continue;
        }
        return null;
      }

      const data = await res.json();
      const text =
        data?.candidates?.[0]?.content?.parts
          ?.map((p) => p.text || "")
          .join("")
          .trim() || "";

      if (text) {
        lastWorkingModel = model;
        lastGeminiError = null;
        lastGeminiAttempts = [{ model, status: 200, message: "OK" }];
        return { text, model };
      }

      attempts.push({ model, status: 200, message: "Empty response" });
      lastGeminiError = { model, status: 200, message: "Empty response from model", at: new Date().toISOString() };
      lastGeminiAttempts = attempts;
    } catch (err) {
      clearTimeout(timer);
      const msg = err.name === "AbortError" ? "Timeout" : err.message;
      attempts.push({ model, status: 0, message: msg });
      lastGeminiError = { model, status: 0, message: msg, at: new Date().toISOString() };
      lastGeminiAttempts = attempts;
      console.warn(`Gemini call failed on ${model}:`, msg);
    }
  }

  return null;
};

/**
 * Helper to fetch a remote http(s) image URL and convert to a base64 data URL
 * so Gemini Vision can analyze images stored on Cloudinary as well as local base64 uploads.
 */
export const ensureDataUrl = async (imgInput) => {
  if (!imgInput || typeof imgInput !== "string") return null;
  if (imgInput.startsWith("data:image/")) return imgInput;
  if (!/^https?:\/\//i.test(imgInput)) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const res = await fetch(imgInput, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return null;
    const contentType = res.headers.get("content-type") || "image/jpeg";
    if (!contentType.startsWith("image/")) return null;
    const arrayBuffer = await res.arrayBuffer();
    const base64 = Buffer.from(arrayBuffer).toString("base64");
    return `data:${contentType.split(";")[0]};base64,${base64}`;
  } catch {
    clearTimeout(timer);
    return null;
  }
};
