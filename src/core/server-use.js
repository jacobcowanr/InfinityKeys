// How busy each linked key is: requests in progress and when it was last used. In memory only, so after a
// restart the idle clock starts from launch.
export function createUse({ now = () => Date.now() } = {}) {
  const born = now();
  const flights = new Map();
  const last = new Map();
  const touch = (id) => { last.set(id, now()); };
  return {
    touch,
    inFlight: (id) => flights.get(id) || 0,
    lastUsed: (id) => last.get(id) ?? born,
    /** A request started. Call the returned function once it is over (extra calls do nothing). */
    begin(id) {
      flights.set(id, (flights.get(id) || 0) + 1);
      touch(id);
      let open = true;
      return () => {
        if (!open) return;
        open = false;
        flights.set(id, flights.get(id) - 1);
        touch(id);
      };
    }
  };
}
