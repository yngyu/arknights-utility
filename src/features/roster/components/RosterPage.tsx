import {
  AlertTriangle,
  Check,
  CheckSquare,
  Copy,
  Download,
  Loader2,
  RotateCcw,
  Search,
  Square,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { CLASS_TAGS, RARITY_STYLE } from '../../recruit/constants.ts';
import type { OperatorClass, Rarity } from '../../recruit/types.ts';
import {
  groupOperatorsByRarityAndClass,
  RARITY_DESC_ORDER,
  serializeOwnedOperatorsExport,
} from '../storage.ts';
import type { Operator, OperatorDataset } from '../types.ts';
import type { OwnedOperatorsState } from '../useOwnedOperators.ts';
import { ImportModal } from './ImportModal.tsx';
import { OperatorToggleTile } from './OperatorToggleTile.tsx';

type OwnershipFilter = 'all' | 'owned' | 'unowned';

interface RosterPageProps {
  dataset: OperatorDataset | null;
  loading: boolean;
  loadError: string | null;
  roster: OwnedOperatorsState;
}

interface StatusBanner {
  kind: 'info' | 'warning';
  message: string;
  undoSnapshot?: Set<string>;
}

const EMPTY_OPERATORS: readonly Operator[] = [];

function formatDateStamp(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}${m}${d}`;
}

function countOwnedValid(
  ownedIds: ReadonlySet<string>,
  validIds: ReadonlySet<string>,
): number {
  let count = 0;
  for (const id of ownedIds) {
    if (validIds.has(id)) count += 1;
  }
  return count;
}

function computeRarityCounts(
  operators: readonly Operator[],
  ownedIds: ReadonlySet<string>,
): Map<Rarity, { owned: number; total: number }> {
  const map = new Map<Rarity, { owned: number; total: number }>();
  for (const r of RARITY_DESC_ORDER) {
    map.set(r, { owned: 0, total: 0 });
  }
  for (const op of operators) {
    const entry = map.get(op.rarity);
    if (!entry) continue;
    entry.total += 1;
    if (ownedIds.has(op.id)) {
      entry.owned += 1;
    }
  }
  return map;
}

function filterOperators(
  operators: readonly Operator[],
  searchQuery: string,
  selectedClass: OperatorClass | 'all',
  ownershipFilter: OwnershipFilter,
  ownedIds: ReadonlySet<string>,
): Operator[] {
  const normalizedQuery = searchQuery.trim().toLowerCase();
  return operators.filter((op) => {
    if (selectedClass !== 'all' && op.operatorClass !== selectedClass) {
      return false;
    }
    if (ownershipFilter === 'owned' && !ownedIds.has(op.id)) {
      return false;
    }
    if (ownershipFilter === 'unowned' && ownedIds.has(op.id)) {
      return false;
    }
    if (normalizedQuery) {
      const matchName = op.name.toLowerCase().includes(normalizedQuery);
      const matchSub = op.subClass.toLowerCase().includes(normalizedQuery);
      const matchClass = op.operatorClass.includes(normalizedQuery);
      if (!matchName && !matchSub && !matchClass) return false;
    }
    return true;
  });
}

export function RosterPage({
  dataset,
  loading,
  loadError,
  roster,
}: RosterPageProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [ownershipFilter, setOwnershipFilter] =
    useState<OwnershipFilter>('all');
  const [selectedClass, setSelectedClass] = useState<OperatorClass | 'all'>(
    'all',
  );
  const [showImportModal, setShowImportModal] = useState(false);
  const [copiedJson, setCopiedJson] = useState(false);
  const [banner, setBanner] = useState<StatusBanner | null>(null);

  const operators = dataset?.operators ?? EMPTY_OPERATORS;

  const validOperatorIdSet = new Set(operators.map((op) => op.id));
  const ownedValidCount = countOwnedValid(roster.ownedIds, validOperatorIdSet);

  const allSelected =
    operators.length > 0 && ownedValidCount === operators.length;
  const noneSelected = ownedValidCount === 0;

  const rarityCounts = useMemo(
    () => computeRarityCounts(operators, roster.ownedIds),
    [operators, roster.ownedIds],
  );
  const sections = useMemo(() => {
    const filteredOperators = filterOperators(
      operators,
      searchQuery,
      selectedClass,
      ownershipFilter,
      roster.ownedIds,
    );
    return groupOperatorsByRarityAndClass(filteredOperators);
  }, [operators, searchQuery, selectedClass, ownershipFilter, roster.ownedIds]);

  const handleSelectAll = () => {
    const snapshot = new Set(roster.ownedIds);
    roster.replaceAllOwned(operators.map((op) => op.id));
    setBanner({
      kind: 'info',
      message: `全 ${operators.length} 人のオペレーターを選択しました。`,
      undoSnapshot: snapshot,
    });
  };

  const handleDeselectAll = () => {
    const snapshot = new Set(roster.ownedIds);
    roster.clearAllOwned();
    setBanner({
      kind: 'info',
      message: '所持キャラクターの選択をすべて解除しました。',
      undoSnapshot: snapshot,
    });
  };

  const handleUndo = () => {
    if (!banner?.undoSnapshot) return;
    roster.replaceAllOwned(banner.undoSnapshot);
    setBanner(null);
  };

  const handleExportDownload = () => {
    const now = new Date();
    const json = serializeOwnedOperatorsExport(roster.ownedIds, operators, now);
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `arknights-owned-operators-${formatDateStamp(now)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    setBanner({
      kind: 'info',
      message: `所持キャラクター ${ownedValidCount} 人を JSON ファイルとしてエクスポートしました。`,
    });
  };

  const handleCopyJson = async () => {
    const json = serializeOwnedOperatorsExport(roster.ownedIds, operators);
    try {
      await navigator.clipboard.writeText(json);
      setCopiedJson(true);
      setTimeout(() => setCopiedJson(false), 2000);
    } catch {
      setBanner({
        kind: 'warning',
        message:
          'クリップボードへのコピーに失敗しました。JSON エクスポートをご利用ください。',
      });
    }
  };

  const handleImported = (
    nextOwnedIds: Set<string>,
    unknownEntries: string[],
  ) => {
    const snapshot = new Set(roster.ownedIds);
    roster.replaceAllOwned(nextOwnedIds);
    setShowImportModal(false);

    if (unknownEntries.length > 0) {
      setBanner({
        kind: 'warning',
        message: `${nextOwnedIds.size} 人をインポートしました（未一致 ${unknownEntries.length} 件: ${unknownEntries.slice(0, 3).join(', ')}${unknownEntries.length > 3 ? '…' : ''}）。`,
        undoSnapshot: snapshot,
      });
    } else {
      setBanner({
        kind: 'info',
        message: `${nextOwnedIds.size} 人の所持キャラクターをインポートしました。`,
        undoSnapshot: snapshot,
      });
    }
  };

  const hasActiveFilter =
    searchQuery.trim().length > 0 ||
    ownershipFilter !== 'all' ||
    selectedClass !== 'all';

  return (
    <div className="space-y-5">
      {/* Header & Bulk Actions */}
      <section className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-4 sm:p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <Users className="h-5 w-5 text-amber-300" />
              <h2 className="text-lg font-bold text-zinc-100">
                所持キャラクター設定
              </h2>
              <span className="rounded-full border border-amber-400/30 bg-amber-400/10 px-2.5 py-0.5 text-xs font-semibold text-amber-200">
                {ownedValidCount} / {operators.length}
              </span>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-zinc-400">
              基地最適化などの機能で使用する所持オペレーターを設定します。変更はこのブラウザの{' '}
              <code className="rounded bg-zinc-800 px-1 py-0.5 text-zinc-300">
                localStorage
              </code>{' '}
              に自動保存されます。
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={operators.length === 0 || allSelected}
              aria-pressed={allSelected}
              onClick={handleSelectAll}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                allSelected
                  ? 'border-emerald-500/50 bg-emerald-500/20 text-emerald-200 cursor-default'
                  : operators.length === 0
                    ? 'border-zinc-800 bg-zinc-900/50 text-zinc-500 cursor-not-allowed'
                    : 'border-zinc-700 bg-zinc-900 text-zinc-200 hover:border-emerald-500/50 hover:text-emerald-200 cursor-pointer'
              }`}
            >
              <CheckSquare className="h-3.5 w-3.5" />
              <span>全て選択</span>
            </button>
            <button
              type="button"
              disabled={noneSelected}
              onClick={handleDeselectAll}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                noneSelected
                  ? 'border-zinc-800 bg-zinc-900/50 text-zinc-500 cursor-not-allowed'
                  : 'border-zinc-700 bg-zinc-900 text-zinc-200 hover:border-rose-500/50 hover:text-rose-200 cursor-pointer'
              }`}
            >
              <Square className="h-3.5 w-3.5" />
              <span>全て選択解除</span>
            </button>

            <div className="mx-0.5 hidden h-5 w-px bg-zinc-800 sm:block" />

            <button
              type="button"
              disabled={operators.length === 0}
              onClick={() => setShowImportModal(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:border-amber-400/50 hover:text-amber-200 disabled:opacity-40 cursor-pointer"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>インポート</span>
            </button>
            <button
              type="button"
              disabled={operators.length === 0}
              onClick={handleExportDownload}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:border-amber-400/50 hover:text-amber-200 disabled:opacity-40 cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              <span>エクスポート</span>
            </button>
            <button
              type="button"
              disabled={operators.length === 0}
              onClick={handleCopyJson}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-300 transition-colors hover:border-zinc-500 hover:text-zinc-100 disabled:opacity-40 cursor-pointer"
            >
              {copiedJson ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                  <span className="text-emerald-300">コピー済み</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  <span>JSONコピー</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Rarity summary & quick jump strip */}
        {operators.length > 0 && (
          <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-zinc-800/80 pt-3">
            {RARITY_DESC_ORDER.map((rarity) => {
              const style = RARITY_STYLE[rarity];
              const counts = rarityCounts.get(rarity) ?? {
                owned: 0,
                total: 0,
              };
              return (
                <a
                  key={rarity}
                  href={`#rarity-${rarity}`}
                  className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs transition-opacity hover:brightness-115 ${style.badge}`}
                >
                  <span className="font-bold">{style.label}</span>
                  <span className="font-mono text-[11px] opacity-90">
                    {counts.owned}/{counts.total}
                  </span>
                </a>
              );
            })}
          </div>
        )}

        {/* Filter bar */}
        <div className="mt-3 flex flex-col gap-2.5 border-t border-zinc-800/80 pt-3 sm:flex-row sm:flex-wrap sm:items-center">
          <div className="relative flex-1 sm:max-w-xs">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
            <input
              type="search"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder="オペレーター名・職分で絞り込み..."
              className="w-full rounded-lg border border-zinc-700 bg-zinc-950 py-1.5 pl-8 pr-3 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-amber-400/60 focus:outline-none"
            />
          </div>

          <div className="inline-flex rounded-lg border border-zinc-800 bg-zinc-950 p-0.5 text-xs">
            {(
              [
                ['all', 'すべて'],
                ['owned', '所持のみ'],
                ['unowned', '未所持のみ'],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                onClick={() => setOwnershipFilter(value)}
                className={`rounded-md px-2.5 py-1 font-medium transition-colors cursor-pointer ${
                  ownershipFilter === value
                    ? 'bg-amber-400/20 text-amber-200'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              onClick={() => setSelectedClass('all')}
              className={`rounded-md border px-2 py-1 text-xs font-medium transition-colors cursor-pointer ${
                selectedClass === 'all'
                  ? 'border-amber-400/50 bg-amber-400/20 text-amber-200'
                  : 'border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-zinc-200'
              }`}
            >
              全職業
            </button>
            {CLASS_TAGS.map((cls) => (
              <button
                key={cls}
                type="button"
                onClick={() => setSelectedClass(cls)}
                className={`rounded-md border px-2 py-1 text-xs font-medium transition-colors cursor-pointer ${
                  selectedClass === cls
                    ? 'border-amber-400/50 bg-amber-400/20 text-amber-200'
                    : 'border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {cls}
              </button>
            ))}
          </div>

          {hasActiveFilter && (
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setOwnershipFilter('all');
                setSelectedClass('all');
              }}
              className="inline-flex items-center gap-1 text-xs text-zinc-400 hover:text-zinc-200 cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
              <span>絞り込み解除</span>
            </button>
          )}
        </div>
      </section>

      {/* Storage warning or action banner */}
      {roster.storageError && (
        <div className="flex items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
          <span>
            ブラウザの localStorage
            への書き込みに失敗しました（プライベートブラウズや容量制限など）。JSON
            エクスポートでバックアップしてください。
          </span>
        </div>
      )}

      {banner && (
        <div
          className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-4 py-2.5 text-xs ${
            banner.kind === 'warning'
              ? 'border-amber-500/40 bg-amber-500/10 text-amber-200'
              : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
          }`}
        >
          <span>{banner.message}</span>
          <div className="flex items-center gap-2">
            {banner.undoSnapshot && (
              <button
                type="button"
                onClick={handleUndo}
                className="inline-flex items-center gap-1 rounded-md border border-current/30 px-2 py-0.5 font-semibold hover:bg-white/10 cursor-pointer"
              >
                <RotateCcw className="h-3 w-3" />
                <span>元に戻す</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setBanner(null)}
              aria-label="閉じる"
              className="rounded p-0.5 hover:bg-white/10 cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Loading / Error */}
      {loading && (
        <div className="flex items-center justify-center gap-2 rounded-xl border border-zinc-800 bg-zinc-900/40 py-14 text-sm text-zinc-400">
          <Loader2 className="h-5 w-5 animate-spin text-amber-300" />
          <span>全オペレーターデータを読み込み中...</span>
        </div>
      )}

      {loadError && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-5 text-sm text-rose-200">
          オペレーターデータの読み込みに失敗しました: {loadError}
        </div>
      )}

      {/* Empty filter result */}
      {!loading && !loadError && sections.length === 0 && (
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-10 text-center text-sm text-zinc-400">
          条件に一致するオペレーターが見つかりませんでした。
        </div>
      )}

      {/* Rarity -> Class sections */}
      {!loading && !loadError && sections.length > 0 && (
        <div className="space-y-5">
          {sections.map((section) => {
            const style = RARITY_STYLE[section.rarity];
            const sectionIds = section.operators.map((op) => op.id);
            const sectionOwnedCount = section.operators.filter((op) =>
              roster.ownedIds.has(op.id),
            ).length;
            const allSectionOwned =
              sectionOwnedCount === section.operators.length;

            return (
              <section
                key={section.rarity}
                id={`rarity-${section.rarity}`}
                className="scroll-mt-20 overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900/40"
              >
                <header className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800/80 bg-zinc-900/80 px-4 py-2.5">
                  <div className="flex items-center gap-2.5">
                    <span
                      className={`rounded-md border px-2 py-0.5 text-sm font-bold ${style.badge}`}
                    >
                      {style.label}
                    </span>
                    <span className="text-xs font-medium text-zinc-400">
                      所持{' '}
                      <strong className="font-mono text-zinc-100">
                        {sectionOwnedCount}
                      </strong>{' '}
                      / {section.operators.length}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={allSectionOwned}
                      aria-pressed={allSectionOwned}
                      onClick={() => roster.setManyOperators(sectionIds, true)}
                      className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                        allSectionOwned
                          ? 'border-emerald-500/50 bg-emerald-500/20 text-emerald-200 cursor-default'
                          : 'border-zinc-700 bg-zinc-900 text-zinc-200 hover:border-emerald-400/50 hover:text-emerald-200 cursor-pointer'
                      }`}
                    >
                      {style.label}を全選択
                    </button>
                    <button
                      type="button"
                      disabled={sectionOwnedCount === 0}
                      onClick={() => roster.setManyOperators(sectionIds, false)}
                      className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                        sectionOwnedCount === 0
                          ? 'border-zinc-800 bg-zinc-900/50 text-zinc-500 cursor-not-allowed'
                          : 'border-zinc-700 bg-zinc-900 text-zinc-300 hover:border-rose-400/50 hover:text-rose-200 cursor-pointer'
                      }`}
                    >
                      解除
                    </button>
                  </div>
                </header>

                <div className="divide-y divide-zinc-800/60">
                  {section.classGroups.map((group) => {
                    const groupIds = group.operators.map((op) => op.id);
                    const groupOwnedCount = group.operators.filter((op) =>
                      roster.ownedIds.has(op.id),
                    ).length;
                    const allGroupOwned =
                      groupOwnedCount === group.operators.length;

                    return (
                      <div
                        key={group.operatorClass}
                        className="flex flex-col gap-2 px-3 py-3 sm:flex-row sm:items-start sm:gap-3 sm:px-4"
                      >
                        <div className="flex shrink-0 items-center justify-between gap-2 sm:w-28 sm:flex-col sm:items-start sm:pt-1.5">
                          <div className="flex items-baseline gap-1.5">
                            <span className="text-xs font-bold text-zinc-200">
                              {group.operatorClass}
                            </span>
                            <span className="font-mono text-[11px] text-zinc-500">
                              {groupOwnedCount}/{group.operators.length}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              roster.setManyOperators(groupIds, !allGroupOwned)
                            }
                            className="rounded border border-zinc-800 bg-zinc-900/80 px-2 py-0.5 text-[10px] font-medium text-zinc-400 transition-colors hover:border-zinc-600 hover:text-zinc-200 cursor-pointer"
                          >
                            {allGroupOwned ? '一括解除' : '一括選択'}
                          </button>
                        </div>

                        <div className="flex flex-1 flex-wrap gap-2">
                          {group.operators.map((op) => (
                            <OperatorToggleTile
                              key={op.id}
                              operator={op}
                              owned={roster.ownedIds.has(op.id)}
                              onToggle={roster.toggleOperator}
                            />
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      )}

      {showImportModal && (
        <ImportModal
          operators={operators}
          onClose={() => setShowImportModal(false)}
          onImported={handleImported}
        />
      )}
    </div>
  );
}
