/**
 * A change made through a route that answers without `respond` (the vault,
 * settings, heartbeat, billing webhook) is still written to the database
 * right after the answer, not up to a second later. `persistAfterResponse`
 * is what lib/auth/http.ts `requireSession` calls; reads skip it.
 *
 * Found by the restore drill (docs/deploy.md §7): a dump taken straight after
 * adding a note did not hold the note.
 */

import { afterEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { persistAfterResponse } from "@/lib/auth/http";
import { onPersistRequest } from "@/lib/persistence/signal";

function countRequests(): { n: () => number } {
  let n = 0;
  onPersistRequest(() => {
    n += 1;
  });
  return { n: () => n };
}

describe("persistAfterResponse", () => {
  afterEach(() => onPersistRequest(undefined));

  for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
    test(`${method} asks for a write`, () => {
      const seen = countRequests();
      persistAfterResponse(new Request("http://localhost/api/vault", { method }));
      assert.equal(seen.n(), 1);
    });
  }

  for (const method of ["GET", "HEAD", "OPTIONS"]) {
    test(`${method} changes nothing, so asks for nothing`, () => {
      const seen = countRequests();
      persistAfterResponse(new Request("http://localhost/api/vault", { method }));
      assert.equal(seen.n(), 0);
    });
  }
});
