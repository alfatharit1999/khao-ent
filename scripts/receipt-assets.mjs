import { copyFileSync, mkdirSync } from "node:fs";
mkdirSync("public/ocr", { recursive: true });
for (const lang of ["tha", "eng"]) {
  copyFileSync(
    `node_modules/@tesseract.js-data/${lang}/4.0.0_best_int/${lang}.traineddata.gz`,
    `public/ocr/${lang}.traineddata.gz`,
  );
}
for (const file of ["worker.min.js", "worker.min.js.LICENSE.txt"]) {
  copyFileSync("node_modules/tesseract.js/dist/" + file, "public/ocr/" + file);
}
copyFileSync(
  "node_modules/tesseract.js-core/tesseract-core-lstm.wasm.js",
  "public/ocr/core.js",
);
