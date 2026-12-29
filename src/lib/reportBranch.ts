export const ALL_REPORT_BRANCHES = 'all';

// This is query scoping only; database policies enforce access.
export function resolveReportBranch(canViewAll: boolean, selected: string, assigned: string | null): string | null {
  return canViewAll ? (selected === ALL_REPORT_BRANCHES ? null : selected) : assigned;
}