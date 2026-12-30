// What went wrong with a ChatGPT plan request, in words for the person. OpenAI's own message is never shown: it can repeat the request.
import { HarnessError } from './harness-error.js';

const SAY = {
  'chatgpt-limit': 'Usage limit reached. Check your plan or app limit in ChatGPT settings.',
  'chatgpt-not-eligible': 'This ChatGPT account can\'t use its plan in other apps.',
  'chatgpt-busy': 'ChatGPT plan use is unavailable right now. Try again in a little while.',
  'chatgpt-unsupported': 'This ChatGPT model can\'t take part of that request.',
  'chatgpt-refused': 'OpenAI refused this request for your account or region.',
  'chatgpt-signin': 'Sign in to ChatGPT again.',
  'chatgpt-error': 'The answer stopped before it was finished.',
};
const CODES = {
  subscription_sharing_usage_limit_exceeded: 'chatgpt-limit', subscription_sharing_user_not_eligible: 'chatgpt-not-eligible',
  subscription_sharing_usage_unavailable: 'chatgpt-busy', subscription_sharing_user_unavailable: 'chatgpt-busy',
  subscription_sharing_unsupported_capability: 'chatgpt-unsupported', subscription_sharing_invalid_user: 'chatgpt-signin',
  subscription_sharing_route_not_supported: 'chatgpt-refused', chatpass_v2_scope_not_authorized: 'chatgpt-refused', chatpass_v2_invalid_authorization_context: 'chatgpt-refused',
};
const STATUS = { 401: 'chatgpt-signin', 403: 'chatgpt-refused', 503: 'chatgpt-busy' };

/** status: the HTTP status, or 0 for a failure inside the stream. openai: OpenAI's own code, for the live check and support. */
export function planFailure({ status = 0, code = '', requestId = '' } = {}) {
  const c = CODES[code] || STATUS[status] || 'chatgpt-error';
  return Object.assign(new HarnessError(c, SAY[c]), { status, openai: /^[\w.-]{1,80}$/.test(code || '') ? code : '', requestId });
}
export async function responseFailure(res) {
  const j = await res.json().catch(() => null), code = j?.error?.code || j?.code;
  return planFailure({ status: res.status, code: typeof code === 'string' ? code : '', requestId: res.headers.get('openai-request-id') || res.headers.get('x-request-id') || '' });
}
