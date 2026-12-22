import { availableParallelism, totalmem } from "node:os";
import { decideWorkerCount } from "./plan";

/** Workers asked for: TEST_WORKERS, else what this process's CPU and memory limits carry. */
export function readRequestedWorkers(): number {
  // availableParallelism() honours affinity and cgroup CPU quotas; constrainedMemory()
  // is the cgroup memory limit, or 0 (or a huge number) when there is none.
  const limit = process.constrainedMemory();
  return decideWorkerCount({
    requested: process.env.TEST_WORKERS,
    cpus: availableParallelism(),
    memoryBytes: limit > 0 ? Math.min(limit, totalmem()) : totalmem(),
  });
}
