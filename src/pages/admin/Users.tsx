import { useState, useEffect } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Badge } from '@/components/ui/badge';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { toast } from 'sonner';
import {
  Plus,
  Loader2,
  Users as UsersIcon,
  Search,
  MoreHorizontal,
  Shield,
  UserPlus,
  KeyRound,
} from 'lucide-react';
import type { Profile, UserRole, AppRole, Branch } from '@/types/database';
import { ROLE_LABELS } from '@/types/database';
import { AddUserDialog } from '@/components/admin/AddUserDialog';
import { RoleScreenDialog } from '@/components/admin/RoleScreenDialog';
import { UserAccessFields, type UserAccessValue } from '@/components/admin/UserAccessFields';

interface UserWithRoles extends Profile {
  user_roles: UserRole[];
  access?: { all_branches: boolean; screens: string[] | null };
}

export default function Users() {
  const { user: currentUser, hasRole, refreshProfile } = useAuth();
  const isAdmin = hasRole('admin');
  const [users, setUsers] = useState<UserWithRoles[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [showRoleDialog, setShowRoleDialog] = useState(false);
  const [showAddUserDialog, setShowAddUserDialog] = useState(false);
  const [selectedUser, setSelectedUser] = useState<UserWithRoles | null>(null);
  const [access, setAccess] = useState<UserAccessValue>({ role: 'cashier', allBranches: false, branchId: '', screens: [] });
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showScreenDialog, setShowScreenDialog] = useState(false);
  const [showAccountDialog, setShowAccountDialog] = useState(false);
  const [accountEmail, setAccountEmail] = useState('');
  const [accountPassword, setAccountPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [accountError, setAccountError] = useState('');
  const openAccountDialog = (user: UserWithRoles) => {
    setSelectedUser(user); setAccountEmail(user.email); setAccountPassword(''); setConfirmPassword(''); setAccountError(''); setShowAccountDialog(true);
  };
  const saveAccount = async () => {
    if (!selectedUser) return;
    if (accountPassword !== confirmPassword) { setAccountError('Passwords do not match'); return; }
    setIsSubmitting(true); setAccountError('');
    try {
      const { data, error } = await supabase.functions.invoke('manage-users', { body: {
        action: 'update_user_account', userId: selectedUser.user_id, email: accountEmail,
        ...(accountPassword ? { password: accountPassword } : {}),
      } });
      if (error || data?.error) {
        let message = data?.error;
        if (!message && error && 'context' in error) { try { message = (await error.context.json()).error; } catch { /* Use fallback below. */ } }
        throw new Error(message || error?.message || 'Could not update account');
      }
      setAccountPassword(''); setConfirmPassword(''); setShowAccountDialog(false);
      await fetchData(); await refreshProfile(); toast.success('User account updated');
    } catch (error) { setAccountError(error instanceof Error ? error.message : 'Could not update account'); }
    finally { setIsSubmitting(false); }
  };

  useEffect(() => {
    fetchData();
  }, []);

  const fetchData = async () => {
    try {
      setIsLoading(true);
      const [profilesRes, rolesRes, branchesRes, accessRes] = await Promise.all([
        supabase
          .from('profiles')
          .select('*, branch:branches(*)')
          .order('full_name'),
        supabase.from('user_roles').select('*'),
        supabase.from('branches').select('*').eq('is_active', true).order('name'),
        supabase.from('user_access').select('user_id, all_branches, screens'),
      ]);

      if (profilesRes.error) throw profilesRes.error;
      if (rolesRes.error) throw rolesRes.error;
      if (branchesRes.error) throw branchesRes.error;
      if (accessRes.error) throw accessRes.error;

      // Combine profiles with their roles
      const profilesWithRoles = (profilesRes.data || []).map((profile) => ({
        ...profile,
        user_roles: (rolesRes.data || []).filter((r) => r.user_id === profile.user_id),
        access: (accessRes.data || []).find((a) => a.user_id === profile.user_id),
      })) as unknown as UserWithRoles[];

      setUsers(profilesWithRoles);
      setBranches(branchesRes.data as Branch[]);
    } catch (error) {
      console.error('Error fetching data:', error);
      toast.error('Failed to load users');
    } finally {
      setIsLoading(false);
    }
  };

  const filteredUsers = users.filter((user) => {
    if (!searchQuery) return true;
    const query = searchQuery.toLowerCase();
    return (
      user.full_name.toLowerCase().includes(query) ||
      user.email.toLowerCase().includes(query)
    );
  });

  const getInitials = (name: string) => {
    return name
      .split(' ')
      .map((n) => n[0])
      .join('')
      .toUpperCase()
      .slice(0, 2);
  };

  const getUserRoles = (user: UserWithRoles): AppRole[] => {
    return user.user_roles?.map((r) => r.role as AppRole) || [];
  };

  const openRoleDialog = (user: UserWithRoles) => {
    setSelectedUser(user);
    const roles = getUserRoles(user);
    const screens = roles.includes('admin') ? null : user.access?.screens ?? null;
    setAccess({
      role: screens ? 'custom' : roles[0] || 'cashier',
      allBranches: Boolean(user.access?.all_branches),
      branchId: user.branch_id || '',
      screens: screens ?? [],
    });
    setShowRoleDialog(true);
  };

  const handleAssignRole = async () => {
    if (!selectedUser) return;

    setIsSubmitting(true);
    try {
      // Saved on the server, which never leaves an account without a role.
      const { data, error } = await supabase.functions.invoke('manage-users', { body: {
        action: 'set_user_access', userId: selectedUser.user_id, role: access.role, branchId: access.branchId || null,
        allBranches: access.allBranches, screens: access.role === 'custom' ? access.screens : undefined,
      } });
      if (error || data?.error) {
        let message = data?.error;
        if (!message && error && 'context' in error) { try { message = (await error.context.json()).error; } catch { /* Use fallback below. */ } }
        throw new Error(message || error?.message || 'Could not save access');
      }

      toast.success('Access saved');
      setShowRoleDialog(false);
      fetchData();
    } catch (error) {
      console.error('Error saving access:', error);
      toast.error(error instanceof Error ? error.message : 'Could not save access');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleUpdateBranch = async (user: UserWithRoles, branchId: string | null) => {
    try {
      const { error } = await supabase
        .from('profiles')
        .update({ branch_id: branchId })
        .eq('id', user.id);

      if (error) throw error;
      toast.success('Branch updated');
      fetchData();
    } catch (error) {
      console.error('Error updating branch:', error);
      toast.error('Failed to update branch');
    }
  };

  const handleToggleActive = async (user: UserWithRoles) => {
    try {
      const { error } = await supabase
        .from('profiles')
        .update({ is_active: !user.is_active })
        .eq('id', user.id);

      if (error) throw error;
      toast.success(user.is_active ? 'User deactivated' : 'User activated');
      fetchData();
    } catch (error) {
      console.error('Error toggling user status:', error);
      toast.error('Failed to update user status');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold">Users</h1>
          <p className="text-muted-foreground">Manage user accounts, roles, branches and screens</p>
        </div>
        {isAdmin && (
          <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => setShowScreenDialog(true)}><Shield className="mr-2 h-4 w-4" />Role screen access</Button>
          <Button onClick={() => setShowAddUserDialog(true)}>
            <UserPlus className="mr-2 h-4 w-4" />
            Add User
          </Button>
          </div>
        )}
      </div>

      {/* Search */}
      <div className="relative max-w-md">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
        <Input
          placeholder="Search users..."
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          className="pl-9"
        />
      </div>

      {/* Users table */}
      {isLoading ? (
        <div className="flex items-center justify-center h-64">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
        </div>
      ) : filteredUsers.length === 0 ? (
        <div className="flex flex-col items-center justify-center h-64 text-center">
          <UsersIcon className="h-12 w-12 text-muted-foreground/50 mb-4" />
          <p className="text-muted-foreground">
            {searchQuery ? 'No users found' : 'No users yet'}
          </p>
        </div>
      ) : (
        <div className="rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>User</TableHead>
                <TableHead>Role</TableHead>
                <TableHead>Branch</TableHead>
                <TableHead className="text-center">Status</TableHead>
                <TableHead className="w-[70px]"></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredUsers.map((user) => {
                const roles = getUserRoles(user);
                const isCurrentUser = user.user_id === currentUser?.id;

                return (
                  <TableRow key={user.id}>
                    <TableCell>
                      <div className="flex items-center gap-3">
                        <Avatar>
                          <AvatarFallback>{getInitials(user.full_name)}</AvatarFallback>
                        </Avatar>
                        <div>
                          <p className="font-medium">
                            {user.full_name}
                            {isCurrentUser && (
                              <span className="ml-2 text-xs text-muted-foreground">(you)</span>
                            )}
                          </p>
                          <p className="text-sm text-muted-foreground">{user.email}</p>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell>
                      {user.access?.screens && !roles.includes('admin') ? (
                        <div>
                          <Badge variant="secondary">Custom access</Badge>
                          <p className="mt-1 text-xs text-muted-foreground">{user.access.screens.length} screen{user.access.screens.length === 1 ? '' : 's'}</p>
                        </div>
                      ) : roles.length > 0 ? (
                        <div className="flex flex-wrap gap-1">
                          {roles.map((role) => (
                            <Badge key={role} variant="secondary">
                              {ROLE_LABELS[role]}
                            </Badge>
                          ))}
                        </div>
                      ) : (
                        <span className="text-muted-foreground text-sm">No role assigned</span>
                      )}
                    </TableCell>
                    <TableCell>
                      <Select
                        value={user.branch_id || 'none'}
                        onValueChange={(value) =>
                          handleUpdateBranch(user, value === 'none' ? null : value)
                        }
                      >
                        <SelectTrigger className="w-[180px]">
                          <SelectValue placeholder="Select branch" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="none">No branch</SelectItem>
                          {branches.map((branch) => (
                            <SelectItem key={branch.id} value={branch.id}>
                              {branch.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      {user.access?.all_branches && !roles.includes('admin') && <p className="mt-1 text-xs text-muted-foreground">Access to all branches</p>}
                    </TableCell>
                    <TableCell className="text-center">
                      <Badge variant={user.is_active ? 'default' : 'secondary'}>
                        {user.is_active ? 'Active' : 'Inactive'}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon" aria-label={`Actions for ${user.full_name}`}>
                            <MoreHorizontal className="h-4 w-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem onClick={() => openAccountDialog(user)}><KeyRound className="mr-2 h-4 w-4" />Edit email &amp; password</DropdownMenuItem>
                          <DropdownMenuItem onClick={() => openRoleDialog(user)} disabled={isCurrentUser}>
                            <Shield className="mr-2 h-4 w-4" />
                            Role, branches &amp; screens
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onClick={() => handleToggleActive(user)}
                            disabled={isCurrentUser}
                          >
                            {user.is_active ? 'Deactivate' : 'Activate'}
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}

      {/* Role Assignment Dialog */}
      <Dialog open={showRoleDialog} onOpenChange={setShowRoleDialog}>
        <DialogContent className="max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Role, branches &amp; screens</DialogTitle>
            <DialogDescription>
              Set what {selectedUser?.full_name} can do
            </DialogDescription>
          </DialogHeader>
          <UserAccessFields value={access} onChange={setAccess} branches={branches} disabled={isSubmitting} />
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowRoleDialog(false)}>
              Cancel
            </Button>
            <Button onClick={handleAssignRole} disabled={isSubmitting}>
              {isSubmitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Save access
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Add User Dialog */}
      <RoleScreenDialog open={showScreenDialog} onOpenChange={setShowScreenDialog} />
      <Dialog open={showAccountDialog} onOpenChange={value => { if (!isSubmitting) { setShowAccountDialog(value); if (!value) { setAccountPassword(''); setConfirmPassword(''); } } }}>
        <DialogContent>
          <DialogHeader><DialogTitle>Edit user account</DialogTitle><DialogDescription>{selectedUser?.full_name}</DialogDescription></DialogHeader>
          <form className="space-y-4" onSubmit={event => { event.preventDefault(); void saveAccount(); }}>
            <div className="space-y-2"><Label htmlFor="account-email">Email</Label><Input id="account-email" type="email" required maxLength={254} value={accountEmail} disabled={isSubmitting} onChange={event => setAccountEmail(event.target.value)} /></div>
            <div className="space-y-2"><Label htmlFor="account-password">New password (optional)</Label><Input id="account-password" type="password" autoComplete="new-password" minLength={6} maxLength={128} value={accountPassword} disabled={isSubmitting} onChange={event => setAccountPassword(event.target.value)} /></div>
            <div className="space-y-2"><Label htmlFor="account-confirm">Confirm new password</Label><Input id="account-confirm" type="password" autoComplete="new-password" value={confirmPassword} disabled={isSubmitting} onChange={event => setConfirmPassword(event.target.value)} /></div>
            {accountError && <p role="alert" className="text-sm text-destructive">{accountError}</p>}
            <DialogFooter><Button type="button" variant="outline" disabled={isSubmitting} onClick={() => { setShowAccountDialog(false); setAccountPassword(''); setConfirmPassword(''); }}>Cancel</Button><Button type="submit" disabled={isSubmitting}>{isSubmitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save account</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <AddUserDialog
        open={showAddUserDialog}
        onOpenChange={setShowAddUserDialog}
        branches={branches}
        onUserAdded={fetchData}
      />
    </div>
  );
}
