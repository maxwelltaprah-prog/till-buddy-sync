import { ROLE_VALUES } from './accountRules.ts';

/** Screens an administrator can tick for one user. Bulk Import is left out: only administrators can save its products. */
export const ASSIGNABLE_SCREENS = [
  '/pos', '/dashboard', '/products', '/categories', '/inventory', '/stock-movements', '/stock-transfers',
  '/expiry', '/suppliers', '/returns', '/creditors', '/reports', '/profit',
];

// The existing role whose data permissions let someone do the work on a screen.
const SCREEN_ROLE: Record<string, string> = {
  '/pos': 'cashier',
  '/returns': 'cashier',
  '/inventory': 'stock_manager',
  '/stock-transfers': 'stock_manager',
  '/expiry': 'stock_manager',
  '/suppliers': 'stock_manager',
  '/stock-movements': 'branch_supervisor',
  '/creditors': 'branch_supervisor',
  '/reports': 'branch_supervisor',
  '/profit': 'branch_supervisor',
};

export function rolesForScreens(screens: string[], allBranches: boolean): string[] {
  const roles = new Set(screens.map((screen) => SCREEN_ROLE[screen]).filter(Boolean));
  // Store-wide sales figures on the dashboard need supervisor access; a till-only user sees their own sales.
  if (screens.includes('/dashboard') && (allBranches || !roles.has('cashier'))) roles.add('branch_supervisor');
  if (!roles.size) roles.add('branch_supervisor');
  return [...roles];
}

export interface AccessSettings { roles: string[]; allBranches: boolean; screens: string[] | null }

/** Turns the administrator's choices for one user into the roles and settings to save. */
export function resolveAccess(input: { role: unknown; allBranches?: unknown; screens?: unknown; branchId: string | null }):
  { error: string } | { access: AccessSettings } {
  const { role, branchId } = input;
  if (role === 'admin') return { access: { roles: ['admin'], allBranches: false, screens: null } };
  const allBranches = input.allBranches === true;
  if (allBranches && !branchId) return { error: 'Choose the branch this user starts in' };
  if (role === 'custom') {
    if (!Array.isArray(input.screens) || !input.screens.length) return { error: 'Tick at least one screen' };
    if (!input.screens.every((screen) => typeof screen === 'string' && ASSIGNABLE_SCREENS.includes(screen))) {
      return { error: 'One of the selected screens cannot be assigned' };
    }
    if (!branchId) return { error: 'Choose a branch for this user' };
    const screens = [...new Set(input.screens as string[])];
    return { access: { roles: rolesForScreens(screens, allBranches), allBranches, screens } };
  }
  if (typeof role !== 'string' || !ROLE_VALUES.includes(role)) return { error: 'Choose a valid role' };
  return { access: { roles: [role], allBranches, screens: null } };
}
