// The Sagamento API for TypeScript and JavaScript: one client for every
// resource (platform ADR 0089 D13).
//
//   const api = new Sagamento({ token });
//   const station = await api.stations.get(stationId);
//   for await (const s of api.organizations.stations.list(organizationId)) { … }

export { Sagamento } from "./resources.gen.js";
export { SagamentoError, type FieldProblem } from "./error.js";
export type { SagamentoOptions, Page } from "./core.js";
export type { RetryPolicy } from "./retry.js";
export type * from "./generated/types.gen.js";
