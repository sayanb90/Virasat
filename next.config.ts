import type { NextConfig } from "next";

/**
 * One repo, three builds, chosen by BUILD_TARGET:
 *
 *   (unset)  Combined. App and /api on one origin. Development, and the
 *            original single-server test harness.
 *
 *   app      The UI as a static export (`out/`), which the native app ships
 *            inside its bundle. `pageExtensions: ["tsx"]` is what removes the
 *            server: every route handler is `route.ts` and the proxy is
 *            `proxy.ts`, and a static export supports neither, so limiting
 *            routing files to `.tsx` drops all of them without moving a
 *            file. Every routing file outside app/api is `.tsx` — keep it
 *            that way, or it will silently vanish from the app build.
 *            Set NEXT_PUBLIC_API_BASE to the API host. With
 *            NEXT_PUBLIC_NATIVE=1 (`npm run build:native`) this is the build
 *            the iOS and Android shells carry.
 *
 *   api      The same app, deployed as the API host. proxy.ts limits it to
 *            /api and the few pages a browser opens from an email link, and
 *            answers CORS for the native app's origins. With STANDALONE=1
 *            (the Docker image) it is built as a standalone server.
 */
const target = process.env.BUILD_TARGET;

// Inside the shell the page's origin is capacitor://localhost, so a relative
// /api has nothing to reach. Fail the build rather than ship that.
if (process.env.NEXT_PUBLIC_NATIVE === "1" && !process.env.NEXT_PUBLIC_API_BASE) {
  throw new Error("The native build needs NEXT_PUBLIC_API_BASE: the app has no /api of its own.");
}

/**
 * The proxy buffers each request body, and cuts it off at 10 MB by default.
 * A note with the largest file allowed (lib/handover/limits.ts, 12 MB) is
 * about 50 MB on its way here, because it travels as text. A Beneficiary's
 * family copy comes one PDF a request, under 19 MB each.
 */
const server: NextConfig = { experimental: { proxyClientMaxBodySize: "64mb" } };

const nextConfig: NextConfig =
  target === "app"
    ? { output: "export", pageExtensions: ["tsx"] }
    : target === "api"
      ? {
          ...server,
          env: { LEGACRYPT_API_ONLY: "1" },
          // The Docker image (deploy/Dockerfile) sets STANDALONE=1: a
          // self-contained server.js with only the files it needs.
          ...(process.env.STANDALONE === "1" ? { output: "standalone" as const } : {}),
        }
      : server;

export default nextConfig;
