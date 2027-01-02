/** fn, but its calls run one after the other. Each call gets its own result; a failed call doesn't stop the next one. */
export function inTurn(fn) {
  let last = Promise.resolve();
  return (...args) => {
    const run = last.then(() => fn(...args));
    last = run.catch(() => {});
    return run;
  };
}
