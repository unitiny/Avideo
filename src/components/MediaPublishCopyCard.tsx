import React, { useMemo, useState } from 'react';
import { Check, Copy, FileText } from 'lucide-react';
import type { EpisodeManifest } from '../video/engine/schema';
import type { UnifiedVideoTabItem } from './MobileQrPreviewModal';

interface MediaPublishCopyCardProps {
  activeEpisode?: EpisodeManifest | null;
  activeTab?: UnifiedVideoTabItem | null;
}

interface ResolvedPublishCopy {
  title: string;
  description: string;
  tags: string[];
}

async function copyTextWithFallback(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to execCommand fallback for sandboxed iframes
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    ta.style.pointerEvents = 'none';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

function buildFallbackPublishCopy(
  episode?: EpisodeManifest | null,
  tab?: UnifiedVideoTabItem | null
): ResolvedPublishCopy {
  if (episode?.metadata?.publishCopy) {
    const { title, description, tags } = episode.metadata.publishCopy;
    return {
      title: title.trim(),
      description: description.trim(),
      tags: Array.isArray(tags) ? tags.map((t) => t.replace(/^#+/, '').trim()).filter(Boolean) : [],
    };
  }

  if (episode) {
    const rawTags = (episode.metadata?.tags ?? [])
      .filter((t) => !/^V\d/i.test(t) && t !== 'V5架构')
      .map((t) => t.replace(/^#+/, '').trim())
      .filter(Boolean);
    const defaultTags = rawTags.length > 0 ? rawTags : ['盘前一览', 'A股盘前', '财经早报'];
    return {
      title: episode.title.replace(/（.*?）/g, '').trim() || episode.title,
      description: `${episode.description}\n内容基于公开行情整理，仅供参考，不构成投资建议。`,
      tags: defaultTags,
    };
  }

  const label = tab?.label ?? '财经盘前速览';
  return {
    title: label,
    description: `${label}：聚焦核心市场动态与主线方向整理，内容仅供参考，不构成投资建议。`,
    tags: ['盘前一览', 'A股盘前', '财经早报', '市场复盘'],
  };
}

export const MediaPublishCopyCard: React.FC<MediaPublishCopyCardProps> = ({
  activeEpisode,
  activeTab,
}) => {
  const [copiedField, setCopiedField] = useState<'all' | 'title' | 'desc' | 'tags' | null>(null);

  const copy = useMemo(
    () => buildFallbackPublishCopy(activeEpisode, activeTab),
    [activeEpisode, activeTab]
  );

  const formattedTags = useMemo(
    () => copy.tags.map((tag) => `#${tag.replace(/^#+/, '')}`).join(' '),
    [copy.tags]
  );

  const fullBundle = useMemo(
    () => [copy.title, '', copy.description, '', formattedTags].filter((v, i) => !(i === 4 && !v)).join('\n'),
    [copy.title, copy.description, formattedTags]
  );

  const handleCopy = async (field: 'all' | 'title' | 'desc' | 'tags', value: string) => {
    const ok = await copyTextWithFallback(value);
    if (ok) {
      setCopiedField(field);
      window.setTimeout(() => {
        setCopiedField((prev) => (prev === field ? null : prev));
      }, 1800);
    }
  };

  return (
    <section
      className="bg-white border border-neutral-200 rounded-xl p-4 space-y-3 shrink-0"
      aria-label="平台发布文案"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="inline-flex items-center gap-1.5 text-sm font-bold text-neutral-900">
          <FileText className="w-4 h-4 text-[#C8342A]" />
          <span>平台发布文案</span>
        </div>

        <button
          type="button"
          onClick={() => handleCopy('all', fullBundle)}
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            copiedField === 'all'
              ? 'bg-emerald-600 text-white'
              : 'bg-neutral-900 hover:bg-neutral-800 text-white'
          }`}
        >
          {copiedField === 'all' ? (
            <>
              <Check className="w-3.5 h-3.5" />
              <span>已复制全部</span>
            </>
          ) : (
            <>
              <Copy className="w-3.5 h-3.5" />
              <span>一键复制全部</span>
            </>
          )}
        </button>
      </div>

      <div className="divide-y divide-neutral-100">
        {/* 标题 */}
        <div className="pb-2.5 space-y-1">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-neutral-500">标题</span>
            <button
              type="button"
              onClick={() => handleCopy('title', copy.title)}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-neutral-600 hover:text-neutral-900 cursor-pointer"
            >
              {copiedField === 'title' ? (
                <>
                  <Check className="w-3 h-3 text-emerald-600" />
                  <span className="text-emerald-700">已复制</span>
                </>
              ) : (
                <>
                  <Copy className="w-3 h-3" />
                  <span>复制标题</span>
                </>
              )}
            </button>
          </div>
          <p className="text-xs font-semibold text-neutral-900 leading-relaxed select-all break-words">
            {copy.title}
          </p>
        </div>

        {/* 简介 */}
        <div className="py-2.5 space-y-1">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-neutral-500">简介</span>
            <button
              type="button"
              onClick={() => handleCopy('desc', copy.description)}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-neutral-600 hover:text-neutral-900 cursor-pointer"
            >
              {copiedField === 'desc' ? (
                <>
                  <Check className="w-3 h-3 text-emerald-600" />
                  <span className="text-emerald-700">已复制</span>
                </>
              ) : (
                <>
                  <Copy className="w-3 h-3" />
                  <span>复制简介</span>
                </>
              )}
            </button>
          </div>
          <p className="text-xs text-neutral-700 leading-relaxed whitespace-pre-line select-all break-words">
            {copy.description}
          </p>
        </div>

        {/* 标签 */}
        <div className="pt-2.5 space-y-1">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-neutral-500">标签</span>
            <button
              type="button"
              onClick={() => handleCopy('tags', formattedTags)}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-neutral-600 hover:text-neutral-900 cursor-pointer"
            >
              {copiedField === 'tags' ? (
                <>
                  <Check className="w-3 h-3 text-emerald-600" />
                  <span className="text-emerald-700">已复制</span>
                </>
              ) : (
                <>
                  <Copy className="w-3 h-3" />
                  <span>复制标签</span>
                </>
              )}
            </button>
          </div>
          <p className="text-xs font-medium text-[#C8342A] leading-relaxed select-all break-words">
            {formattedTags}
          </p>
        </div>
      </div>
    </section>
  );
};
