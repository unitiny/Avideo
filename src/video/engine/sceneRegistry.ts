import type { EpisodeSceneKind } from './schema';
import type { SceneRenderContext } from './scenes/primitives';

export type SceneRendererFn<TData = unknown> = (rc: SceneRenderContext, data: TData) => void;

export interface SceneRendererDescriptor<TData = unknown> {
  kind: EpisodeSceneKind | string;
  version: number;
  label: string;
  description?: string;
  /** Frozen versions cannot be overwritten in-place, preserving historical episode fidelity */
  frozen?: boolean;
  /** Indicates whether the renderer consumes rc.style tokens dynamically */
  supportsDynamicStyle?: boolean;
  render: SceneRendererFn<TData>;
}

export interface SceneRendererSummary {
  key: string;
  kind: string;
  version: number;
  label: string;
  description?: string;
  frozen: boolean;
  supportsDynamicStyle: boolean;
}

export class SceneRegistryError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'SceneRegistryError';
    this.code = code;
  }
}

export function formatSceneRendererKey(kind: string, version = 1): string {
  return `${kind}@${version}`;
}

export function parseSceneRendererKey(key: string): { kind: string; version: number } | null {
  const atIdx = key.lastIndexOf('@');
  if (atIdx <= 0) return null;
  const kind = key.slice(0, atIdx).trim();
  const version = Number(key.slice(atIdx + 1));
  if (!kind || !Number.isInteger(version) || version <= 0) return null;
  return { kind, version };
}

export interface SceneRegistry {
  register<TData>(descriptor: SceneRendererDescriptor<TData>): void;
  resolve(kind: string, version?: number): SceneRendererDescriptor<unknown>;
  has(kind: string, version?: number): boolean;
  getLatestVersion(kind: string): number | undefined;
  list(): SceneRendererSummary[];
}

export function createSceneRegistry(): SceneRegistry {
  const registry = new Map<string, SceneRendererDescriptor<unknown>>();

  const register = <TData>(descriptor: SceneRendererDescriptor<TData>): void => {
    if (!descriptor.kind || !descriptor.kind.trim()) {
      throw new SceneRegistryError('SCENE_KIND_INVALID', 'Scene kind must be a non-empty string');
    }
    if (!Number.isInteger(descriptor.version) || descriptor.version <= 0) {
      throw new SceneRegistryError(
        'SCENE_VERSION_INVALID',
        `Scene "${descriptor.kind}" version must be a positive integer, got ${descriptor.version}`
      );
    }
    const key = formatSceneRendererKey(descriptor.kind, descriptor.version);
    const existing = registry.get(key);
    if (existing?.frozen) {
      throw new SceneRegistryError(
        'FROZEN_RENDERER_IMMUTABLE',
        `Renderer "${key}" is frozen for historical compatibility and cannot be overwritten. Register "${descriptor.kind}@${descriptor.version + 1}" instead.`
      );
    }
    registry.set(key, descriptor as SceneRendererDescriptor<unknown>);
  };

  const resolve = (kind: string, version?: number): SceneRendererDescriptor<unknown> => {
    const targetVersion = version ?? 1;
    const key = formatSceneRendererKey(kind, targetVersion);
    const found = registry.get(key);
    if (!found) {
      throw new SceneRegistryError(
        'SCENE_RENDERER_NOT_FOUND',
        `No scene renderer registered for "${key}". Available versions for "${kind}": [${listVersionsForKind(kind).join(', ') || 'none'}]`
      );
    }
    return found;
  };

  const listVersionsForKind = (kind: string): number[] => {
    const versions: number[] = [];
    for (const desc of registry.values()) {
      if (desc.kind === kind) versions.push(desc.version);
    }
    return versions.sort((a, b) => a - b);
  };

  const has = (kind: string, version?: number): boolean => {
    const targetVersion = version ?? 1;
    return registry.has(formatSceneRendererKey(kind, targetVersion));
  };

  const getLatestVersion = (kind: string): number | undefined => {
    const versions = listVersionsForKind(kind);
    return versions.length > 0 ? versions[versions.length - 1] : undefined;
  };

  const list = (): SceneRendererSummary[] =>
    Array.from(registry.values())
      .map((d) => ({
        key: formatSceneRendererKey(d.kind, d.version),
        kind: d.kind,
        version: d.version,
        label: d.label,
        description: d.description,
        frozen: Boolean(d.frozen),
        supportsDynamicStyle: Boolean(d.supportsDynamicStyle),
      }))
      .sort((a, b) => (a.kind !== b.kind ? a.kind.localeCompare(b.kind) : a.version - b.version));

  return { register, resolve, has, getLatestVersion, list };
}
