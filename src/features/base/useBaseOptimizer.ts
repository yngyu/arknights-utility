import { useEffect, useMemo, useRef, useState } from 'react';
import { FOUR_PATTERNS } from './constants.ts';
import type {
  WorkerRequestMessage,
  WorkerResponseMessage,
} from './optimizer.worker.ts';
import {
  buildOperatorCatalog,
  filterOwnedBaseOperators,
} from './skillCatalog.ts';
import type {
  BaseDataset,
  BaseLayoutId,
  BaseOperator,
  BaseOptimizerOptions,
  PatternOptimizationResult,
  SearchDepthId,
  ShiftScheduleId,
} from './types.ts';

export type PatternKey = `${BaseLayoutId}:${ShiftScheduleId}`;

export function patternKey(
  layout: BaseLayoutId,
  schedule: ShiftScheduleId,
): PatternKey {
  return `${layout}:${schedule}`;
}

export function computeOwnedSignature(ownedIds: ReadonlySet<string>): string {
  return Array.from(ownedIds).sort().join(',');
}

function buildOperatorById(
  dataset: BaseDataset | null,
): Map<string, BaseOperator> {
  const map = new Map<string, BaseOperator>();
  if (dataset) {
    for (const op of dataset.operators) {
      map.set(op.id, op);
    }
  }
  return map;
}

function stopWorkers(workers: readonly Worker[]): void {
  for (const w of workers) {
    w.terminate();
  }
}

export interface BaseOptimizerController {
  operatorById: ReadonlyMap<string, BaseOperator>;
  ownedBaseCount: number;
  ownsFiammetta: boolean;
  useFiammetta: boolean;
  setUseFiammetta: (value: boolean) => void;
  useSynergySupportRooms: boolean;
  setUseSynergySupportRooms: (value: boolean) => void;
  searchDepth: SearchDepthId;
  setSearchDepth: (depth: SearchDepthId) => void;
  results: Partial<Record<PatternKey, PatternOptimizationResult>>;
  progressByKey: Partial<Record<PatternKey, number>>;
  running: boolean;
  workerError: string | null;
  selectedKey: PatternKey;
  setSelectedKey: (key: PatternKey) => void;
  selectedShift: number | 'all';
  setSelectedShift: (shift: number | 'all') => void;
  runOptimization: () => void;
  cancelOptimization: () => void;
}

/**
 * Manages Base Optimizer state and Web Worker lifecycle at the App level so
 * switching tabs (e.g. to Roster or Recruit) preserves optimization results,
 * active workers, and view selections unless the owned operator roster actually changes.
 */
export function useBaseOptimizer(
  dataset: BaseDataset | null,
  ownedIds: ReadonlySet<string>,
): BaseOptimizerController {
  const catalog = useMemo(
    () => (dataset ? buildOperatorCatalog(dataset.operators) : null),
    [dataset],
  );
  const operatorById = buildOperatorById(dataset);
  const ownedBaseOps = catalog
    ? filterOwnedBaseOperators(catalog, ownedIds)
    : [];
  const ownsFiammetta = ownedBaseOps.some((o) => o.isFiammetta);
  const ownedSignature = computeOwnedSignature(ownedIds);

  const [useFiammetta, setUseFiammetta] = useState(true);
  const [useSynergySupportRooms, setUseSynergySupportRooms] = useState(true);
  const [searchDepth, setSearchDepth] = useState<SearchDepthId>('standard');

  const [results, setResults] = useState<
    Partial<Record<PatternKey, PatternOptimizationResult>>
  >({});
  const [progressByKey, setProgressByKey] = useState<
    Partial<Record<PatternKey, number>>
  >({});
  const [running, setRunning] = useState(false);
  const [workerError, setWorkerError] = useState<string | null>(null);
  const [selectedKey, setSelectedKey] = useState<PatternKey>('153:daily2');
  const [selectedShift, setSelectedShift] = useState<number | 'all'>(0);

  const workersRef = useRef<Worker[]>([]);
  const jobIdRef = useRef(0);
  const prevOwnedSignatureRef = useRef(ownedSignature);

  const terminateWorkers = () => {
    stopWorkers(workersRef.current);
    workersRef.current = [];
  };

  useEffect(() => {
    return () => {
      stopWorkers(workersRef.current);
      workersRef.current = [];
    };
  }, []);

  // Reset optimization state ONLY when the owned operator roster actually changes
  useEffect(() => {
    if (prevOwnedSignatureRef.current === ownedSignature) return;
    prevOwnedSignatureRef.current = ownedSignature;
    jobIdRef.current += 1;
    stopWorkers(workersRef.current);
    workersRef.current = [];
    setRunning(false);
    setResults({});
    setProgressByKey({});
    setWorkerError(null);
  }, [ownedSignature]);

  const cancelOptimization = () => {
    jobIdRef.current += 1;
    terminateWorkers();
    setRunning(false);
  };

  const runOptimization = () => {
    if (!dataset || ownedBaseOps.length === 0) return;

    terminateWorkers();
    const jobId = jobIdRef.current + 1;
    jobIdRef.current = jobId;

    setRunning(true);
    setWorkerError(null);
    setResults({});
    setProgressByKey({
      '153:daily2': 0,
      '243:daily2': 0,
      '153:daily1': 0,
      '243:daily1': 0,
    });

    const options: BaseOptimizerOptions = {
      useFiammetta: ownsFiammetta && useFiammetta,
      useSynergySupportRooms,
      searchDepth,
    };
    const ownedArray = Array.from(ownedIds);

    let completed = 0;
    const spawned: Worker[] = [];

    for (const { layout, schedule } of FOUR_PATTERNS) {
      const key = patternKey(layout, schedule);
      const worker = new Worker(
        new URL('./optimizer.worker.ts', import.meta.url),
        { type: 'module' },
      );

      worker.onmessage = (event: MessageEvent<WorkerResponseMessage>) => {
        const msg = event.data;
        if (msg.jobId !== jobIdRef.current) return;

        if (msg.type === 'progress') {
          setProgressByKey((prev) => ({ ...prev, [key]: msg.progress }));
        } else if (msg.type === 'result') {
          setResults((prev) => ({ ...prev, [key]: msg.result }));
          setProgressByKey((prev) => ({ ...prev, [key]: 1 }));
          completed += 1;
          worker.terminate();
          if (completed >= FOUR_PATTERNS.length) {
            setRunning(false);
            workersRef.current = [];
          }
        } else if (msg.type === 'error') {
          setWorkerError(msg.message);
          completed += 1;
          worker.terminate();
          if (completed >= FOUR_PATTERNS.length) {
            setRunning(false);
            workersRef.current = [];
          }
        }
      };

      worker.onerror = (err) => {
        if (jobId !== jobIdRef.current) return;
        setWorkerError(err.message || 'Worker実行中にエラーが発生しました');
        completed += 1;
        worker.terminate();
        if (completed >= FOUR_PATTERNS.length) {
          setRunning(false);
          workersRef.current = [];
        }
      };

      const req: WorkerRequestMessage = {
        jobId,
        layout,
        schedule,
        operators: dataset.operators,
        ownedIds: ownedArray,
        options,
      };
      worker.postMessage(req);
      spawned.push(worker);
    }

    workersRef.current = spawned;
  };

  return {
    operatorById,
    ownedBaseCount: ownedBaseOps.length,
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
  };
}
