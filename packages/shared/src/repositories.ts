import type {
  ClientCreateInput,
  ClientDTO,
  ClientRevealSecretResult,
  ClientUpdateInput,
} from './client.js';
import type { Experiment, ExperimentCreateInput, ExperimentUpdateInput } from './experiment.js';
import type { Run, RunSummary } from './run.js';
import type { Server, ServerCreateInput, ServerUpdateInput } from './server.js';

export interface SecretStore {
  isKeychainAvailable(): boolean;
  encrypt(plaintext: string): Promise<string> | string;
  decrypt(ciphertext: string): Promise<string> | string;
}

export interface ServerRepository {
  list(): Promise<Server[]>;
  getById(id: string): Promise<Server | null>;
  create(input: ServerCreateInput): Promise<Server>;
  update(id: string, input: ServerUpdateInput): Promise<Server>;
  delete(id: string): Promise<void>;
}

export interface ClientRepository {
  list(serverId?: string): Promise<ClientDTO[]>;
  getById(id: string): Promise<ClientDTO | null>;
  create(input: ClientCreateInput): Promise<ClientDTO>;
  update(id: string, input: ClientUpdateInput): Promise<ClientDTO>;
  delete(id: string): Promise<void>;
  revealSecret(id: string): Promise<ClientRevealSecretResult>;
}

export interface ExperimentRepository {
  list(clientId?: string): Promise<Experiment[]>;
  getById(id: string): Promise<Experiment | null>;
  create(input: ExperimentCreateInput): Promise<Experiment>;
  update(id: string, input: ExperimentUpdateInput): Promise<Experiment>;
  delete(id: string): Promise<void>;
  duplicate(id: string, newName?: string): Promise<Experiment>;
}

export interface RunListFilter {
  experimentId?: string;
  clientId?: string;
  serverId?: string;
}

export interface RunRepository {
  list(filter?: RunListFilter): Promise<RunSummary[]>;
  getById(id: string): Promise<Run | null>;
  save(run: Run): Promise<Run>;
  delete(id: string): Promise<void>;
}
