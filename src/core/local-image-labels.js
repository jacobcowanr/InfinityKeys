import { runLocalImageVision, validLocalImageDimensions } from './local-image-text.js';
export { IMAGE_MAX_BYTES as IMAGE_LABELS_MAX_BYTES, imageTextFormat as imageLabelsFormat,
  validateImageTextInput as validateImageLabelsInput, ImageLabelsUnavailable, InvalidLabelImage } from './local-image-text.js';
export const LOCAL_IMAGE_LABELS_PATH = '/infinitykeys/media/image-labels';

export function validImageLabelsResult(result) {
  if (!validLocalImageDimensions(result) || !Array.isArray(result.labels) || result.labels.length > 8) return false;
  const seen = new Set();
  let previousScore = 1;
  for (const item of result.labels) {
    if (!item || typeof item.label !== 'string' || !item.label.trim() || Buffer.byteLength(item.label) > 128 ||
        /[\p{Cc}\p{Cf}]/u.test(item.label) || seen.has(item.label) ||
        !Number.isFinite(item.score) || item.score < 0.15 || item.score > previousScore) return false;
    previousScore = item.score;
    seen.add(item.label);
  }
  return true;
}

export async function recognizeLocalImageLabels(raw, { format, signal } = {}) {
  const result = await runLocalImageVision(raw, { format, signal, operation: 'labels' });
  if (!validImageLabelsResult(result)) throw new Error('Invalid image classification result.');
  return { width: result.width, height: result.height, labels: result.labels.map(({ label, score }) => ({ label, score })) };
}
