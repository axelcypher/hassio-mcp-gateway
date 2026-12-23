// Loaded with --import into the add-on's scripts: the page listens on a free port, the tool catalog is read
// from the test's fake, and waits of the script are shortened: TEST_WAITS={"15000":50} turns 15 s into 50 ms,
// {"all":100} every wait into 100 ms.
import http from "node:http";

const PAGE_PORT = 8099;
const CATALOG = "http://127.0.0.1:3001/";

const listen = http.Server.prototype.listen;
http.Server.prototype.listen = function (port, ...rest) {
  if (port !== PAGE_PORT) return listen.call(this, port, ...rest);
  return listen.call(this, 0, () => process.send(this.address().port));
};

const { fetch } = globalThis;
globalThis.fetch = (url, options) => fetch(String(url).replace(CATALOG, process.env.TEST_CATALOG), options);

const waits = JSON.parse(process.env.TEST_WAITS);
for (const name of ["setTimeout", "setInterval"]) {
  const original = globalThis[name];
  globalThis[name] = (fn, ms, ...args) => original(fn, waits[ms] ?? waits.all ?? ms, ...args);
}
