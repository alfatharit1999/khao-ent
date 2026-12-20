import { clearGrid } from "./receiptGrid";

export async function readReceipt(
  file: File,
  progress: (value: number) => void,
) {
  const image = new Image();
  const url = URL.createObjectURL(file);
  const canvas = document.createElement("canvas");
  try {
    image.src = url;
    await image.decode();
    // Bring compressed screenshots closer to the text size of a full receipt.
    const scale = Math.min(
      4,
      Math.max(2, 1750 / image.width),
      2400 / Math.max(image.width, image.height),
    );
    canvas.width = Math.round(image.width * scale);
    canvas.height = Math.round(image.height * scale);
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
    clearGrid(pixels.data, canvas.width, canvas.height);
    ctx.putImageData(pixels, 0, 0);
  } finally {
    URL.revokeObjectURL(url);
  }
  const { createWorker, OEM, PSM } = await import("tesseract.js");
  const base = window.location.origin + "/ocr";
  const loading = createWorker(["tha", "eng"], OEM.LSTM_ONLY, {
    workerPath: base + "/worker.min.js",
    corePath: base + "/core.js",
    langPath: base,
    logger: (m) => {
      if (m.status === "recognizing text")
        progress(Math.round(m.progress * 100));
    },
  });
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_, reject) => {
    timeout = setTimeout(() => reject(new Error("OCR timeout")), 60000);
  });
  try {
    const worker = await Promise.race([loading, expired]);
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_BLOCK });
    return (await Promise.race([worker.recognize(canvas), expired])).data.text;
  } finally {
    clearTimeout(timeout);
    void loading.then((worker) => worker.terminate()).catch(() => {});
  }
}
