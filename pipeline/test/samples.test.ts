// The samples (platform-api api-0006 D5): written from the team's examples,
// and the curl check that holds each one to the spec.

import { readFileSync } from "node:fs";
import { resources, type Group, type Operation } from "@sagamento/api-conventions";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { merge, openApi, type Document } from "../src/merge.ts";
import { checkCurl, readCurl, samples } from "../src/samples.ts";

const stations = parse(readFileSync(new URL("./fixtures/stations.yaml", import.meta.url), "utf8")) as Document;
const doc = merge([{ stack: "stations", key: "stations.yaml", sha256: "0".repeat(64), document: stations }]);
const { samples: all, python: calls } = samples(doc);
const sample = (id: string) => all.find((s) => s.operationId === id)!;
const ops = new Map<string, Operation>();
(function walk(group: Group) {
  for (const op of group.operations) ops.set(op.operationId, op);
  group.children.forEach(walk);
})(resources(openApi(doc)));
const op = (id: string) => ops.get(id)!;

describe("the samples", () => {
  it("cover every operation", () => {
    expect(all.map((s) => s.operationId).sort()).toEqual([...ops.keys()].sort());
  });

  it("read the token from SAGAMENTO_TOKEN in every language", () => {
    for (const s of all) {
      expect(s.typescript).toContain("new Sagamento({ token: process.env.SAGAMENTO_TOKEN! })");
      expect(s.curl).toContain('-H "Authorization: Bearer $SAGAMENTO_TOKEN"');
    }
  });

  it("walk every result of a list, and leave the paging to the SDK", () => {
    const s = sample("listOrganizationStations");
    expect(s.typescript).toMatch(/for await \(const station of api\.organizations\.stations\.list\("[^"]+"\)\) \{/);
    expect(calls.find((c) => c.operationId === "listOrganizationStations")).toMatchObject({
      chain: "api.organizations.stations",
      verb: "list",
      path: ["0193a5e2-4b1c-7d2e-8f3a-1b2c3d4e5f60"],
      query: [],
      bodyType: null,
      result: "station",
    });
    expect(s.curl).not.toContain("cursor");
  });

  it("hand the Python writer each body as the team's JSON, with its type's name", () => {
    expect(calls.find((c) => c.operationId === "updateOrganization")).toMatchObject({
      bodyType: "OrganizationChanges",
      body: { name: "Harbour Radio Group North" },
      result: "organization",
    });
  });

  it("send a PATCH's named example, and a new Idempotency-Key from curl", () => {
    const s = sample("updateOrganization");
    expect(readCurl(s.curl).body).toEqual({ name: "Harbour Radio Group North" });
    expect(s.curl).toContain('-H "Idempotency-Key: \\"$(uuidgen)\\""');
  });

  it("keep the spec, every curl one", () => {
    for (const s of all) expect(checkCurl(doc, op(s.operationId), s.curl)).toEqual([]);
  });
});

describe("the curl check", () => {
  const create = sample("createStation").curl;

  it("refuses the wrong method or address", () => {
    expect(checkCurl(doc, op("createStation"), create.replace("-X POST", "-X PUT"))).toContain("sends PUT, not POST");
    expect(checkCurl(doc, op("createStation"), create.replace("/v1/stations", "/v1/station"))).toContain(
      "goes to /v1/station, which isn't /v1/stations",
    );
  });

  it("refuses a sample that doesn't sign in, or sends no new Idempotency-Key", () => {
    expect(checkCurl(doc, op("createStation"), create.replace("$SAGAMENTO_TOKEN", "abc"))).toContain("doesn't sign in with $SAGAMENTO_TOKEN");
    expect(checkCurl(doc, op("createStation"), create.replace(/ \\\n {2}-H "Idempotency-Key[^\n]*/, ""))).toContain("sends no new Idempotency-Key");
  });

  it("refuses a body the request schema doesn't allow", () => {
    const broken = create.replace('"callLetters": "HRBFM"', '"callLetters": 7');
    expect(checkCurl(doc, op("createStation"), broken)).toEqual([expect.stringMatching(/^its body isn't valid against the request schema: .*callLetters must be string/)]);
  });
});
