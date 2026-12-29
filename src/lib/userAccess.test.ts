// @vitest-environment node
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ASSIGNABLE_SCREENS, resolveAccess } from '../../supabase/functions/manage-users/accessRules';
import { canOpenScreen, SCREENS } from './screenAccess';

describe('per-user access choices', () => {
  it('lets an admin give a user all branches and only some screens', () => {
    const result = resolveAccess({ role: 'custom', allBranches: true, screens: ['/inventory', '/reports'], branchId: 'b1' });
    expect(result).toEqual({ access: { roles: ['stock_manager', 'branch_supervisor'], allBranches: true, screens: ['/inventory', '/reports'] } });
  });
  it('opens only the ticked screens, whatever the role would normally allow', () => {
    const open = (path: string) => canOpenScreen(['stock_manager', 'branch_supervisor'], path, [], false, ['/inventory', '/reports']);
    expect(SCREENS.filter(s => open(s.path)).map(s => s.path)).toEqual(['/inventory', '/reports']);
    expect(open('/users')).toBe(false);
    expect(open('/profile')).toBe(true);
  });
  it('never hands out administration screens', () => {
    for (const path of ['/users', '/branches', '/settings', '/shop-settings', '/tax-settings', '/stores']) {
      expect(resolveAccess({ role: 'custom', screens: [path], branchId: 'b1' })).toHaveProperty('error');
    }
  });
  it('requires a screen and a starting branch', () => {
    expect(resolveAccess({ role: 'custom', screens: [], branchId: 'b1' })).toHaveProperty('error');
    expect(resolveAccess({ role: 'cashier', allBranches: true, branchId: null })).toHaveProperty('error');
  });
  it('does not give a till-only user any stock or supervisor powers', () => {
    expect(resolveAccess({ role: 'custom', screens: ['/pos', '/dashboard'], branchId: 'b1' })).toMatchObject({ access: { roles: ['cashier'] } });
  });
  it('offers only real screens', () => {
    expect(ASSIGNABLE_SCREENS.every(path => SCREENS.some(s => s.path === path))).toBe(true);
  });
});

// Runs the production branch guard from the newest migration that defines it.
const db = new PGlite();
const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const migration = readFileSync(`drizzle/migrations/${readdirSync('drizzle/migrations').find(f => f.includes('per_user_branch_and_screen_access'))}`, 'utf8');
const guard = migration.slice(migration.indexOf('CREATE OR REPLACE FUNCTION public.guard_profile_store'));

beforeAll(async () => {
  await db.exec(`
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT '${id(1)}'::uuid $$;
    CREATE FUNCTION public.is_platform_owner(uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;
    CREATE FUNCTION public.has_role(uuid, text) RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;
    CREATE FUNCTION public.has_all_branches(uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT current_setting('test.all', true) = 'on' $$;
    CREATE TABLE public.branches(id uuid PRIMARY KEY, store_id uuid);
    CREATE TABLE public.profiles(user_id uuid PRIMARY KEY, store_id uuid, branch_id uuid);
    INSERT INTO branches VALUES ('${id(3)}','${id(2)}'), ('${id(4)}','${id(2)}'), ('${id(5)}','${id(9)}');
    INSERT INTO profiles VALUES ('${id(1)}','${id(2)}','${id(3)}');
  `);
  await db.exec(guard);
  await db.exec('CREATE TRIGGER g BEFORE INSERT OR UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.guard_profile_store()');
}, 30000);
afterAll(async () => { await db.close(); });
const move = async (all: boolean, branch: number) => {
  await db.query("SELECT set_config('test.all', $1, false)", [all ? 'on' : 'off']);
  await db.query('UPDATE profiles SET branch_id = $1', [id(branch)]);
};

describe('changing your own branch', () => {
  it('is refused for a one-branch user', async () => { await expect(move(false, 4)).rejects.toThrow(/administrator/); });
  it('is allowed within the store for an all-branch user', async () => { await expect(move(true, 4)).resolves.toBeUndefined(); });
  it('is refused for another store’s branch', async () => { await expect(move(true, 5)).rejects.toThrow(); });
});
