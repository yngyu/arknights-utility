import { useEffect, useState } from 'react';
import {
  loadOwnedOperatorIds,
  OWNED_OPERATORS_STORAGE_KEY,
  saveOwnedOperatorIds,
} from './storage.ts';

export interface OwnedOperatorsState {
  ownedIds: ReadonlySet<string>;
  storageError: boolean;
  toggleOperator: (id: string) => void;
  setManyOperators: (ids: readonly string[], owned: boolean) => void;
  replaceAllOwned: (nextIds: Iterable<string>) => void;
  clearAllOwned: () => void;
}

function setsEqual(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size !== b.size) return false;
  for (const item of a) {
    if (!b.has(item)) return false;
  }
  return true;
}

export function useOwnedOperators(): OwnedOperatorsState {
  const [ownedIds, setOwnedIds] = useState<Set<string>>(() =>
    loadOwnedOperatorIds(),
  );
  const [storageError, setStorageError] = useState(false);

  const persist = (next: Set<string>) => {
    const saved = saveOwnedOperatorIds(next);
    setStorageError(!saved);
  };

  // Sync changes made in other browser tabs
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === OWNED_OPERATORS_STORAGE_KEY) {
        const loaded = loadOwnedOperatorIds();
        setOwnedIds((prev) => (setsEqual(prev, loaded) ? prev : loaded));
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const toggleOperator = (id: string) => {
    setOwnedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      persist(next);
      return next;
    });
  };

  const setManyOperators = (ids: readonly string[], owned: boolean) => {
    setOwnedIds((prev) => {
      let changed = false;
      for (const id of ids) {
        if (owned ? !prev.has(id) : prev.has(id)) {
          changed = true;
          break;
        }
      }
      if (!changed) return prev;
      const next = new Set(prev);
      for (const id of ids) {
        if (owned) {
          next.add(id);
        } else {
          next.delete(id);
        }
      }
      persist(next);
      return next;
    });
  };

  const replaceAllOwned = (nextIds: Iterable<string>) => {
    const next = new Set(nextIds);
    setOwnedIds((prev) => {
      if (setsEqual(prev, next)) return prev;
      persist(next);
      return next;
    });
  };

  const clearAllOwned = () => {
    setOwnedIds((prev) => {
      if (prev.size === 0) return prev;
      const next = new Set<string>();
      persist(next);
      return next;
    });
  };

  return {
    ownedIds,
    storageError,
    toggleOperator,
    setManyOperators,
    replaceAllOwned,
    clearAllOwned,
  };
}
