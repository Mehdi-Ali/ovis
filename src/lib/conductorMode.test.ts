import { describe, expect, it } from "bun:test";
import { conductorAddress, withConductorAddress } from "./conductorMode.ts";
import { inboxAddress } from "./inboxMode.ts";

describe("the Conductor dashboard's address", () => {
  it("reads the conductor address", () => {
    expect(conductorAddress("?app=conductor")).toBe(true);
    expect(conductorAddress("?pane=p1&app=conductor")).toBe(true);
    expect(conductorAddress("?app=inbox")).toBe(false);
    expect(conductorAddress("")).toBe(false);
  });

  it("sets and clears the address", () => {
    expect(withConductorAddress("?pane=p1", true)).toBe("?pane=p1&app=conductor");
    expect(withConductorAddress("?pane=p1&app=conductor", false)).toBe("?pane=p1");
    expect(withConductorAddress("?app=conductor", false)).toBe("");
  });

  it("leaves the inbox address alone", () => {
    expect(withConductorAddress("?app=inbox", false)).toBe("?app=inbox");
    expect(inboxAddress("?app=conductor")).toBe(false);
  });
});
