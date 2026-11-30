import { describe, expect, it } from "vitest";
import { largest, nextVersion, pythonKind, reportKind, specKind } from "../src/version.ts";

describe("the next version", () => {
  it("starts at 0.1.0", () => {
    expect(nextVersion(undefined, "none")).toBe("0.1.0");
  });

  it("releases nothing when nothing changed", () => {
    expect(nextVersion("0.3.2", "none")).toBeUndefined();
  });

  it("below 1.0.0, raises the second number for a breaking change and the third for anything else", () => {
    expect(nextVersion("0.3.2", "major")).toBe("0.4.0");
    expect(nextVersion("0.3.2", "minor")).toBe("0.3.3");
    expect(nextVersion("0.3.2", "patch")).toBe("0.3.3");
  });

  it("from 1.0.0, follows semver", () => {
    expect(nextVersion("1.4.2", "major")).toBe("2.0.0");
    expect(nextVersion("1.4.2", "minor")).toBe("1.5.0");
    expect(nextVersion("1.4.2", "patch")).toBe("1.4.3");
  });

  it("takes the larger change", () => {
    expect(largest(["patch", "none", "minor"])).toBe("minor");
    expect(largest([])).toBe("none");
  });
});

describe("the spec diff", () => {
  const change = (level: number) => ({ id: "x", text: "t", level, operation: "GET", path: "/v1/a" });

  it("stops on a breaking change inside a live version", () => {
    expect(() => specKind([change(3)], {})).toThrow("breaking way");
  });

  it("is a minor for an addition, a patch for wording only, none for no change", () => {
    expect(specKind([change(1)], { paths: {} })).toBe("minor");
    expect(specKind([], { paths: { modified: {} } })).toBe("patch");
    expect(specKind([], {})).toBe("none");
  });
});

describe("the TypeScript surface", () => {
  const report = "## API Report\n\n// @public\nexport type Station = {\n    id: string;\n};\n";

  it("is none when only comments change", () => {
    expect(reportKind(report, report.replace("// @public", "// @public (undocumented)"))).toBe("none");
  });

  it("is a minor when lines are only added", () => {
    expect(reportKind(report, report.replace("    id: string;\n", "    id: string;\n    name?: string;\n"))).toBe("minor");
  });

  it("is a major when a line changes or goes", () => {
    expect(reportKind(report, report.replace("id: string", "id: number"))).toBe("major");
  });
});

describe("the Python surface", () => {
  it("reads python-surface.py's verdict", () => {
    expect(pythonKind("minor\nadded: resources.Added\n")).toBe("minor");
    expect(() => pythonKind("Traceback")).toThrow();
  });
});
