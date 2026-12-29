import { useEffect, useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/integrations/supabase/client';
import { ALL_REPORT_BRANCHES, resolveReportBranch } from '@/lib/reportBranch';
import { toast } from 'sonner';
import { useBranchScope } from '@/hooks/useBranchScope';

export function useReportBranch() {
  const { branch, canAllBranches } = useAuth();
  const { allBranches } = useBranchScope();
  const headerScope = allBranches ? ALL_REPORT_BRANCHES : branch?.id ?? ALL_REPORT_BRANCHES;
  const [selectedBranch, setSelectedBranch] = useState(headerScope);
  useEffect(() => { setSelectedBranch(headerScope); }, [headerScope]);
  const [branches, setBranches] = useState<{ id: string; name: string; code: string }[]>([]);

  useEffect(() => {
    if (!canAllBranches) return;
    let active = true;
    supabase.from('branches').select('id, name, code').order('name').then(({ data, error }) => {
      if (!active) return;
      if (error) toast.error('Failed to load report branches');
      else setBranches(data || []);
    });
    return () => { active = false; };
  }, [canAllBranches]);

  const branchId = resolveReportBranch(canAllBranches, selectedBranch, branch?.id ?? null);
  const branchName = canAllBranches
    ? branches.find((b) => b.id === selectedBranch)?.name ?? 'All branches'
    : branch?.name ?? 'No branch assigned';

  return { canAllBranches, selectedBranch, setSelectedBranch, branches, branchId, branchName, canView: canAllBranches || Boolean(branchId) };
}