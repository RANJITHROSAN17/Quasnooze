/**
 * Browser-safe hardware recommendation logic synchronized with src/model-choice.js.
 * Runs 100% locally in the browser — zero device fingerprinting, zero network calls.
 */

export function computeHardwareRecommendation({
  os = "windows",
  ramGb = 8,
  freeDiskGb = 25,
  gpu = "integrated",
  language = "en",
  task = "everyday",
  offlineOnly = true,
} = {}) {
  const ram = Math.max(0, Number(ramGb) || 0);
  const disk = Math.max(0, Number(freeDiskGb) || 0);

  let model = "qwen4:8b";
  let approxDownloadGb = 5.0;
  let tier = "balanced";
  let reason = `Selected for ~${ram.toFixed(0)} GB RAM: balanced speed and tool-calling accuracy.`;

  if (ram > 0 && ram < 6) {
    model = "qwen4:1.7b";
    approxDownloadGb = 1.6;
    tier = "compact";
    reason = `With ~${ram.toFixed(0)} GB RAM, the compact model reduces memory pressure and swapping.`;
  } else if (ram >= 12) {
    model = "qwen4:32b";
    approxDownloadGb = 19.0;
    tier = "capable";
    reason = `With ~${ram.toFixed(0)} GB RAM, there is headroom for stronger reasoning and tool accuracy.`;
  }

  const diskWarning =
    disk > 0 && disk < approxDownloadGb + 2
      ? `Low free disk space (~${disk.toFixed(0)} GB free; recommend at least ${(approxDownloadGb + 2).toFixed(1)} GB before pulling ${model}).`
      : null;

  const limitations = [];
  if (gpu === "none" || gpu === "integrated") {
    limitations.push("CPU/integrated-GPU inference is slower on long multi-turn answers; simple fast-path actions still skip the model.");
  }
  if (ram < 8) {
    limitations.push("Close heavy browser tabs before running local reasoning on < 8 GB RAM.");
  }
  if (os !== "windows") {
    limitations.push("Native Windows voice host & tray widget require Windows 10/11; macOS/Linux run web, CLI & channels.");
  }
  if (language === "ta" || language === "hi" || language === "mixed") {
    limitations.push("Deterministic Tamil/Hindi fast-path phrases work offline; open-ended regional reasoning depends on model quality.");
  }
  if (task === "coding" && tier === "compact") {
    limitations.push("Multi-file coding tasks benefit from 12+ GB RAM and qwen3:8b (or optional opt-in cloud escalation).");
  }
  if (offlineOnly) {
    limitations.push("Web search, cloud escalation, and remote messaging stay disabled for air-gapped operation.");
  }

  const setupCmd =
    os === "windows"
      ? `git clone https://github.com/Quasynvo/Quasnooze.git\ncd Quasnooze\nollama pull ${model}\nnpm run setup\nnpm run doctor\nnpm run desktop`
      : `git clone https://github.com/Quasynvo/Quasnooze.git\ncd Quasnooze\nollama pull ${model}\nnpm run setup\nnpm run doctor\nnpm start`;

  const perfTips = [
    gpu === "dedicated"
      ? "Dedicated GPU detected: Ollama will offload layers automatically when VRAM allows."
      : "Keep numCtx at the default 8192 for reliable tool schemas; shorten conversation history if RAM is tight.",
    task === "documents"
      ? "Local document retrieval runs deterministically without model calls for keyword/evidence lookup."
      : "Deterministic commands (time, status, tasks, reminders) bypass the model via fast-path routing.",
  ];

  return {
    model,
    tier,
    approxDownloadGb,
    reason,
    diskWarning,
    pullCommand: `ollama pull ${model}`,
    setupCmd,
    limitations,
    perfTips,
  };
}
