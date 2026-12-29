import { useSyncExternalStore } from 'react';
import { useAuth } from '@/contexts/AuthContext';

/** Header choice for administrators and all-branch users: view every branch combined. Never changes the assigned POS branch. */
const KEY = 'imax-all-branches';
const listeners = new Set<() => void>();
let current = typeof localStorage !== 'undefined' && localStorage.getItem(KEY) === '1';

export function setAllBranchesView(value: boolean) {
  current = value;
  try { localStorage.setItem(KEY, value ? '1' : '0'); } catch { /* ignore */ }
  listeners.forEach(l => l());
}

export function useBranchScope() {
  const { branch, canAllBranches } = useAuth();
  const stored = useSyncExternalStore(cb => { listeners.add(cb); return () => listeners.delete(cb); }, () => current);
  const allBranches = canAllBranches && stored;
  /** null = every branch ("All branches"); otherwise the assigned branch id. */
  const branchId = allBranches ? null : branch?.id ?? null;
  return { canAllBranches, allBranches, branchId, branchName: allBranches ? 'All branches' : branch?.name ?? '' };
}
