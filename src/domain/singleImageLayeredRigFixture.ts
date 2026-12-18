import { LAYERED_RIG_LAYER_IDS as ids } from "./layeredRigPackageContract";
import type { SingleImageLayeredPartId as Part } from "./singleImageLayeredRigSegmentation";
const code = (id: Part) => ids.indexOf(id) + 1;
// Paint independent layers back to front, recording only the last visible label.
export function portrait({ opaque = false, unusual = false, angle = 0, missingEye = false,
  extras = false, size = 768, missingMouth = false, openSmile = false } = {}) {
  const height = size, width = size * 2 / 3;
  const data = new Uint8ClampedArray(width * height * 4);
  const truth = new Uint8Array(768 ** 2);
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const point = (x: number, y: number) => ({
    x: (256 + x * cos - y * sin) / 512, y: (270 + x * sin + y * cos) / 768
  });
  const detectorAnalysis = { confidence: 0.97, leftEye: point(-72, 0), rightEye: point(72, 0),
    mouthCenter: point(3, 99) };
  for (let i = 0; i < width * height; i++) {
    const dx = (i % width + 0.5) * 768 / size - 256;
    const dy = (Math.floor(i / width) + 0.5) * 768 / size - 270;
    const x = dx * cos + dy * sin, y = dy * cos - dx * sin;
    const ellipse = (cx: number, cy: number, w: number, h: number) =>
      ((x - cx) / w) ** 2 + ((y - cy) / h) ** 2 <= 1;
    let label = 0, color = 0xf3eedc;
    function paint(id: Part, rgb: number) {
      label = code(id);
      color = rgb;
    }
    if (ellipse(0, 18, 202, 249)) paint("back-hair", unusual ? 0x1887ae : 0x522c49);
    if (ellipse(0, 410, 237, 205)) paint("topwear", 0x3765ae);
    if (extras) {
      if (label === code("topwear") && y > 376) paint("bottomwear", 0x262244);
      if (y > 437 && Math.abs(Math.abs(x) - 68) < 42) paint("legwear", 0x812a48);
      if (ellipse(-182, 347, 31, 44)) paint("handwear", 0x23cd85);
      if (ellipse(0, 298, 23, 23)) paint("objects", 0xffb327);
    }
    if (Math.abs(x) < 49 && y >= 105 && y < 246) paint("neck", unusual ? 0xaf8bbd : 0xe9a68b);
    if (ellipse(157, 24, 24, 38) || ellipse(-157, 24, 24, 38)) paint("ears", unusual ? 0xcd9cd9 : 0xf4b69e);
    if (ellipse(0, -8, 155, 175)) paint("face", unusual ? 0xdcb9f5 : 0xffd7be);
    for (const side of [-1, 1]) {
      if (missingEye && side > 0) continue;
      const suffix = side > 0 ? "L" : "R";
      const cx = side * 72, w = unusual && side < 0 ? 33 : 42;
      if (ellipse(cx, 0, w, 24)) paint(`eyewhite-${suffix}`, 0xfffefd);
      if (ellipse(cx, 1, 16, 19)) paint(`irides-${suffix}`, 0x276383);
      if (ellipse(cx, 2, 8, 13)) paint(`irides-${suffix}`, 0x181426);
      if (ellipse(cx - 4, -6, 4, 4)) paint(`irides-${suffix}`, 0xffffff);
      if (ellipse(cx, -22, w + 3, 5)) paint(`eyelash-${suffix}`, 0x261326);
      if (ellipse(cx, -53, w - 4, 5)) paint(`eyebrow-${suffix}`, 0x422239);
    }
    if (ellipse(0, 51, 5, 8)) paint("nose", 0xaa6173);
    if (!missingMouth) {
      if (openSmile && ellipse(3, 99, 36, 17)) {
        paint("mouth", 0x65213d);
        if (ellipse(3, 94, 26, 5)) paint("mouth", 0xfff9f3);
        if (ellipse(6, 106, 24, 7)) paint("mouth", unusual ? 0xdfb4ee : 0xfcd0b5);
      } else if (!openSmile && ellipse(3, 99, 36, 8)) paint("mouth", 0xa62756);
    }
    if (ellipse(0, -140 + 13 * Math.sin(x / 26), 169, 81)) paint("front-hair", unusual ? 0x36deeb : 0x913f66);
    data.set([color >> 16, (color >> 8) & 255, color & 255, label || opaque ? 255 : 0], i * 4);
    if (size === 768) truth[Math.floor(i / width) * 768 + 128 + i % width] = label;
  }
  return { image: { width, height, data }, truth, detectorAnalysis };
}
