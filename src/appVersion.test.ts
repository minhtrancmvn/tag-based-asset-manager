import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEVELOPMENT_VERSION, getAppVersion, shortCommit } from "./appVersion";
import { getVersion } from "@tauri-apps/api/app";
import { isTauri } from "@tauri-apps/api/core";

vi.mock("@tauri-apps/api/app", () => ({ getVersion: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ isTauri: vi.fn() }));

beforeEach(() => vi.clearAllMocks());

describe("getAppVersion", () => {
  it("returns the native application version in desktop builds", async () => {
    vi.mocked(isTauri).mockReturnValue(true);
    vi.mocked(getVersion).mockResolvedValue("0.2.0");

    await expect(getAppVersion()).resolves.toBe("Version 0.2.0");
  });

  it("adds the short source commit when the build has one", async () => {
    vi.mocked(isTauri).mockReturnValue(true);
    vi.mocked(getVersion).mockResolvedValue("0.2.0");

    await expect(getAppVersion("3361652b2ddacebcd3e4dfd1b4da50b97c32585c")).resolves.toBe("Version 0.2.0 (3361652)");
  });

  it("ignores anything that is not a full commit ID", () => {
    for (const value of [undefined, "", "main", "3361652", "Z".repeat(40)]) expect(shortCommit(value)).toBeNull();
  });

  it("returns a development fallback in browser builds without querying native metadata", async () => {
    vi.mocked(isTauri).mockReturnValue(false);

    await expect(getAppVersion()).resolves.toBe(DEVELOPMENT_VERSION);
    expect(getVersion).not.toHaveBeenCalled();
  });

  it("returns a development fallback when native metadata is unavailable", async () => {
    vi.mocked(isTauri).mockReturnValue(true);
    vi.mocked(getVersion).mockRejectedValue(new Error("native metadata unavailable"));

    await expect(getAppVersion()).resolves.toBe(DEVELOPMENT_VERSION);
  });
});
