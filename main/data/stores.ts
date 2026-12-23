/**
 * Storage interfaces for the records SnapFlow keeps about the person using
 * it. Today they are kept on this computer (`local-stores.ts`); a team
 * backend can implement the same interfaces later without the services or
 * screens changing.
 */

import type {
  CodeSource,
  Connector,
  GitHubConnectorConfig,
  Tenant,
  Workspace,
  ZohoConnectorConfig,
} from "../../renderer/types";

export interface Profile {
  id: string;
  name: string;
  email: string;
  avatarUrl?: string;
  /** The account last signed in on this computer (ADR-0009). */
  account?: LinkedAccount;
  createdAt: string;
  updatedAt: string;
}

export interface LinkedAccount {
  id: string;
  email: string;
  linkedAt: string;
}

export interface OnboardingProgress {
  currentStep: number;
  isComplete: boolean;
}

export interface RecordStore<T extends { id: string }> {
  list(): T[];
  get(id: string): T | null;
  put(record: T): T;
  remove(id: string): void;
}

export interface ProfileStore {
  get(): Profile | null;
  set(profile: Profile): void;
}

export interface OnboardingStore {
  get(): OnboardingProgress | null;
  set(progress: OnboardingProgress): void;
}

/** Token fields, which never leave this computer's encrypted secret store. */
export type ConnectorSecrets = Partial<
  Pick<GitHubConnectorConfig, "accessToken"> &
    Pick<ZohoConnectorConfig, "accessToken" | "refreshToken">
>;

export interface ConnectorSecretStore {
  get(connectorId: string): ConnectorSecrets;
  set(connectorId: string, secrets: ConnectorSecrets): void;
  remove(connectorId: string): void;
}

export interface DataStores {
  profile: ProfileStore;
  tenants: RecordStore<Tenant>;
  workspaces: RecordStore<Workspace>;
  connectors: RecordStore<Connector>;
  codeSources: RecordStore<CodeSource>;
  onboarding: OnboardingStore;
}
