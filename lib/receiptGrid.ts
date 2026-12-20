// Remove long table rules before OCR so adjacent cells read as one line.
export function clearGrid(
  data: Uint8ClampedArray,
  width: number,
  height: number,
) {
  const wipe = (
    length: number,
    count: number,
    stride: number,
    step: number,
  ) => {
    for (let i = 0; i < count; i++) {
      let dark = 0;
      const start = i * step * 4;
      for (let j = start; j < start + length * stride * 4; j += stride * 4)
        if (data[j] < 160) dark++;
      if (dark < length * 0.52) continue;
      for (let j = start; j < start + length * stride * 4; j += stride * 4)
        data[j] = data[j + 1] = data[j + 2] = 255;
    }
  };
  wipe(width, height, 1, width);
  wipe(height, width, width, 1);
}
