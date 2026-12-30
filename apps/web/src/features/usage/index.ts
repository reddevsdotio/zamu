// Usage analytics in the browser (M11): <UsageCapture /> in the workspace layout, track() for the rest.
// Modules without React, and the kit, import ~/features/usage/track directly.

export { track, trackKnown } from './track';
export { UsageCapture } from './UsageCapture';
