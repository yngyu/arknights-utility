import { useEffect, useState } from 'react';
import { Layout, type ToolTab } from './components/Layout.tsx';
import { BaseOptimizerPage } from './features/base/components/BaseOptimizerPage.tsx';
import type { BaseDataset } from './features/base/types.ts';
import { useBaseOptimizer } from './features/base/useBaseOptimizer.ts';
import { RecruitPage } from './features/recruit/components/RecruitPage.tsx';
import type { RecruitDataset } from './features/recruit/types.ts';
import { RosterPage } from './features/roster/components/RosterPage.tsx';
import type { OperatorDataset } from './features/roster/types.ts';
import { useOwnedOperators } from './features/roster/useOwnedOperators.ts';

function readInitialTab(): ToolTab {
  if (typeof window === 'undefined') return 'recruit';
  if (window.location.pathname === '/operators') return 'roster';
  if (window.location.pathname === '/base') return 'base';
  return 'recruit';
}

function pathForTab(tab: ToolTab): string {
  switch (tab) {
    case 'roster':
      return '/operators';
    case 'base':
      return '/base';
    default:
      return '/';
  }
}

function countValidOwned(
  dataset: OperatorDataset | null,
  ownedIds: ReadonlySet<string>,
): number {
  if (!dataset) return ownedIds.size;
  let count = 0;
  for (const op of dataset.operators) {
    if (ownedIds.has(op.id)) count += 1;
  }
  return count;
}

export function App() {
  const [activeTab, setActiveTab] = useState<ToolTab>(readInitialTab);

  const [recruitDataset, setRecruitDataset] = useState<RecruitDataset | null>(
    null,
  );
  const [recruitLoading, setRecruitLoading] = useState(true);
  const [recruitError, setRecruitError] = useState<string | null>(null);

  const [operatorDataset, setOperatorDataset] =
    useState<OperatorDataset | null>(null);
  const [operatorsLoading, setOperatorsLoading] = useState(true);
  const [operatorsError, setOperatorsError] = useState<string | null>(null);

  const [baseDataset, setBaseDataset] = useState<BaseDataset | null>(null);
  const [baseLoading, setBaseLoading] = useState(true);
  const [baseError, setBaseError] = useState<string | null>(null);

  const roster = useOwnedOperators();
  const baseOptimizer = useBaseOptimizer(baseDataset, roster.ownedIds);

  useEffect(() => {
    const controller = new AbortController();

    fetch('/data/recruit-operators.json', { signal: controller.signal })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<RecruitDataset>;
      })
      .then((data) => {
        setRecruitDataset(data);
        setRecruitLoading(false);
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setRecruitError(err instanceof Error ? err.message : String(err));
        setRecruitLoading(false);
      });

    fetch('/data/operators.json', { signal: controller.signal })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<OperatorDataset>;
      })
      .then((data) => {
        setOperatorDataset(data);
        setOperatorsLoading(false);
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setOperatorsError(err instanceof Error ? err.message : String(err));
        setOperatorsLoading(false);
      });

    fetch('/data/base-operators.json', { signal: controller.signal })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<BaseDataset>;
      })
      .then((data) => {
        setBaseDataset(data);
        setBaseLoading(false);
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setBaseError(err instanceof Error ? err.message : String(err));
        setBaseLoading(false);
      });

    return () => controller.abort();
  }, []);

  const ownedValidCount = countValidOwned(operatorDataset, roster.ownedIds);

  const handleSelectTab = (tab: ToolTab) => {
    setActiveTab(tab);
    const nextPath = pathForTab(tab);
    if (window.location.pathname !== nextPath) {
      window.history.pushState(null, '', nextPath);
    }
  };

  useEffect(() => {
    const onPopState = () => {
      setActiveTab(readInitialTab());
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  return (
    <Layout
      activeTab={activeTab}
      onSelectTab={handleSelectTab}
      sourceUpdatedAt={recruitDataset?.sourceUpdatedAt}
      ownedCount={ownedValidCount}
    >
      {activeTab === 'recruit' && (
        <RecruitPage
          dataset={recruitDataset}
          loading={recruitLoading}
          loadError={recruitError}
        />
      )}
      {activeTab === 'roster' && (
        <RosterPage
          dataset={operatorDataset}
          loading={operatorsLoading}
          loadError={operatorsError}
          roster={roster}
        />
      )}
      {activeTab === 'base' && (
        <BaseOptimizerPage
          dataset={baseDataset}
          loading={baseLoading}
          loadError={baseError}
          controller={baseOptimizer}
          ownedDisplayCount={ownedValidCount}
          totalRosterCount={operatorDataset?.operatorCount ?? 0}
          onOpenRoster={() => handleSelectTab('roster')}
        />
      )}
    </Layout>
  );
}
