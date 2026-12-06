// Local, side-effect-free estimate for explicitly supplied plain text, never live gateway bodies.
export const PROMPT_ROLES = ['instruction', 'history', 'context', 'request', 'tool'];
export const MAX_PROMPT_SEGMENTS = 128;
export const MAX_PROMPT_BYTES = 256 * 1024;
export const MAX_CONTEXT_WINDOW = 16_000_000;
export const PROMPT_COMPRESSION = ['none', 'adjacent-context-duplicates'];

const estimatePlainTextTokens = bytes => Math.ceil(bytes / 4);

const isPlainContext = segment => segment?.role === 'context' && Reflect.ownKeys(segment).length === 2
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
    const tokens = estimatePlainTextTokens(bytes);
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

// Candidates are explicit replacement proposals, never generated or applied here.
export const MAX_CANDIDATE_ANCHORS = 16;
export const MAX_CANDIDATE_ANCHOR_LENGTH = 256;

const countLiteral = (text, literal) => {
  let count = 0, start = 0;
  while ((start = text.indexOf(literal, start)) !== -1) {
    count++;
    start += literal.length;
  }
  return count;
};

const changedMatches = (before, after, pattern) => {
  const counts = new Map();
  for (const [text, direction] of [[before, 1], [after, -1]]) {
    for (const [match] of text.matchAll(pattern)) counts.set(match, (counts.get(match) || 0) + direction);
  }
  let missing = 0, added = 0;
  for (const difference of counts.values()) {
    if (difference > 0) missing += difference;
    else added -= difference;
  }
  return { missing, added };
};

export function evaluatePromptCandidate({ segments, contextWindow, reservedOutput, replacements } = {}) {
  if (!Array.isArray(replacements) || replacements.length < 1 || replacements.length > MAX_PROMPT_SEGMENTS) {
    throw new Error('Supply between 1 and 128 explicit context replacements.');
  }
  const baseline = previewPromptBudget({ segments, contextWindow, reservedOutput });
  const candidateSegments = [...segments];
  const proposed = new Map();
  for (const replacement of replacements) {
    const { index, text, preserve = [] } = replacement ?? {};
    if (!Number.isInteger(index) || index < 0 || index >= segments.length || proposed.has(index)) {
      throw new Error('Replacement indexes must be unique and refer to existing segments.');
    }
    if (!isPlainContext(segments[index])) throw new Error('Only plain context segments can be replaced.');
    if (typeof text !== 'string' || text.length > MAX_PROMPT_BYTES || !text.trim()) {
      throw new Error('Candidate text must be nonempty and within the 256 KiB preview limit.');
    }
    if (!Array.isArray(preserve) || preserve.length > MAX_CANDIDATE_ANCHORS ||
        [...preserve].some(anchor => typeof anchor !== 'string' || !anchor.trim() || anchor.length > MAX_CANDIDATE_ANCHOR_LENGTH) ||
        new Set(preserve).size !== preserve.length) {
      throw new Error('Preserve anchors must be unique nonempty strings within the preview limits.');
    }
    candidateSegments[index] = { role: 'context', text };
    proposed.set(index, preserve);
  }
  const candidate = previewPromptBudget({ segments: candidateSegments, contextWindow, reservedOutput });
  const changes = [...proposed].sort(([a], [b]) => a - b).map(([index, preserve]) => {
    const source = segments[index].text;
    const replacement = candidateSegments[index].text;
    let missingOrReducedAnchors = 0;
    for (const anchor of preserve) {
      const count = countLiteral(source, anchor);
      if (!count) throw new Error('Every preserve anchor must occur in its source segment.');
      if (countLiteral(replacement, anchor) < count) missingOrReducedAnchors++;
    }
    const numbers = changedMatches(source, replacement, /[+\-−]?\p{Nd}+(?:[.,:/-]\p{Nd}+)*(?:%)?/gu);
    const urls = changedMatches(source, replacement, /https?:\/\/[^\s<>"']+/giu);
    // Do not imply an edited code block was validated, even if numbers and links stayed the same.
    const codeFenceRisk = source !== replacement && /(^|\n)[\t ]*(?:```|~~~)/.test(source + '\n' + replacement);
    return { index, changed: source !== replacement, anchorsChecked: preserve.length,
      missingOrReducedAnchors, numbers, urls, codeFenceRisk };
  });
  const savings = baseline.estimatedInputTokens - candidate.estimatedInputTokens;
  return {
    method: baseline.method,
    estimatedInputTokensBefore: baseline.estimatedInputTokens,
    estimatedInputTokensAfter: candidate.estimatedInputTokens,
    estimatedTokensSaved: savings,
    ...(contextWindow === undefined ? {} : { contextWindowTokens: contextWindow, reservedOutputTokens: baseline.reservedOutputTokens,
      estimatedTokensRemainingBefore: baseline.estimatedTokensRemaining,
      estimatedTokensRemainingAfter: candidate.estimatedTokensRemaining,
      estimatedOverBudgetBefore: baseline.estimatedOverBudget, estimatedOverBudgetAfter: candidate.estimatedOverBudget }),
    changes,
    flagged: changes.some(({ missingOrReducedAnchors, numbers, urls, codeFenceRisk }) =>
      missingOrReducedAnchors > 0 || numbers.missing > 0 || numbers.added > 0 || urls.missing > 0 || urls.added > 0 || codeFenceRisk),
    reviewRequired: true,
    limitations: 'Checks are literal heuristics only. They do not verify meaning, facts, order, code, or instructions. Unflagged candidates still need review. No text is returned, sent, rewritten, or applied.',
    applied: false
  };
}

// Rank whole-segment removals for human review; the returned report is never a revised plan.
export function diagnosePromptBudget({ segments, contextWindow, reservedOutput, targetInputTokens, protectedIndexes = [] } = {}) {
  const baseline = previewPromptBudget({ segments, contextWindow, reservedOutput });
  if (targetInputTokens !== undefined &&
      (!Number.isInteger(targetInputTokens) || targetInputTokens < 0 || targetInputTokens > MAX_CONTEXT_WINDOW)) {
    throw new Error('Invalid input token target.');
  }
  if (!Array.isArray(protectedIndexes) || protectedIndexes.length > segments.length) {
    throw new Error('Protected indexes must be a list of unique existing segment indexes.');
  }
  const explicitlyProtected = new Set();
  for (const index of protectedIndexes) {
    if (!Number.isInteger(index) || index < 0 || index >= segments.length || explicitlyProtected.has(index)) {
      throw new Error('Protected indexes must be a list of unique existing segment indexes.');
    }
    explicitlyProtected.add(index);
  }

  const protectedSegments = [], rankedContext = [];
  for (const [index, segment] of segments.entries()) {
    const estimatedTokens = estimatePlainTextTokens(Buffer.byteLength(segment.text, 'utf8'));
    const reason = explicitlyProtected.has(index) ? 'explicit' : segment.role !== 'context' ? 'non-context' :
      !isPlainContext(segment) ? 'context-metadata' : null;
    if (reason) protectedSegments.push({ index, role: segment.role, estimatedTokens, reason });
    else if (estimatedTokens > 0) rankedContext.push({ index, estimatedTokens });
  }
  // Largest first yields the fewest whole removals; ties follow source order.
  rankedContext.sort((a, b) => b.estimatedTokens - a.estimatedTokens || a.index - b.index);

  const report = {
    method: baseline.method,
    estimatedInputTokens: baseline.estimatedInputTokens,
    reservedOutputTokens: baseline.reservedOutputTokens,
    ...(contextWindow === undefined ? {} : { contextWindowTokens: contextWindow }),
    ...(targetInputTokens === undefined ? {} : { targetInputTokens }),
    rankedContext,
    protectedSegments,
    estimatedRemovableTokens: rankedContext.reduce((sum, item) => sum + item.estimatedTokens, 0),
    proposal: null,
    limitations: 'Suggestions rank size, not importance. Removing context can change results. Review the listed indexes before editing your own plan. No text is returned, sent, or changed.',
    reviewRequired: true,
    applied: false
  };
  if (contextWindow === undefined && targetInputTokens === undefined) return report;

  const limit = Math.min(targetInputTokens ?? Infinity, contextWindow === undefined ? Infinity :
    contextWindow - baseline.reservedOutputTokens);
  const needed = Math.max(0, baseline.estimatedInputTokens - limit);
  const removeIndexes = [];
  let saved = 0;
  for (const { index, estimatedTokens } of rankedContext) {
    if (saved >= needed) break;
    saved += estimatedTokens;
    removeIndexes.push(index);
  }
  report.proposal = {
    // A negative effective limit means the output reserve alone exceeds the context window.
    effectiveInputTarget: limit,
    estimatedTokensToRemove: needed,
    removeIndexes,
    estimatedTokensSaved: saved,
    estimatedInputTokensAfter: baseline.estimatedInputTokens - saved,
    estimatedShortfall: Math.max(0, needed - saved),
    estimatedTargetMet: saved >= needed
  };
  return report;
}
