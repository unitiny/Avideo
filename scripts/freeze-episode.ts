/// <reference types="node" />

import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import type { EpisodeManifest } from '../src/video/engine/schema.ts';
import {
  forkEpisodeManifest,
  freezeEpisodeManifest,
  verifyFrozenEpisodeIntegrity,
} from '../src/video/engine/freeze.ts';
import { defaultSceneRegistry } from '../src/video/engine/scenes/index.ts';
import { defaultStylePackRegistry } from '../src/video/engine/styles.ts';
import { validateEpisodeManifest } from './validate-episode.ts';

interface FreezeCliArgs {
  target: string;
  verifyOnly: boolean;
  forkId?: string;
  forkDate?: string;
  stylePack?: string;
  jsonMode: boolean;
}

function parseCliArgs(argv: string[]): FreezeCliArgs {
  let target = '';
  let verifyOnly = false;
  let forkId: string | undefined;
  let forkDate: string | undefined;
  let stylePack: string | undefined;
  let jsonMode = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--verify') {
      verifyOnly = true;
    } else if (arg === '--fork' && argv[i + 1]) {
      forkId = argv[++i];
    } else if (arg === '--date' && argv[i + 1]) {
      forkDate = argv[++i];
    } else if (arg === '--style' && argv[i + 1]) {
      stylePack = argv[++i];
    } else if (arg === '--json') {
      jsonMode = true;
    } else if (arg === '--help' || arg === '-h') {
      console.log(
        [
          '用法: npm run episode:freeze -- <episodeId 或 episode.json 路径> [选项]',
          '',
          '选项:',
          '  --verify               仅校验已冻结剧集的 SHA-256 与渲染器版本完整性',
          '  --fork <newId>         从该剧集安全派生新草稿剧集目录（不修改原冻结归档）',
          '  --date <YYYY-MM-DD>    派生新剧集时的日期（默认今天）',
          '  --style <stylePack>    派生时覆盖新剧集的 StylePack（如 vox-editorial@1）',
          '  --json                 以 JSON 输出结果',
        ].join('\n')
      );
      process.exit(0);
    } else if (!arg.startsWith('-') && !target) {
      target = arg;
    }
  }

  if (!target) {
    throw new Error('请提供剧集 ID 或 episode.json 路径，例如：episodes/2026-11-26-v4/episode.json');
  }

  return { target, verifyOnly, forkId, forkDate, stylePack, jsonMode };
}

function resolveEpisodeJsonPath(target: string, projectRoot: string): string {
  const directAbs = path.resolve(process.cwd(), target);
  if (fs.existsSync(directAbs)) {
    if (fs.statSync(directAbs).isDirectory()) {
      return path.join(directAbs, 'episode.json');
    }
    return directAbs;
  }
  return path.join(projectRoot, 'episodes', target, 'episode.json');
}

function runCli(): void {
  const args = parseCliArgs(process.argv.slice(2));
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const projectRoot = path.resolve(scriptDir, '..');
  const episodePath = resolveEpisodeJsonPath(args.target, projectRoot);

  if (!fs.existsSync(episodePath)) {
    throw new Error(`找不到剧集清单文件：${episodePath}`);
  }

  const manifest = JSON.parse(fs.readFileSync(episodePath, 'utf-8')) as EpisodeManifest;

  if (args.verifyOnly) {
    const report = verifyFrozenEpisodeIntegrity(manifest, {
      sceneRegistry: defaultSceneRegistry,
      styleRegistry: defaultStylePackRegistry,
    });
    if (args.jsonMode) {
      console.log(JSON.stringify(report, null, 2));
    } else if (report.ok) {
      console.log(`✅ 冻结完整性校验通过: ${manifest.id} (sha256=${report.actualHash.slice(0, 16)}...)`);
    } else {
      console.error(`❌ 冻结完整性校验失败: ${manifest.id}`);
      for (const issue of report.issues) {
        console.error(`   - [${issue.code}] ${issue.message}`);
      }
    }
    process.exit(report.ok ? 0 : 1);
  }

  if (args.forkId) {
    const today = new Date().toISOString().slice(0, 10);
    const newDate = args.forkDate ?? today;
    const destDir = path.join(projectRoot, 'episodes', args.forkId);
    const destJson = path.join(destDir, 'episode.json');
    if (fs.existsSync(destJson)) {
      throw new Error(`目标派生目录已存在：${destJson}`);
    }
    const forked = forkEpisodeManifest(manifest, {
      newId: args.forkId,
      newDate,
      stylePack: args.stylePack,
    });
    fs.mkdirSync(destDir, { recursive: true });
    fs.writeFileSync(destJson, `${JSON.stringify(forked, null, 2)}\n`, 'utf-8');
    if (args.jsonMode) {
      console.log(JSON.stringify({ ok: true, action: 'fork', id: forked.id, path: destJson }, null, 2));
    } else {
      console.log(`✅ 已从 ${manifest.id} 安全派生草稿剧集: ${destJson} (status=draft)`);
    }
    return;
  }

  // Validate before freezing so broken manifests can never be sealed
  const validation = validateEpisodeManifest(manifest, {
    strictAssetCheck: true,
    projectRoot,
  });
  if (!validation.ok) {
    throw new Error(
      `冻结前质检未通过（${validation.errors.length} 项错误）：${validation.errors
        .map((e) => `[${e.code}] ${e.message}`)
        .join(' | ')}`
    );
  }

  const frozen = freezeEpisodeManifest(manifest, {
    sceneRegistry: defaultSceneRegistry,
    styleRegistry: defaultStylePackRegistry,
  });

  fs.writeFileSync(episodePath, `${JSON.stringify(frozen, null, 2)}\n`, 'utf-8');

  if (args.jsonMode) {
    console.log(
      JSON.stringify(
        {
          ok: true,
          action: 'freeze',
          id: frozen.id,
          path: episodePath,
          freezeLock: frozen.freezeLock,
        },
        null,
        2
      )
    );
  } else {
    console.log('============================================================');
    console.log(`🔒 已永久冻结剧集: ${frozen.id}`);
    console.log(`   - 清单路径: ${episodePath}`);
    console.log(`   - 内容摘要: ${frozen.freezeLock?.manifestSha256}`);
    console.log(`   - 锁定风格: ${frozen.freezeLock?.lockedStylePack}`);
    console.log(
      `   - 锁定渲染器: ${Object.values(frozen.freezeLock?.lockedRenderers ?? {}).join(', ')}`
    );
    console.log('============================================================');
  }
}

const isDirectRun =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  try {
    runCli();
  } catch (err) {
    console.error('[freeze-episode] 执行失败:', err instanceof Error ? err.message : err);
    process.exit(1);
  }
}
