import { beforeEach, describe, expect, it } from "bun:test";

import type { PinnedDoc } from "../../shared/pinned-docs.ts";
import { isPinned, pinnedDocsOf, receivePinnedDocs, resetPinnedDocs, stopsAsking, subscribePinnedDocs } from "./pinnedDocs.ts";
import { ApiError } from "./api.ts";

const pin = (path: string, title = path, pane = "w1:p1"): PinnedDoc => ({ pane, path, title, pinned_at: "2026-12-10T10:00:00.000Z" });

describe("the pins a page holds", () => {
  beforeEach(() => resetPinnedDocs());

  it("holds none for a pane it was told nothing about, as one list", () => {
    expect(pinnedDocsOf("w1:p1")).toEqual([]);
    expect(pinnedDocsOf("w1:p1")).toBe(pinnedDocsOf("w9:p9"));
  });

  it("keeps what a pane was told and tells its listeners", () => {
    let told = 0;
    const stop = subscribePinnedDocs(() => { told += 1; });
    receivePinnedDocs("w1:p1", [pin("C:\\a.md", "A")]);
    expect(pinnedDocsOf("w1:p1").map((doc) => doc.title)).toEqual(["A"]);
    expect(pinnedDocsOf("w1:p2")).toEqual([]);
    expect(told).toBe(1);
    stop();
    receivePinnedDocs("w1:p1", []);
    expect(told).toBe(1);
  });

  it("keeps the same list, and tells nobody, when a poll brings nothing new", () => {
    receivePinnedDocs("w1:p1", [pin("C:\\a.md", "A")]);
    const before = pinnedDocsOf("w1:p1");
    let told = 0;
    subscribePinnedDocs(() => { told += 1; });
    receivePinnedDocs("w1:p1", [pin("C:\\a.md", "A")]);
    expect(pinnedDocsOf("w1:p1")).toBe(before);
    expect(told).toBe(0);
    receivePinnedDocs("w1:p1", [pin("C:\\a.md", "Renamed")]);
    expect(told).toBe(1);
  });

  it("knows a pinned file whatever its slashes and case", () => {
    const pins = [pin("C:\\Docs\\plan.md")];
    expect(isPinned(pins, "c:/docs/plan.md")).toBe(true);
    expect(isPinned(pins, "c:/docs/other.md")).toBe(false);
  });
});

describe("when the page stops asking", () => {
  it("stops for a server without the route and for a device that only watches", () => {
    expect(stopsAsking(new ApiError("/api/pinned-docs", 404, "not found", "not_found"))).toBe(true);
    expect(stopsAsking(new ApiError("/api/pinned-docs", 403, "watch", "read_only"))).toBe(true);
  });

  it("keeps asking after a failure that passes", () => {
    expect(stopsAsking(new ApiError("/api/pinned-docs", 502, "herdr", "connect_failed"))).toBe(false);
    expect(stopsAsking(new TypeError("Failed to fetch"))).toBe(false);
  });
});
