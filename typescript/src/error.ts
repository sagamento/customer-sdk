// The one error the SDK raises for an API answer (platform ADR 0089 D13):
// the Problem Details body (ADR 0077 D9) and the request ID. Act on `code`,
// never on the wording.

export interface FieldProblem {
  pointer?: string;
  code?: string;
  detail?: string;
}

export class SagamentoError extends Error {
  override name = "SagamentoError";
  readonly status: number;
  readonly code: string;
  readonly title: string;
  readonly detail: string | undefined;
  readonly type: string | undefined;
  readonly errors: readonly FieldProblem[];
  readonly requestId: string | undefined;

  constructor(init: {
    status: number;
    code: string;
    title: string;
    detail?: string;
    type?: string;
    errors?: readonly FieldProblem[];
    requestId?: string;
  }) {
    super(`${init.status} ${init.code}: ${init.detail ?? init.title}${init.requestId ? ` (request ${init.requestId})` : ""}`);
    this.status = init.status;
    this.code = init.code;
    this.title = init.title;
    this.detail = init.detail;
    this.type = init.type;
    this.errors = init.errors ?? [];
    this.requestId = init.requestId;
  }

  static from(response: Response, body: unknown): SagamentoError {
    const problem = typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
    const text = (key: string) => (typeof problem[key] === "string" ? (problem[key] as string) : undefined);
    return new SagamentoError({
      status: response.status,
      code: text("code") ?? "unexpected-response",
      title: text("title") ?? (response.statusText || `HTTP ${response.status}`),
      detail: text("detail") ?? (typeof body === "string" && body ? body : undefined),
      type: text("type"),
      errors: Array.isArray(problem.errors) ? (problem.errors as FieldProblem[]) : [],
      requestId: response.headers.get("Request-Id") ?? text("instance"),
    });
  }
}
