let transcriber = null;

self.onmessage = async (event) => {
  try {
    self.postMessage({ type: "progress", progress: 2, message: "正在载入本地语音模型…" });
    if (!transcriber) {
      const { pipeline, env } = await import("https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.7.6/+esm");
      env.allowLocalModels = false;
      env.useBrowserCache = true;
      transcriber = await pipeline("automatic-speech-recognition", "onnx-community/whisper-tiny.en", {
        dtype: "q4",
        device: "wasm",
        progress_callback: (p) => {
          const value = p.total ? Math.round((p.loaded / p.total) * 55) : 10;
          self.postMessage({ type: "progress", progress: value, message: p.status === "progress" ? `正在下载本地模型 ${value}%…` : "正在准备本地模型…" });
        }
      });
    }
    self.postMessage({ type: "progress", progress: 62, message: "正在本机识别音频…" });
    const result = await transcriber(event.data.samples, {
      return_timestamps: true,
      chunk_length_s: 30,
      stride_length_s: 5
    });
    self.postMessage({ type: "complete", result });
  } catch (error) {
    self.postMessage({ type: "error", message: error?.message || "本地识别失败" });
  }
};
