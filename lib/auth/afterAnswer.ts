import { after } from "next/server";
import { requestPersist } from "../persistence/signal";

/**
 * Does something once the answer has gone out, for work whose length would
 * tell the caller what the answer does not: sending an email takes a moment,
 * and sending none takes none. Outside a request (tests, the daily job) it is
 * done at once, and waited for.
 *
 * If the server stops in between, it is not done. That is right for a code,
 * which the person can ask for again, and wrong for a warning or a release.
 */
export async function afterAnswer(work: () => Promise<unknown>): Promise<void> {
  const job = async () => {
    await work();
    requestPersist();
  };
  try {
    after(job);
  } catch {
    await job();
  }
}
