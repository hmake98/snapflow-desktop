/**
 * The storage interfaces in `stores.ts`, kept in electron-store files on this
 * computer. Connector tokens are kept apart from the connector records,
 * encrypted with the OS keychain (`utils/secret-box.ts`).
 */

import Store from "electron-store";
import log from "electron-log";
import { decryptSecret, encryptSecret } from "../utils/secret-box";
import type {
  ConnectorSecrets,
  ConnectorSecretStore,
  DataStores,
  OnboardingProgress,
  OnboardingStore,
  Profile,
  ProfileStore,
  RecordStore,
} from "./stores";

/** The part of electron-store the local stores use, so tests can pass a Map. */
export interface KeyValue {
  get(key: string): unknown;
  set(key: string, value: unknown): void;
  delete(key: string): void;
  keys(): string[];
}

const copy = <T>(value: T): T =>
  value === undefined ? value : JSON.parse(JSON.stringify(value));

export function mapKeyValue(map = new Map<string, unknown>()): KeyValue {
  return {
    get: (key) => copy(map.get(key)),
    set: (key, value) => void map.set(key, copy(value)),
    delete: (key) => void map.delete(key),
    keys: () => Array.from(map.keys()),
  };
}

/** An electron-store file in the app's data folder. */
export function openKeyValue(name: string): KeyValue {
  const store = new Store<Record<string, unknown>>({ name });
  return {
    get: (key) => store.get(key),
    set: (key, value) => store.set(key, value),
    delete: (key) => store.delete(key),
    keys: () => Object.keys(store.store),
  };
}

export class LocalRecordStore<
  T extends { id: string },
> implements RecordStore<T> {
  constructor(
    private readonly kv: KeyValue,
    private readonly key: string
  ) {}

  list(): T[] {
    const rows = this.kv.get(this.key);
    return Array.isArray(rows) ? (rows as T[]) : [];
  }

  get(id: string): T | null {
    return this.list().find((row) => row.id === id) ?? null;
  }

  put(record: T): T {
    const rows = this.list();
    const index = rows.findIndex((row) => row.id === record.id);
    if (index === -1) rows.push(record);
    else rows[index] = record;
    this.kv.set(this.key, rows);
    return record;
  }

  remove(id: string): void {
    this.kv.set(
      this.key,
      this.list().filter((row) => row.id !== id)
    );
  }
}

class LocalValue<T> {
  constructor(
    private readonly kv: KeyValue,
    private readonly key: string
  ) {}

  get(): T | null {
    return (this.kv.get(this.key) as T | undefined) ?? null;
  }

  set(value: T): void {
    this.kv.set(this.key, value);
  }
}

export function createLocalStores(kv: KeyValue): DataStores {
  return {
    profile: new LocalValue<Profile>(kv, "profile") as ProfileStore,
    tenants: new LocalRecordStore(kv, "tenants"),
    workspaces: new LocalRecordStore(kv, "workspaces"),
    connectors: new LocalRecordStore(kv, "connectors"),
    codeSources: new LocalRecordStore(kv, "codeSources"),
    onboarding: new LocalValue<OnboardingProgress>(
      kv,
      "onboarding"
    ) as OnboardingStore,
  };
}

/** Connector tokens, each connector's set encrypted as one value. */
export class LocalConnectorSecrets implements ConnectorSecretStore {
  constructor(
    private readonly kv: KeyValue,
    private readonly encrypt: (text: string) => string = encryptSecret,
    private readonly decrypt: (text: string) => string = decryptSecret
  ) {}

  get(connectorId: string): ConnectorSecrets {
    const stored = this.kv.get(connectorId);
    if (typeof stored !== "string") return {};
    try {
      return JSON.parse(this.decrypt(stored)) as ConnectorSecrets;
    } catch (error) {
      log.warn("[Secrets] Could not read stored connector tokens:", error);
      return {};
    }
  }

  set(connectorId: string, secrets: ConnectorSecrets): void {
    this.kv.set(connectorId, this.encrypt(JSON.stringify(secrets)));
  }

  remove(connectorId: string): void {
    this.kv.delete(connectorId);
  }
}

let stores: DataStores | null = null;
let secretKv: KeyValue | null = null;

/** The stores this computer uses, opened on first use. */
export function localStores(): DataStores {
  stores ??= createLocalStores(openKeyValue("snapflow-local-data"));
  return stores;
}

/** Encrypted per-connector tokens and the user's own tracker app details. */
export function localSecretKeyValue(): KeyValue {
  secretKv ??= openKeyValue("snapflow-tracker-secrets");
  return secretKv;
}
