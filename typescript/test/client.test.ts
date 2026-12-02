// The resource-style client over the generated one, against a fake API:
// what goes on the wire, retries with one Idempotency-Key, paging, errors.

import { describe, expect, it } from "vitest";
import { Sagamento, SagamentoError } from "../src/index.js";

const BOOK = "0190a0b0-0000-7000-8000-000000000001";
const ORG = "0190a0b0-0000-7000-8000-0000000000aa";

type Reply = { status: number; body?: unknown; headers?: Record<string, string> } | Error;

function fakeApi(replies: Reply[]) {
  const seen: Request[] = [];
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    seen.push(request);
    const reply = replies.shift();
    if (!reply) throw new Error("no more replies");
    if (reply instanceof Error) throw reply;
    const problem = reply.status >= 400;
    return new Response(reply.body === undefined ? null : JSON.stringify(reply.body), {
      status: reply.status,
      headers: { "Content-Type": problem ? "application/problem+json" : "application/json", ...reply.headers },
    });
  };
  return { fetch: fetch as typeof globalThis.fetch, seen };
}

const book = { id: BOOK, name: "Harbour Tales" };
const problem = (status: number, code: string) => ({ type: `https://developer.sagamento.com/problems/${code}`, title: code, status, code });

function client(replies: Reply[], token: string | (() => string) = "t0k3n") {
  const api = fakeApi(replies);
  return { ...api, sdk: new Sagamento({ token, fetch: api.fetch, retry: { baseDelayMs: 0, maxDelayMs: 0 } }) };
}

describe("the resource-style client", () => {
  it("gets one resource by its ID, signed in", async () => {
    const { sdk, seen } = client([{ status: 200, body: book }]);
    expect(await sdk.books.get(BOOK)).toEqual(book);
    expect(seen[0].method).toBe("GET");
    expect(new URL(seen[0].url).pathname).toBe(`/v1/books/${BOOK}`);
    expect(seen[0].headers.get("Authorization")).toBe("Bearer t0k3n");
  });

  it("asks the token function on every call", async () => {
    let n = 0;
    const { sdk, seen } = client([{ status: 200, body: book }, { status: 200, body: book }], () => `t${++n}`);
    await sdk.books.get(BOOK);
    await sdk.books.get(BOOK);
    expect(seen.map((r) => r.headers.get("Authorization"))).toEqual(["Bearer t1", "Bearer t2"]);
  });

  it("nests a child collection under its parent", async () => {
    const { sdk, seen } = client([{ status: 200, body: { actions: ["book.read"] } }]);
    expect(await sdk.books.allowedActions.get(BOOK)).toEqual({ actions: ["book.read"] });
    expect(new URL(seen[0].url).pathname).toBe(`/v1/books/${BOOK}/allowed-actions`);
  });
});

describe("retries", () => {
  it("repeats a write with the same Idempotency-Key until it lands", async () => {
    const { sdk, seen } = client([
      { status: 503, body: problem(503, "internal") },
      new TypeError("fetch failed"),
      { status: 409, body: problem(409, "request-in-progress") },
      { status: 200, body: book },
    ]);
    expect(await sdk.books.update(BOOK, { name: "Harbour Tales" })).toEqual(book);
    const keys = seen.map((r) => r.headers.get("Idempotency-Key"));
    expect(keys).toHaveLength(4);
    expect(new Set(keys).size).toBe(1);
    expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(await Promise.all(seen.map((r) => r.text()))).toEqual(Array(4).fill('{"name":"Harbour Tales"}'));
  });

  it("gives each call its own key", async () => {
    const { sdk, seen } = client([{ status: 201, body: book }, { status: 201, body: book }]);
    await sdk.libraries.create({ name: "A" });
    await sdk.libraries.create({ name: "B" });
    expect(seen[0].headers.get("Idempotency-Key")).not.toBe(seen[1].headers.get("Idempotency-Key"));
  });

  it("stops after the policy's retries and reports the last answer", async () => {
    const { sdk, seen } = client(Array(4).fill({ status: 429, body: problem(429, "rate-limited"), headers: { "Retry-After": "0" } }));
    await expect(sdk.books.get(BOOK)).rejects.toMatchObject({ status: 429, code: "rate-limited" });
    expect(seen).toHaveLength(4);
  });

  it("never retries an answer that won't change", async () => {
    const { sdk, seen } = client([{ status: 409, body: problem(409, "conflict"), headers: { "Request-Id": "req-1" } }]);
    const error = await sdk.books.update(BOOK, { isbn: "9788700000035" }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SagamentoError);
    expect(error).toMatchObject({ status: 409, code: "conflict", requestId: "req-1" });
    expect(seen).toHaveLength(1);
  });

  it("throws the network error once retries run out", async () => {
    const { sdk } = client(Array(4).fill(new TypeError("fetch failed")));
    await expect(sdk.books.get(BOOK)).rejects.toThrow("fetch failed");
  });
});

describe("paging", () => {
  it("follows nextCursor page by page as you read", async () => {
    const a = { ...book, id: "a" };
    const b = { ...book, id: "b" };
    const c = { ...book, id: "c" };
    const { sdk, seen } = client([
      { status: 200, body: { items: [a, b], nextCursor: "0190a0b0-0000-7000-8000-00000000000b" } },
      { status: 200, body: { items: [c], nextCursor: null } },
    ]);
    const ids: string[] = [];
    for await (const s of sdk.libraries.books.list(ORG, { isbn: "9788700000035" })) ids.push(s.id);
    expect(ids).toEqual(["a", "b", "c"]);
    const urls = seen.map((r) => new URL(r.url));
    expect(urls[0].searchParams.get("cursor")).toBeNull();
    expect(urls[1].searchParams.get("cursor")).toBe("0190a0b0-0000-7000-8000-00000000000b");
    expect(urls.every((u) => u.searchParams.get("isbn") === "9788700000035")).toBe(true);
  });

  it("reads one page on request", async () => {
    const { sdk } = client([{ status: 200, body: { items: [book], nextCursor: null } }]);
    expect(await sdk.me.books.listPage()).toEqual({ items: [book], nextCursor: null });
  });
});
