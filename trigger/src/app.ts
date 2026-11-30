// app — the GitHub App sagamento-sdk-release, signed in through its key in
// KMS (platform ADR 0089 D8). Used by the trigger's function (handler.ts)
// and by release.yml's record job (token.ts), each under its own AWS role;
// the key's policy lets only those two sign.
//
// Not secrets: the App's client ID and installation ID, the same as
// platform-infra's stacks/platform-developer-site/release-app.json.

import { KMSClient, SignCommand } from "@aws-sdk/client-kms";

import type { AppIdentity, Signer } from "./github-app.ts";

export const app: AppIdentity = {
  clientId: "Iv23liGltu6PtNFNPqTJ",
  installationId: "187290479",
  keyAlias: "alias/broadcast-platform-developer-site-release-app",
  // One region only (the stack's README): a release waits if it is down.
  regions: ["us-east-1"],
  userAgent: "sagamento-sdk-release",
};

const clients = new Map<string, KMSClient>();
const kms = (region: string): KMSClient => {
  let client = clients.get(region);
  if (!client) {
    client = new KMSClient({ region });
    clients.set(region, client);
  }
  return client;
};

export const sign: Signer = async (message, region) => {
  const out = await kms(region).send(
    new SignCommand({
      KeyId: app.keyAlias,
      Message: message,
      MessageType: "RAW",
      SigningAlgorithm: "RSASSA_PKCS1_V1_5_SHA_256",
    }),
  );
  if (!out.Signature) throw new Error(`KMS returned no signature in ${region}`);
  return Buffer.from(out.Signature);
};
