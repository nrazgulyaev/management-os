import "server-only";

import type { ChannelTransportAccount } from "@/lib/db/schema/channel-delivery";
import { decryptCredentials, encryptCredentials, isEncryptedBlob } from "../credentials-crypto";
import { channelCredentialsSecret } from "../credentials";
import { ChannexTransport } from "./channex";
import type { ChannelTransport } from "./transport";

export const sealSecret = (value: string) => encryptCredentials(value, channelCredentialsSecret());

export function openSecret(blob: unknown): string {
  if (!isEncryptedBlob(blob)) throw new Error("The stored key cannot be read.");
  return decryptCredentials(blob, channelCredentialsSecret());
}

/** Tests put their own transport here; everything else uses the account's. */
export type TransportFor = (account: ChannelTransportAccount) => ChannelTransport;

/** Which transport an account uses. The only place that knows providers by name. */
export const openTransport: TransportFor = (account) =>
  new ChannexTransport({
    apiKey: (JSON.parse(openSecret(account.credentials)) as { apiKey: string }).apiKey,
    environment: account.environment,
    groupId: account.externalGroupId,
  });
