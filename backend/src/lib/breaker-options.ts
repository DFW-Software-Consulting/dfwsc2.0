import { EventEmitter } from "node:events";

// opossum gives every breaker a bucket-rotation interval and a snapshot interval of its own.
// Nothing here reads snapshots or latency percentiles, so both are off, and one interval rotates
// the windows of all breakers. Rotation has to stay: it expires the counts in the rolling window.

/** opossum's default bucket width: a 10 s window split into 10 buckets. */
const BUCKET_INTERVAL_MS = 1_000;

const rotateBucketController = new EventEmitter();
// One listener per breaker.
rotateBucketController.setMaxListeners(0);
setInterval(() => rotateBucketController.emit("rotate"), BUCKET_INTERVAL_MS).unref();

export const sharedBreakerOptions = {
  enableSnapshots: false,
  rollingPercentilesEnabled: false,
  rotateBucketController,
};
