/** Canonical default Ollama model used when no installed model or override is specified. */
export const DEFAULT_OLLAMA_MODEL = "qwen4:8b";

/** Resolve onboarding menu numbers to actual model names, never the string "1". */
export function resolveModelChoice(input, models, fallback) {
  const value = String(input || "").trim() || fallback || models[0] || DEFAULT_OLLAMA_MODEL;
  if (/^\d+$/.test(value)) {
    const index = Number(value) - 1;
    if (!Number.isSafeInteger(index) || !models[index]) throw new Error("Choose an installed model number from the list, or enter a model name.");
    return models[index];
  }
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._:/@+-]{0,199}$/.test(value)) throw new Error("Use a model name, not spaces, quotes or shell syntax.");
  return value;
}

/**
 * Hardware-aware Ollama model recommendation based on total system RAM.
 * Pure, deterministic, and honest about memory ceilings on everyday laptops.
 */
export function recommendOllamaModel({ totalMemBytes = 0, freeDiskBytes = null } = {}) {
  const ramGb = Number(totalMemBytes) > 0 ? totalMemBytes / (1024 ** 3) : 0;
  const diskGb = freeDiskBytes !== null && Number(freeDiskBytes) > 0 ? freeDiskBytes / (1024 ** 3) : null;
  let model = "qwen4:8b";
  let approxDownloadGb = 5.0;
  let tier = "balanced";
  let reason = "Default balanced local model (good tool calling and speed on 8 GB laptops).";

  if (ramGb > 0 && ramGb < 6) {
    model = "qwen4:1.7b";
    approxDownloadGb = 1.6;
    tier = "compact";
    reason = `Detected ~${ramGb.toFixed(1)} GB RAM; smaller model avoids heavy swapping.`;
  } else if (ramGb >= 12) {
    model = "qwen4:32b";
    approxDownloadGb = 19.0;
    tier = "capable";
    reason = `Detected ~${ramGb.toFixed(1)} GB RAM; enough headroom for stronger tool accuracy.`;
  } else if (ramGb >= 6) {
    model = "qwen4:8b";
    approxDownloadGb = 5.0;
    tier = "balanced";
    reason = `Detected ~${ramGb.toFixed(1)} GB RAM; recommended balance of speed and tool accuracy.`;
  }

  const diskWarning =
    diskGb !== null && diskGb < approxDownloadGb + 2
      ? `Low free disk space (~${diskGb.toFixed(1)} GB free; recommend at least ${(approxDownloadGb + 2).toFixed(1)} GB before pulling ${model}).`
      : null;

  return {
    model,
    tier,
    ramGb: ramGb ? Number(ramGb.toFixed(1)) : null,
    approxDownloadGb,
    reason,
    diskWarning,
    fallbackCommand: `ollama pull ${model}`,
  };
}

/**
 * Format a download-size estimate strictly for the model the user actually
 * selected. Never displays a machine recommendation's download size for an
 * unrelated custom model tag (issue #353).
 */
export function formatModelDownloadEstimate(selectedModel, recommended) {
  const chosen = String(selectedModel || "").trim().toLowerCase();
  const recModel = String(recommended?.model || "").trim().toLowerCase();
  const gb = Number(recommended?.approxDownloadGb);
  if (chosen && recModel && chosen === recModel && Number.isFinite(gb) && gb > 0) {
    return `~${gb} GB`;
  }
  return "size unknown";
}

