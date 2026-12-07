import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ApiError } from '../../../lib/api/errors';
import { ScopedRequestRunner } from '../../../lib/scopedRequest';
import { useSession } from '../../auth/session/context';
import {
  getStoreById,
  updateOwnerStore,
  uploadOwnerStoreIcon,
  type StoreIconUploadExecutor,
  type StoreUpdateExecutor,
} from '../api/store.api';
import type { OwnerStoreUpdateRequest } from '../api/store.types';
import { createOwnerStoreScopeFromSession, type OwnerStoreScope } from '../domain/ownership';
import type { OwnerStore } from '../domain/store';
import { StoreContext, type StoreContextValue, type StoreStatus } from './context';

interface StoreProviderProps {
  children: ReactNode;
  updateExecutor?: StoreUpdateExecutor;
  uploadIconExecutor?: StoreIconUploadExecutor;
}

export function StoreProvider({
  children,
  updateExecutor = updateOwnerStore,
  uploadIconExecutor = uploadOwnerStoreIcon,
}: StoreProviderProps) {
  const { authReady, session } = useSession();
  const [store, setStore] = useState<OwnerStore | null>(null);
  const [status, setStatus] = useState<StoreStatus>('idle');
  const [error, setError] = useState<unknown>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<unknown>(null);

  const runnerRef = useRef<ScopedRequestRunner | null>(null);
  if (!runnerRef.current) {
    runnerRef.current = new ScopedRequestRunner();
  }
  const savingRef = useRef(false);

  const scope = useMemo<OwnerStoreScope | null>(() => {
    if (!session) {
      return null;
    }
    try {
      return createOwnerStoreScopeFromSession(session);
    } catch {
      return null;
    }
  }, [session]);

  const scopeKey = scope ? `${scope.ownerId}:${scope.storeId}` : null;
  const activeScopeKeyRef = useRef<string | null>(scopeKey);
  activeScopeKeyRef.current = scopeKey;

  const loadStore = useCallback(
    (activeScope: OwnerStoreScope, dedupe = false, preserveCurrent = false): Promise<void> =>
      runnerRef.current!.run(
        (signal) => getStoreById(activeScope, signal),
        {
          onStart: () => {
            if (!preserveCurrent) {
              setStatus('loading');
            }
            setError(null);
          },
          onSuccess: (next) => {
            setStore(next);
            setStatus('success');
          },
          onError: (caught) => {
            if (!preserveCurrent) {
              setStore(null);
              setStatus('error');
            }
            setError(caught);
          },
        },
        { dedupe },
      ),
    [],
  );

  const reload = useCallback(async () => {
    if (!scope) {
      runnerRef.current!.cancel();
      setStore(null);
      setStatus('idle');
      setError(null);
      return;
    }

    await loadStore(scope, true, false);
  }, [loadStore, scope]);

  const clearSaveError = useCallback(() => setSaveError(null), []);

  const updateStore = useCallback(
    async (request: OwnerStoreUpdateRequest): Promise<void> => {
      if (!scope) {
        throw new ApiError('ownership-unverified', 'No verified Owner store scope is available.');
      }
      if (savingRef.current) {
        return;
      }

      const requestScopeKey = `${scope.ownerId}:${scope.storeId}`;
      savingRef.current = true;
      setSaving(true);
      setSaveError(null);

      try {
        await updateExecutor(scope, request);
        if (activeScopeKeyRef.current !== requestScopeKey) {
          return;
        }
        // Only refresh Store data after the API confirms the update succeeded.
        await loadStore(scope, false, true);
      } catch (caught) {
        if (activeScopeKeyRef.current === requestScopeKey) {
          setSaveError(caught);
        }
        throw caught;
      } finally {
        if (activeScopeKeyRef.current === requestScopeKey) {
          savingRef.current = false;
          setSaving(false);
        }
      }
    },
    [loadStore, scope, updateExecutor],
  );

  const uploadIcon = useCallback(
    async (file: File, signal?: AbortSignal): Promise<string | undefined> => {
      if (!scope) {
        throw new ApiError('ownership-unverified', 'No verified Owner store scope is available.');
      }
      return uploadIconExecutor(scope, file, signal);
    },
    [scope, uploadIconExecutor],
  );

  useEffect(() => {
    // Restaurant state is strictly scoped to the current authenticated Owner
    // session. Clear it immediately on logout or account switch so a previous
    // user's restaurant context can never bleed into another session.
    const runner = runnerRef.current!;
    runner.cancel();
    savingRef.current = false;
    setStore(null);
    setError(null);
    setSaving(false);
    setSaveError(null);

    if (!session || !scope) {
      setStatus('idle');
      return;
    }

    if (!authReady) {
      return;
    }

    void loadStore(scope, false, false);

    return () => {
      runner.cancel();
    };
  }, [authReady, loadStore, scope, session]);

  const value = useMemo<StoreContextValue>(
    () => ({
      store,
      scope,
      status,
      error,
      saving,
      saveError,
      reload,
      updateStore,
      uploadIcon,
      clearSaveError,
    }),
    [clearSaveError, error, reload, saveError, saving, scope, status, store, updateStore, uploadIcon],
  );

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}
