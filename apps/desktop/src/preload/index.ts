import {
  IPC_EVENT_CHANNELS,
  IPC_INVOKE_CHANNELS,
  type IpcContract,
  type IpcEventChannel,
  type IpcEventMap,
  type IpcInvokeChannel,
  type IpcInvokeMap,
  type IpcRequestArgs,
  type RunUpdatedEvent,
  type ServerUpdatedEvent,
} from '@oidc-playground/shared';
import { type IpcRendererEvent, contextBridge, ipcRenderer } from 'electron';

export interface OidcApi extends IpcContract {
  onRunUpdated(listener: (payload: RunUpdatedEvent) => void): () => void;
  onServerUpdated(listener: (payload: ServerUpdatedEvent) => void): () => void;
}

const ALLOWED_INVOKE_CHANNELS = new Set<string>(IPC_INVOKE_CHANNELS);
const ALLOWED_EVENT_CHANNELS = new Set<string>(IPC_EVENT_CHANNELS);

function invoke<K extends IpcInvokeChannel>(
  channel: K,
  ...args: IpcRequestArgs<K>
): IpcInvokeMap[K]['response'] extends undefined
  ? Promise<void>
  : Promise<IpcInvokeMap[K]['response']> {
  if (!ALLOWED_INVOKE_CHANNELS.has(channel)) {
    return Promise.reject(
      new Error(`Blocked disallowed IPC invoke channel: "${String(channel)}"`),
    ) as IpcInvokeMap[K]['response'] extends undefined
      ? Promise<void>
      : Promise<IpcInvokeMap[K]['response']>;
  }
  return ipcRenderer.invoke(channel, ...args) as IpcInvokeMap[K]['response'] extends undefined
    ? Promise<void>
    : Promise<IpcInvokeMap[K]['response']>;
}

function on<K extends IpcEventChannel>(
  channel: K,
  listener: (payload: IpcEventMap[K]) => void,
): () => void {
  if (!ALLOWED_EVENT_CHANNELS.has(channel)) {
    throw new Error(`Blocked disallowed IPC event channel: "${String(channel)}"`);
  }
  const wrappedListener = (_event: IpcRendererEvent, payload: IpcEventMap[K]): void => {
    listener(payload);
  };
  ipcRenderer.on(channel, wrappedListener);
  return () => {
    ipcRenderer.removeListener(channel, wrappedListener);
  };
}

const oidcApi: OidcApi = {
  invoke,
  on,
  onRunUpdated(listener) {
    return on('run:updated', listener);
  },
  onServerUpdated(listener) {
    return on('server:updated', listener);
  },
};

contextBridge.exposeInMainWorld('oidcApi', oidcApi);
