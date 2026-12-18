import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const sentry = vi.hoisted(() => ({
  init: vi.fn(),
  captureRouterTransitionStart: vi.fn(),
  serveTunnelIntegration: vi.fn((options: { path?: string }) => ({ name: "ServeTunnel", options })),
}));
vi.mock("@sentry/nextjs", () => sentry);

const DSN = "https://ours@o111.ingest.sentry.io/222";

beforeEach(() => {
  vi.resetModules();
  sentry.init.mockClear();
  sentry.serveTunnelIntegration.mockClear();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("instrumentation-client.ts", () => {
  it("sends browser reports through the /monitoring tunnel", async () => {
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", DSN);
    await import("@/instrumentation-client");
    expect(sentry.init).toHaveBeenCalledWith(
      expect.objectContaining({ dsn: DSN, tunnel: { path: "/monitoring" } })
    );
  });

  it("stays off without a DSN", async () => {
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "");
    await import("@/instrumentation-client");
    expect(sentry.init).not.toHaveBeenCalled();
  });

  it("exports the navigation hook Next calls on router transitions", async () => {
    const client = await import("@/instrumentation-client");
    expect(client.onRouterTransitionStart).toBe(sentry.captureRouterTransitionStart);
  });
});

describe("instrumentation.ts", () => {
  it("serves the /monitoring tunnel from the Node server", async () => {
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", DSN);
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    const { register } = await import("@/instrumentation");
    await register();
    expect(sentry.serveTunnelIntegration).toHaveBeenCalledWith({ path: "/monitoring" });
    expect(sentry.init).toHaveBeenCalledWith(
      expect.objectContaining({
        dsn: DSN,
        integrations: [{ name: "ServeTunnel", options: { path: "/monitoring" } }],
      })
    );
  });

  it("adds no tunnel on the edge runtime", async () => {
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", DSN);
    vi.stubEnv("NEXT_RUNTIME", "edge");
    const { register } = await import("@/instrumentation");
    await register();
    expect(sentry.init).toHaveBeenCalledWith(expect.not.objectContaining({ integrations: expect.anything() }));
    expect(sentry.serveTunnelIntegration).not.toHaveBeenCalled();
  });
});
