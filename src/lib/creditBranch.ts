/** Null means all branches (admin or all-branch user); missing branch fails closed for other staff. */
export function creditBranchScope(allAccess: boolean, branchId?: string | null): string | null {
  return allAccess ? null : branchId || '00000000-0000-0000-0000-000000000000';
}