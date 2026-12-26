// The question set behind "Test my keys" in the fallback setup. Every key gets the same one request, so the time to
// answer and the number right can be compared. Each answer has one correct value, checked here on this computer.
const QUESTIONS = [
  ['What is 17 * 23?', '391'],
  ['How many times does the letter r appear in "strawberry"?', '3'],
  ['Write the word "planet" backwards.', 'tenalp'],
  ['What number comes next: 2, 6, 12, 20, 30?', '42'],
  ['What does this Python print? print(len([x for x in range(20) if x % 3 == 0]))', '7'],
  ['All bloops are razzies. Some razzies are lazzies. Must some bloops be lazzies? Answer yes or no.', 'no'],
  ['Today is Monday. What day of the week is it in 100 days?', 'wednesday'],
  ['Of the decimal numbers 3.9, 3.11 and 3.2, which is the second largest?', '3.2'],
];
export const QUIZ_TOTAL = QUESTIONS.length;
export const QUIZ_LIMIT_MS = 30_000;   // a key gets this long, its free check included
export const QUIZ_MAX_TOKENS = 1500;   // room for models that think before they answer
export const QUIZ_PROMPT = `Answer these ${QUIZ_TOTAL} questions. Reply with ${QUIZ_TOTAL} lines and nothing else, each as "number: answer", for example "1: 12".\n\n`
  + QUESTIONS.map(([q], i) => `${i + 1}. ${q}`).join('\n');

const clean = s => s.toLowerCase().replace(/[*_`"']/g, '').trim().replace(/[.!]+$/, '');

/** How many answers are right, or null when the reply has no numbered answers to grade. */
export function gradeQuiz(reply = '') {
  const given = new Map();
  for (const line of String(reply).replace(/<think>[\s\S]*?<\/think>/gi, '').split('\n')) {
    const m = line.replace(/[*_`]/g, '').match(/^\s*(\d{1,2})\s*[:.)]\s*(.+)$/);
    if (m) given.set(Number(m[1]), clean(m[2]));
  }
  if (!given.size) return null;
  return QUESTIONS.filter(([, answer], i) => given.get(i + 1) === answer).length;
}
