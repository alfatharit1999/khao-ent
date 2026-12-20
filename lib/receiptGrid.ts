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
    const rules: number[] = [];
    for (let i = 0; i < count; i++) {
      let dark = 0;
      const start = i * step * 4;
      for (let j = start; j < start + length * stride * 4; j += stride * 4)
        if (data[j] < 160) dark++;
      if (dark >= length * 0.52) rules.push(i);
    }
    // Clear the pale fringe of a scaled or compressed rule too. Detect all
    // rules first so erasing one edge cannot mask the next scanline.
    const margin = Math.max(1, Math.round(width / 1000));
    const erase = new Set<number>();
    for (const rule of rules) {
      for (
        let i = Math.max(0, rule - margin);
        i <= Math.min(count - 1, rule + margin);
        i++
      )
        erase.add(i);
    }
    for (const i of erase) {
      const start = i * step * 4;
      for (let j = start; j < start + length * stride * 4; j += stride * 4)
        data[j] = data[j + 1] = data[j + 2] = 255;
    }
  };
  wipe(width, height, 1, width);
  wipe(height, width, width, 1);
}
