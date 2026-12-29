import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useAuth } from '@/contexts/AuthContext';
import { SCREENS, screenEnabled } from '@/lib/screenAccess';
import { ROLE_LABELS, type AppRole } from '@/types/database';
import { ASSIGNABLE_SCREENS } from '../../../supabase/functions/manage-users/accessRules';

export interface UserAccessValue {
  role: AppRole | 'custom';
  allBranches: boolean;
  branchId: string;
  screens: string[];
}

const ROLES: AppRole[] = ['admin', 'branch_supervisor', 'stock_manager', 'cashier'];
const VIEW_ONLY = ['/products', '/categories'];
const CHOICES = SCREENS.filter((screen) => ASSIGNABLE_SCREENS.includes(screen.path));

/** Role, branch access and screen choices for one user; shared by "Add User" and "Role, branches & screens". */
export function UserAccessFields({ value, onChange, branches, disabled }: {
  value: UserAccessValue;
  onChange: (value: UserAccessValue) => void;
  branches: { id: string; name: string }[];
  disabled?: boolean;
}) {
  const { screenOverrides } = useAuth();
  const isAdminRole = value.role === 'admin';

  const changeRole = (role: UserAccessValue['role']) => {
    // Switching to custom starts from the screens the previous role could open.
    const screens = role === 'custom' && !value.screens.length && value.role !== 'custom'
      ? CHOICES.filter((s) => screenEnabled(value.role as AppRole, s.path, screenOverrides)).map((s) => s.path)
      : value.screens;
    onChange({ ...value, role, screens });
  };
  const toggle = (path: string, on: boolean) =>
    onChange({ ...value, screens: on ? [...value.screens, path] : value.screens.filter((p) => p !== path) });

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor="access-role">Role</Label>
        <Select value={value.role} onValueChange={(v) => changeRole(v as UserAccessValue['role'])} disabled={disabled}>
          <SelectTrigger id="access-role"><SelectValue /></SelectTrigger>
          <SelectContent>
            {ROLES.map((role) => <SelectItem key={role} value={role}>{ROLE_LABELS[role]}</SelectItem>)}
            <SelectItem value="custom">Custom access (choose screens)</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {isAdminRole ? (
        <p className="text-sm text-muted-foreground">Administrators can open every screen in all branches.</p>
      ) : (
        <div className="space-y-2">
          <Label htmlFor="access-branches">Branch access</Label>
          <Select value={value.allBranches ? 'all' : 'one'} onValueChange={(v) => onChange({ ...value, allBranches: v === 'all' })} disabled={disabled}>
            <SelectTrigger id="access-branches"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="one">One branch only</SelectItem>
              <SelectItem value="all">All branches</SelectItem>
            </SelectContent>
          </Select>
        </div>
      )}

      <div className="space-y-2">
        <Label htmlFor="access-branch">{value.allBranches && !isAdminRole ? 'Starting branch' : 'Branch'}</Label>
        <Select value={value.branchId || 'none'} onValueChange={(v) => onChange({ ...value, branchId: v === 'none' ? '' : v })} disabled={disabled}>
          <SelectTrigger id="access-branch"><SelectValue placeholder="Select branch" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="none">No branch</SelectItem>
            {branches.map((branch) => <SelectItem key={branch.id} value={branch.id}>{branch.name}</SelectItem>)}
          </SelectContent>
        </Select>
        {value.allBranches && !isAdminRole && (
          <p className="text-xs text-muted-foreground">They can switch branch, or view all together, from the top of the screen.</p>
        )}
      </div>

      {value.role === 'custom' && (
        <fieldset className="space-y-3 rounded-lg border p-3" disabled={disabled}>
          <legend className="px-1 text-sm font-medium">Screens this user can open</legend>
          <div className="flex items-center justify-between">
            <span className="text-xs text-muted-foreground">{value.screens.length} of {CHOICES.length} selected</span>
            <div className="flex gap-1">
              <Button type="button" size="sm" variant="ghost" onClick={() => onChange({ ...value, screens: CHOICES.map((s) => s.path) })}>Select all</Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => onChange({ ...value, screens: [] })}>Clear</Button>
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {CHOICES.map((screen) => (
              <label key={screen.path} className="flex items-center gap-2 text-sm">
                <Checkbox checked={value.screens.includes(screen.path)} onCheckedChange={(on) => toggle(screen.path, on === true)} disabled={disabled} />
                <span>{screen.label}{VIEW_ONLY.includes(screen.path) && <span className="text-muted-foreground"> (view only)</span>}</span>
              </label>
            ))}
          </div>
        </fieldset>
      )}
    </div>
  );
}
