// Shared Google Gemini REST client (zero external dependencies, uses Node built-in fetch)
// Requires GEMINI_API_KEY in environment (server/.env locally or Render Environment Variables).

const DEFAULT_MODELS = [
  "gemini-2.5-flash",
  "gemini-2.5-flash-lite",
  "gemini-2.0-flash",
  "gemini-1.5-flash",
];

let lastGeminiError = null;
let lastWorkingModel = null;

export const getLastGeminiStatus = () => ({
  lastWorkingModel,
  lastGeminiError,
});

export const isGeminiConfigured = () => Boolean(process.env.GEMINI_API_KEY?.trim());

export const getActiveGeminiModel = () =>
  lastWorkingModel || process.env.GEMINI_MODEL?.trim() || DEFAULT_MODELS[0];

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
    // Strip ```json ... ``` wrappers if present
    const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenceMatch) {
      try {
        return JSON.parse(fenceMatch[1].trim());
      } catch {
        // Fall through
      }
    }

    // Extract first JSON object from free-form text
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
 * Call Google Gemini generateContent endpoint with automatic model fallback and timeout.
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

  const customModel = process.env.GEMINI_MODEL?.trim();
  const modelsToTry = customModel
    ? [customModel, ...DEFAULT_MODELS.filter((m) => m !== customModel)]
    : DEFAULT_MODELS;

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

  for (const model of modelsToTry) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
      const res = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      clearTimeout(timer);

      if (!res.ok) {
        const errText = await res.text().catch(() => "");
        const sanitized = errText.replace(/AQ\.[A-Za-z0-9._-]+|AIza[A-Za-z0-9_-]+/g, "[REDACTED]").slice(0, 300);
        lastGeminiError = { model, status: res.status, message: sanitized, at: new Date().toISOString() };
        console.warn(`Gemini model ${model} returned HTTP ${res.status}:`, sanitized);
        // Retry next model only if model is not found / overloaded / rate-limited
        if ([404, 429, 500, 503].includes(res.status)) {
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
        return { text, model };
      }
      lastGeminiError = { model, status: 200, message: "Empty response from model", at: new Date().toISOString() };
    } catch (err) {
      clearTimeout(timer);
      const msg = err.name === "AbortError" ? "Timeout" : err.message;
      lastGeminiError = { model, status: 0, message: msg, at: new Date().toISOString() };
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
