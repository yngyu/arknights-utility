import { Loader2, Search } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { isRecruitTag, MAX_INPUT_TAGS } from '../constants.ts';
import { calculateRecruitCombinations } from '../logic/recruit.ts';
import type { RecruitDataset, RecruitTag } from '../types.ts';
import { CombinationResults } from './CombinationResults.tsx';
import { OperatorBadge } from './OperatorBadge.tsx';
import { PasteDropZone } from './PasteDropZone.tsx';
import { TagSelector } from './TagSelector.tsx';

interface RecruitPageProps {
  dataset: RecruitDataset | null;
  loading: boolean;
  loadError: string | null;
}

function readInitialTagsFromUrl(): RecruitTag[] {
  if (typeof window === 'undefined') return [];
  const params = new URLSearchParams(window.location.search);
  const raw = params.get('tags');
  if (!raw) return [];
  return Array.from(
    new Set(
      raw
        .split(',')
        .map((t) => t.trim())
        .filter(isRecruitTag),
    ),
  ).slice(0, MAX_INPUT_TAGS);
}

function filterSearchedOperators(
  dataset: RecruitDataset | null,
  operatorSearch: string,
) {
  if (!dataset) return [];
  const q = operatorSearch.trim().toLowerCase();
  const list = [...dataset.operators].sort((a, b) => a.rarity - b.rarity);
  if (!q) return list;
  return list.filter(
    (op) =>
      op.name.toLowerCase().includes(q) ||
      op.operatorClass.includes(q) ||
      op.tags.some((t) => t.toLowerCase().includes(q)),
  );
}

export function RecruitPage({ dataset, loading, loadError }: RecruitPageProps) {
  const [selectedTags, setSelectedTags] = useState<RecruitTag[]>(
    readInitialTagsFromUrl,
  );
  const [operatorSearch, setOperatorSearch] = useState('');

  // Keep URL query params synced for effortless reload / sharing
  useEffect(() => {
    const url = new URL(window.location.href);
    if (selectedTags.length > 0) {
      url.searchParams.set('tags', selectedTags.join(','));
    } else {
      url.searchParams.delete('tags');
    }
    url.searchParams.delete('time');
    window.history.replaceState(null, '', url);
  }, [selectedTags]);

  const handleToggleTag = (tag: RecruitTag) => {
    setSelectedTags((prev) => {
      if (prev.includes(tag)) {
        return prev.filter((t) => t !== tag);
      }
      if (prev.length >= MAX_INPUT_TAGS) {
        return prev;
      }
      return [...prev, tag];
    });
  };

  const handleClearAll = () => {
    setSelectedTags([]);
  };

  const handleTagsDetected = (tags: RecruitTag[]) => {
    setSelectedTags(tags.slice(0, MAX_INPUT_TAGS));
  };

  const combinations =
    dataset && selectedTags.length > 0
      ? calculateRecruitCombinations(dataset.operators, selectedTags)
      : [];

  const searchedOperators = useMemo(
    () => filterSearchedOperators(dataset, operatorSearch),
    [dataset, operatorSearch],
  );

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 py-24 text-zinc-400">
        <Loader2 className="h-7 w-7 animate-spin text-amber-300" />
        <p className="text-sm">公開求人データを読み込み中...</p>
      </div>
    );
  }

  if (loadError || !dataset) {
    return (
      <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-6 text-sm text-rose-200">
        公開求人データの読み込みに失敗しました: {loadError ?? 'データが空です'}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <PasteDropZone onTagsDetected={handleTagsDetected} />

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)] lg:items-start">
        <div>
          <TagSelector
            selectedTags={selectedTags}
            onToggleTag={handleToggleTag}
            onClearAll={handleClearAll}
          />
        </div>

        <div>
          {selectedTags.length > 0 ? (
            <CombinationResults results={combinations} />
          ) : (
            <section className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-zinc-100">
                    公開求人対象オペレーター一覧
                  </h2>
                  <p className="text-xs text-zinc-400">
                    全 {dataset.operatorCount} 名（左からタグを選ぶか Ctrl+V
                    でスクショを貼り付けると組み合わせを計算します）
                  </p>
                </div>
                <div className="relative w-full sm:w-56">
                  <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
                  <input
                    type="search"
                    value={operatorSearch}
                    onChange={(e) => setOperatorSearch(e.target.value)}
                    placeholder="名前・タグで逆引き検索..."
                    className="w-full rounded-lg border border-zinc-700 bg-zinc-950/80 py-1.5 pr-3 pl-8 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-amber-400/70 focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex max-h-[34rem] flex-wrap gap-2 overflow-y-auto pr-1">
                {searchedOperators.map((op) => (
                  <OperatorBadge key={op.id} operator={op} iconOnly />
                ))}
                {searchedOperators.length === 0 && (
                  <p className="w-full py-8 text-center text-xs text-zinc-500">
                    該当するオペレーターが見つかりません
                  </p>
                )}
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
