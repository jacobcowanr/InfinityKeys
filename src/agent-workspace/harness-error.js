export class HarnessError extends Error {
  constructor(code, message) { super(message); this.name = 'HarnessError'; this.code = code; }
}
