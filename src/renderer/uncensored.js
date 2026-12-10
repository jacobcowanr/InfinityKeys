// Which keys go in the Vault's Uncensored section: the name or a tag says the model is uncensored. Pure, so it is tested.
const WORDS = /uncensored|abliterat|heretic/i;
const TAG = 'uncensored';
const tagsIn = (text) => String(text || '').split(',').map(t => t.trim()).filter(Boolean);
const isTag = (t) => t.toLowerCase() === TAG;

/** The name alone puts the key in the section. */
export const namedUncensored = (name) => WORDS.test(String(name || ''));

export const isUncensored = (key) => namedUncensored(key?.name) || (key?.tags || []).some(t => WORDS.test(t));

/** { uncensored, others }: every key in exactly one list, order kept. */
export function splitUncensored(keys) {
  return { uncensored: keys.filter(isUncensored), others: keys.filter(k => !isUncensored(k)) };
}

/** The Tags box after the Uncensored checkbox is ticked or unticked. Other tags stay as they are. */
export function tagUncensored(text, on) {
  const tags = tagsIn(text);
  if (on) return (tags.some(isTag) ? tags : [...tags, TAG]).join(', ');
  return tags.filter(t => !isTag(t)).join(', ');
}
