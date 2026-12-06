// Local, side-effect-free estimate for explicitly supplied plain text, never live gateway bodies.
export const PROMPT_ROLES = ['instruction', 'history', 'context', 'request', 'tool'];
export const MAX_PROMPT_SEGMENTS = 128;
export const MAX_PROMPT_BYTES = 256 * 1024;
export const MAX_CONTEXT_WINDOW = 16_000_000;
export const PROMPT_COMPRESSION = ['none', 'adjacent-context-duplicates'];

const isPlainContext = segment => segment?.role === 'context' && Object.keys(segment).length === 2
  && Object.hasOwn(segment, 'role') && Object.hasOwn(segment, 'text');

const duplicateContext = (segment, previous) => isPlainContext(segment) && isPlainContext(previous) && segment.text === previous.text;

export function compactPromptContext(plan) {
  const summary = previewPromptBudget({ ...plan, compression: 'adjacent-context-duplicates' });
  return {
    plan: { ...plan, segments: plan.segments.filter((segment, i, all) => !duplicateContext(segment, all[i - 1])) },
    summary: { ...summary, applied: true }
  };
}

export function previewPromptBudget({ segments, contextWindow, reservedOutput = 0, compression = 'none' } = {}) {
  if (!Array.isArray(segments) || segments.length < 1 || segments.length > MAX_PROMPT_SEGMENTS) {
    throw new Error('Supply between 1 and 128 plain-text segments.');
  }
  if (!PROMPT_COMPRESSION.includes(compression)) throw new Error('Unsupported compression mode.');
  if (!Number.isInteger(reservedOutput) || reservedOutput < 0 || reservedOutput > MAX_CONTEXT_WINDOW ||
      (contextWindow !== undefined && (!Number.isInteger(contextWindow) || contextWindow < 1 || contextWindow > MAX_CONTEXT_WINDOW))) {
    throw new Error('Invalid context window or output reserve.');
  }

  const estimate = bytes => Math.ceil(bytes / 4);
  const byRole = Object.fromEntries(PROMPT_ROLES.map(role => [role, { segments: 0, estimatedTokens: 0 }]));
  let totalBytes = 0, inputTokens = 0, savedTokens = 0, duplicateSegments = 0;
  let previous;
  for (const segment of segments) {
    if (!segment || !PROMPT_ROLES.includes(segment.role) || typeof segment.text !== 'string') {
      throw new Error('Every segment needs a supported role and plain text.');
    }
    // Bound string scanning before measuring UTF-8 bytes.
    if (segment.text.length > MAX_PROMPT_BYTES) throw new Error('Prompt exceeds the 256 KiB preview limit.');
    const bytes = Buffer.byteLength(segment.text, 'utf8');
    totalBytes += bytes;
    if (totalBytes > MAX_PROMPT_BYTES) throw new Error('Prompt exceeds the 256 KiB preview limit.');
    const tokens = estimate(bytes);
    inputTokens += tokens;
    byRole[segment.role].segments++;
    byRole[segment.role].estimatedTokens += tokens;
    if (compression === 'adjacent-context-duplicates' && duplicateContext(segment, previous)) {
      savedTokens += tokens;
      duplicateSegments++;
    }
    previous = segment;
  }

  const headroom = tokens => {
    if (contextWindow === undefined) return {};
    const remaining = contextWindow - reservedOutput - tokens;
    return { estimatedTokensRemaining: remaining, estimatedOverBudget: remaining < 0 };
  };
  return {
    method: 'Estimated plain-text tokens: UTF-8 bytes divided by four, rounded up per segment. Excludes protocol framing and non-text data; not a provider count or a guarantee of fit.',
    estimatedInputTokens: inputTokens,
    byRole,
    reservedOutputTokens: reservedOutput,
    ...(contextWindow === undefined ? {} : { contextWindowTokens: contextWindow, ...headroom(inputTokens) }),
    compression: compression === 'none' ? { mode: 'none' } : {
      mode: compression,
      duplicateSegments,
      estimatedTokensSaved: savedTokens,
      estimatedInputTokensAfter: inputTokens - savedTokens,
      ...headroom(inputTokens - savedTokens)
    },
    applied: false
  };
}
