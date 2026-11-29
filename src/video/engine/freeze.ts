import crypto from 'node:crypto';
import type { EpisodeFreezeLock, EpisodeManifest } from './schema';
import {
  formatSceneRendererKey,
  parseSceneRendererKey,
  type SceneRegistry,
} from './sceneRegistry';
import {
  defaultStylePackRegistry,
  formatStylePackKey,
  getDefaultStylePackRefForEpisode,
  type StylePackRegistry,
} from './styles';

export interface FreezeIntegrityIssue {
  code:
    | 'NOT_FROZEN'
    | 'FROZEN_LOCK_MISSING'
    | 'FROZEN_HASH_MISMATCH'
    | 'FROZEN_RENDERER_MISSING'
    | 'FROZEN_RENDERER_DRIFT'
    | 'FROZEN_STYLE_PACK_MISSING';
  message: string;
}

export interface FreezeIntegrityReport {
  ok: boolean;
  expectedHash?: string;
  actualHash: string;
  issues: FreezeIntegrityIssue[];
}

/**
 * Deterministic canonical JSON serialization (recursive key sorting) so SHA-256 hashes
 * remain invariant across property insertion ordering or whitespace formatting.
 */
export function canonicalStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalStringify(item)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalStringify(obj[k])}`).join(',')}}`;
}

/**
 * Computes the deterministic SHA-256 content digest of an EpisodeManifest,
 * excluding the `freezeLock` envelope itself.
 */
export function computeManifestContentHash(manifest: EpisodeManifest): string {
  const clone: Record<string, unknown> = { ...manifest };
  delete clone.freezeLock;
  return crypto.createHash('sha256').update(canonicalStringify(clone)).digest('hex');
}

export function isEpisodeFrozen(manifest: EpisodeManifest | null | undefined): boolean {
  return Boolean(manifest && (manifest.metadata?.status === 'frozen' || manifest.freezeLock));
}

/**
 * Locks an EpisodeManifest into an immutable archived state:
 * - Pins every scene's rendererVersion (defaulting missing values to 1)
 * - Pins episode.stylePack to an explicit versioned StylePack key (e.g. obsidian-terminal@1)
 * - Records SHA-256 content digest & renderer/style lock map in freezeLock
 * - Marks metadata.status = 'frozen'
 */
export function freezeEpisodeManifest(
  manifest: EpisodeManifest,
  deps: {
    sceneRegistry: SceneRegistry;
    styleRegistry?: StylePackRegistry;
    frozenAt?: string;
  }
): EpisodeManifest {
  const styleReg = deps.styleRegistry ?? defaultStylePackRegistry;
  const resolvedStyleRef = getDefaultStylePackRefForEpisode(manifest);
  const resolvedStyleDef = styleReg.resolveRef(resolvedStyleRef);
  const lockedStylePack = formatStylePackKey(resolvedStyleDef.id, resolvedStyleDef.version);

  const lockedRenderers: Record<string, string> = {};
  const pinnedScenes = manifest.scenes.map((scene) => {
    const version = scene.rendererVersion ?? 1;
    // Verify renderer exists before locking
    deps.sceneRegistry.resolve(scene.kind, version);
    if (scene.stylePack) {
      styleReg.resolveRef(scene.stylePack);
    }
    lockedRenderers[scene.id] = formatSceneRendererKey(scene.kind, version);
    return {
      ...scene,
      rendererVersion: version,
    };
  });

  const baseFrozen: EpisodeManifest = {
    ...structuredClone(manifest),
    stylePack: manifest.stylePack ? lockedStylePack : undefined,
    scenes: pinnedScenes,
    metadata: {
      ...(manifest.metadata ?? {}),
      status: 'frozen',
    },
  };
  delete baseFrozen.freezeLock;

  const manifestSha256 = computeManifestContentHash(baseFrozen);
  const freezeLock: EpisodeFreezeLock = {
    frozenAt: deps.frozenAt ?? new Date().toISOString(),
    manifestSha256,
    engineSchemaVersion: manifest.schemaVersion || 1,
    lockedStylePack,
    lockedRenderers,
  };

  return {
    ...baseFrozen,
    freezeLock,
  };
}

/**
 * Strictly validates that a frozen episode has not been tampered with and that
 * all pinned scene renderers & style packs remain available in the engine.
 */
export function verifyFrozenEpisodeIntegrity(
  manifest: EpisodeManifest,
  deps: {
    sceneRegistry: SceneRegistry;
    styleRegistry?: StylePackRegistry;
  }
): FreezeIntegrityReport {
  const styleReg = deps.styleRegistry ?? defaultStylePackRegistry;
  const actualHash = computeManifestContentHash(manifest);
  const issues: FreezeIntegrityIssue[] = [];

  if (manifest.metadata?.status !== 'frozen' && !manifest.freezeLock) {
    return {
      ok: true,
      actualHash,
      issues: [],
    };
  }

  if (!manifest.freezeLock) {
    issues.push({
      code: 'FROZEN_LOCK_MISSING',
      message: `Episode "${manifest.id}" is marked status="frozen" but is missing its freezeLock signature.`,
    });
    return { ok: false, actualHash, issues };
  }

  const lock = manifest.freezeLock;
  if (lock.manifestSha256 !== actualHash) {
    issues.push({
      code: 'FROZEN_HASH_MISMATCH',
      message: `Frozen episode "${manifest.id}" failed SHA-256 integrity check (expected ${lock.manifestSha256.slice(0, 12)}..., got ${actualHash.slice(0, 12)}...). Fork a new draft instead of mutating a frozen archive.`,
    });
  }

  if (!styleReg.has(lock.lockedStylePack)) {
    issues.push({
      code: 'FROZEN_STYLE_PACK_MISSING',
      message: `Frozen episode "${manifest.id}" requires StylePack "${lock.lockedStylePack}", which is missing from StylePackRegistry.`,
    });
  }

  for (const [sceneId, rendererKey] of Object.entries(lock.lockedRenderers)) {
    const parsed = parseSceneRendererKey(rendererKey);
    if (!parsed || !deps.sceneRegistry.has(parsed.kind, parsed.version)) {
      issues.push({
        code: 'FROZEN_RENDERER_MISSING',
        message: `Frozen scene "${sceneId}" requires renderer "${rendererKey}", which is not registered in SceneRegistry.`,
      });
    }
    const matchingScene = manifest.scenes.find((s) => s.id === sceneId);
    if (!matchingScene) {
      issues.push({
        code: 'FROZEN_RENDERER_DRIFT',
        message: `Frozen lock references scene "${sceneId}" that no longer exists in manifest.scenes.`,
      });
    } else {
      const actualKey = formatSceneRendererKey(matchingScene.kind, matchingScene.rendererVersion ?? 1);
      if (actualKey !== rendererKey) {
        issues.push({
          code: 'FROZEN_RENDERER_DRIFT',
          message: `Frozen scene "${sceneId}" drifted from locked renderer "${rendererKey}" to "${actualKey}".`,
        });
      }
    }
  }

  return {
    ok: issues.length === 0,
    expectedHash: lock.manifestSha256,
    actualHash,
    issues,
  };
}

/**
 * Safely creates a new editable draft episode forked from any frozen or existing episode,
 * stripping freezeLock and resetting status to 'draft' while recording lineage.
 */
export function forkEpisodeManifest(
  source: EpisodeManifest,
  options: {
    newId: string;
    newDate: string;
    newTitle?: string;
    stylePack?: string;
  }
): EpisodeManifest {
  const cloned = structuredClone(source);
  delete cloned.freezeLock;
  return {
    ...cloned,
    id: options.newId,
    date: options.newDate,
    title: options.newTitle ?? `${options.newDate} ${source.seriesTitle || source.title}`,
    stylePack: options.stylePack ?? cloned.stylePack,
    metadata: {
      ...(cloned.metadata ?? {}),
      status: 'draft',
      forkedFrom: source.id,
      createdAt: new Date().toISOString(),
    },
  };
}
