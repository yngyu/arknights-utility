import {
  AlertCircle,
  ArrowRight,
  Building2,
  Clock,
  Flame,
  Loader2,
  Play,
  SlidersHorizontal,
  Square,
  Users,
} from 'lucide-react';
import { FOUR_PATTERNS, SEARCH_DEPTH_CONFIG } from '../constants.ts';
import type { BaseDataset, PatternOptimizationResult } from '../types.ts';
import {
  type BaseOptimizerController,
  type PatternKey,
  patternKey,
} from '../useBaseOptimizer.ts';
import { PatternSummaryCard } from './PatternSummaryCard.tsx';
import { ShiftDetailView } from './ShiftDetailView.tsx';

interface BaseOptimizerPageProps {
  dataset: BaseDataset | null;
  loading: boolean;
  loadError: string | null;
  controller: BaseOptimizerController;
  ownedDisplayCount: number;
  totalRosterCount: number;
  onOpenRoster: () => void;
}

function findTopPatternKey(
  results: Partial<Record<PatternKey, PatternOptimizationResult>>,
): PatternKey | null {
  let bestKey: PatternKey | null = null;
  let bestSanity = -1;
  for (const { layout, schedule } of FOUR_PATTERNS) {
    const k = patternKey(layout, schedule);
    const r = results[k];
    if (r?.best.morale.feasible && r.best.totalSanityPerDay > bestSanity) {
      bestSanity = r.best.totalSanityPerDay;
      bestKey = k;
    }
  }
  return bestKey;
}

export function BaseOptimizerPage({
  dataset,
  loading,
  loadError,
  controller,
  ownedDisplayCount,
  totalRosterCount,
  onOpenRoster,
}: BaseOptimizerPageProps) {
  const {
    operatorById,
    ownedBaseCount,
    ownsFiammetta,
    useFiammetta,
    setUseFiammetta,
    useSynergySupportRooms,
    setUseSynergySupportRooms,
    searchDepth,
    setSearchDepth,
    results,
    progressByKey,
    running,
    workerError,
    selectedKey,
    setSelectedKey,
    selectedShift,
    setSelectedShift,
    runOptimization,
    cancelOptimization,
  } = controller;

  const topPatternKey = findTopPatternKey(results);

  const selectedResult = results[selectedKey] ?? null;

  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 rounded-xl border border-zinc-800 bg-zinc-900/50 py-16 text-sm text-zinc-400">
        <Loader2 className="h-4 w-4 animate-spin text-amber-300" />
        <span>基地スキルデータを読み込み中...</span>
      </div>
    );
  }

  if (loadError || !dataset) {
    return (
      <div className="flex items-center gap-3 rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 text-sm text-rose-200">
        <AlertCircle className="h-5 w-5 shrink-0" />
        <div>
          基地スキルデータの読み込みに失敗しました:{' '}
          {loadError ?? '不明なエラー'}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Control panel */}
      <section className="rounded-2xl border border-zinc-800 bg-zinc-900/55 p-4 sm:p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <Building2 className="h-5 w-5 text-amber-300" />
              <h2 className="text-lg font-bold text-zinc-100">
                基地勤務シフト最適化
              </h2>
            </div>
            <p className="mt-1 text-xs text-zinc-400">
              所持オペレーター（最大昇進前提）から{' '}
              <strong className="text-zinc-200">153型 / 243型</strong> ×{' '}
              <strong className="text-zinc-200">1日1交代 / 1日2交代</strong>{' '}
              の4パターンを並列探索し、CE-6 / LS-6
              換算の1日あたり獲得理性を最大化します。
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={onOpenRoster}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs font-medium text-zinc-200 transition-colors hover:border-zinc-600 hover:bg-zinc-800 cursor-pointer"
            >
              <Users className="h-3.5 w-3.5 text-amber-300" />
              <span>
                所持:{' '}
                <strong className="font-mono text-amber-200">
                  {ownedDisplayCount}
                </strong>
                {totalRosterCount > 0 ? `/${totalRosterCount}` : ''}
              </span>
              <ArrowRight className="h-3 w-3 text-zinc-500" />
            </button>

            {running ? (
              <button
                type="button"
                onClick={cancelOptimization}
                className="inline-flex items-center gap-2 rounded-lg border border-rose-500/50 bg-rose-500/15 px-4 py-2 text-xs font-bold text-rose-200 transition-colors hover:bg-rose-500/25 cursor-pointer"
              >
                <Square className="h-3.5 w-3.5 fill-current" />
                <span>計算を中止</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={runOptimization}
                disabled={ownedBaseCount === 0}
                className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-bold transition-colors ${
                  ownedBaseCount === 0
                    ? 'cursor-not-allowed border border-zinc-700 bg-zinc-800 text-zinc-500'
                    : 'border border-amber-400/60 bg-amber-400 text-zinc-950 hover:bg-amber-300 cursor-pointer'
                }`}
              >
                <Play className="h-4 w-4 fill-current" />
                <span>
                  {Object.keys(results).length > 0
                    ? '再計算する'
                    : '4パターン最適化を実行'}
                </span>
              </button>
            )}
          </div>
        </div>

        {/* Options row */}
        <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-zinc-800/80 pt-3.5 text-xs">
          <span className="inline-flex items-center gap-1 text-zinc-400">
            <SlidersHorizontal className="h-3.5 w-3.5" />
            最適化オプション:
          </span>

          <label
            className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 transition-colors ${
              ownsFiammetta
                ? useFiammetta
                  ? 'border-orange-500/50 bg-orange-500/15 text-orange-200 cursor-pointer'
                  : 'border-zinc-800 bg-zinc-950/60 text-zinc-300 hover:border-zinc-700 cursor-pointer'
                : 'border-zinc-800/70 bg-zinc-950/30 text-zinc-500 cursor-not-allowed'
            }`}
            title={
              ownsFiammetta
                ? 'シフト交代時にフィアメッタで主力1人の体力を全回復し連続勤務させます'
                : '所持キャラにフィアメッタが登録されていないため利用できません'
            }
          >
            <input
              type="checkbox"
              checked={ownsFiammetta && useFiammetta}
              disabled={!ownsFiammetta}
              onChange={(e) => setUseFiammetta(e.target.checked)}
              className="accent-orange-400"
            />
            <Flame className="h-3.5 w-3.5" />
            <span>フィアメッタ体力交換を使う</span>
            {!ownsFiammetta && (
              <span className="text-[10px] text-zinc-500">(未所持)</span>
            )}
          </label>

          <label
            className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 transition-colors cursor-pointer ${
              useSynergySupportRooms
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                : 'border-zinc-800 bg-zinc-950/60 text-zinc-300 hover:border-zinc-700'
            }`}
            title="歳陣営・ライン生命・ドゥリン族などの人数シナジー稼ぎに応接室・加工所・訓練室の空き枠を利用します"
          >
            <input
              type="checkbox"
              checked={useSynergySupportRooms}
              onChange={(e) => setUseSynergySupportRooms(e.target.checked)}
              className="accent-emerald-400"
            />
            <span>応接室・加工所・訓練室をシナジー枠に使う</span>
          </label>

          <div className="flex flex-wrap items-center gap-1.5 sm:ml-auto">
            <span className="inline-flex items-center gap-1 text-zinc-400">
              <Clock className="h-3.5 w-3.5" />
              探索時間:
            </span>
            {(['fast', 'standard', 'thorough'] as const).map((depth) => {
              const cfg = SEARCH_DEPTH_CONFIG[depth];
              const active = searchDepth === depth;
              return (
                <button
                  key={depth}
                  type="button"
                  disabled={running}
                  onClick={() => setSearchDepth(depth)}
                  title={cfg.description}
                  className={`rounded-md border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                    active
                      ? 'border-amber-400/60 bg-amber-400/15 text-amber-200'
                      : 'border-zinc-800 bg-zinc-950/60 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200'
                  } ${running ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'}`}
                >
                  {cfg.label}
                </button>
              );
            })}
          </div>
        </div>

        {ownedBaseCount === 0 && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-400/30 bg-amber-400/10 px-4 py-3 text-xs text-amber-100">
            <span>
              所持キャラクターがまだ選択されていません。先に「所持キャラ」タブで手持ちを設定してください。
            </span>
            <button
              type="button"
              onClick={onOpenRoster}
              className="inline-flex items-center gap-1 rounded-md border border-amber-400/50 bg-amber-400/20 px-3 py-1.5 font-semibold text-amber-100 hover:bg-amber-400/30 cursor-pointer"
            >
              <span>所持キャラを設定</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {workerError && (
          <div className="mt-4 flex items-center gap-2 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{workerError}</span>
          </div>
        )}
      </section>

      {/* 2 x 2 Pattern Comparison Grid */}
      <section className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {FOUR_PATTERNS.map(({ layout, schedule }) => {
          const key = patternKey(layout, schedule);
          return (
            <PatternSummaryCard
              key={key}
              layout={layout}
              schedule={schedule}
              result={results[key] ?? null}
              progress={progressByKey[key] ?? 0}
              running={running}
              selected={selectedKey === key}
              isTopPattern={topPatternKey === key}
              onSelect={() => setSelectedKey(key)}
            />
          );
        })}
      </section>

      {/* Selected Pattern Detail */}
      {selectedResult && (
        <ShiftDetailView
          result={selectedResult}
          operatorById={operatorById}
          selectedShift={selectedShift}
          onSelectShift={setSelectedShift}
        />
      )}
    </div>
  );
}
