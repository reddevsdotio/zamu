// Preloaded into the web server of the site screenshots (node --import): stops its clock at SITE_CLOCK, so what
// Home and the milestone page work out from "today" is the same on every run. Only Date stands still; timers run.
const at = Date.parse(process.env.SITE_CLOCK ?? '');
if (Number.isNaN(at)) throw new Error('SITE_CLOCK is not set to a time');

const RealDate = Date;
RealDate.now = () => at;
globalThis.Date = new Proxy(RealDate, {
  construct: (target, args, newTarget) =>
    Reflect.construct(target, args.length === 0 ? [at] : args, newTarget),
  apply: () => new RealDate(at).toString(),
});
RealDate.prototype.constructor = globalThis.Date;

export {};
