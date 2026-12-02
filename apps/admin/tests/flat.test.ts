import { describe, expect, it } from "vitest";
import { checksFailing, longDate, pageCheck, spreads } from "../src/lib/flat";
import type { ExportRow } from "../src/types";

const row = (pages?: NonNullable<ExportRow["press"]>["pages"]): ExportRow => ({ id: "x", format: "pdf_press", status: "done", url: "/u", press: { pass: false, progress: 100, message: "", zip_url: null, report_url: null, max_ink_pct: 245, min_ppi: 200, failed: ["Page 2, Total ink within limit: max 245%"], pages } });

describe("flatplan words", () => {
  it("pairs facing pages", () => {
    expect(spreads([1, 2, 3, 4, 5, 6])).toEqual([[1], [2, 3], [4, 5], [6]]);
    expect(spreads([])).toEqual([]);
  });
  it("reads the print check per page, and from the failed lines of an older check", () => {
    const r = row([{ page: 1, max_ink_pct: 245, min_ppi: 180, rules: [{ id: "ink", pass: false, detail: "x" }, { id: "images", pass: true, detail: "y" }] }]);
    expect(pageCheck(r, 1).state).toBe("fail");
    expect(pageCheck(r, 1).rows.map((x) => [x.name, x.found, x.pass])).toEqual([["Ink limit", "245%", false], ["Lowest photo ppi", "180 ppi", true]]);
    expect(checksFailing(r)).toBe(1);
    expect(pageCheck(row(), 2).state).toBe("fail");
    expect(pageCheck(row(), 1).state).toBe("none");
    expect(checksFailing(undefined)).toBeNull();
  });
  it("writes the date in full", () => expect(longDate("2026-12-03")).toBe("Thursday, 3 December 2026"));
});
