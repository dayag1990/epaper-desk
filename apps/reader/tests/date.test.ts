import { describe, expect, it } from "vitest";
import { longDate, nameFromSlug } from "../src/lib/date";

describe("the date in the reader", () => {
  it("is written out in words", () => {
    expect(longDate("2026-12-03")).toBe("Thursday, 3 December 2026");
    expect(longDate("2026-11-18")).toBe("Wednesday, 18 November 2026");
    expect(longDate("2027-01-01T00:00:00.000Z")).toBe("Friday, 1 January 2027");
  });
  it("shows anything that is not a date as it came", () => {
    expect(longDate("latest")).toBe("latest");
    expect(longDate("2026-02-31")).toBe("2026-02-31");
  });
  it("a paper known only by its slug reads as a name", () => expect(nameFromSlug("riverton-herald")).toBe("Riverton Herald"));
});
