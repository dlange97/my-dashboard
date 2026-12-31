import { lazy } from "react";

/** A code-split part of the app did not load: offline without a cached copy, or a release replaced the files. */
export class ChunkLoadError extends Error {
  constructor(cause) {
    super("A part of the application could not be loaded.", { cause });
    this.name = "ChunkLoadError";
  }
}

/**
 * `React.lazy` whose failed download is recognised by <ChunkBoundary>. After a release an old open tab asks for
 * files that no longer exist (404, never HTML): without this the rejected import unmounts the whole app.
 */
export function lazyChunk(load) {
  return lazy(() =>
    load().catch((cause) => {
      throw new ChunkLoadError(cause);
    }),
  );
}
