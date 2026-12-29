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

// Runs the production stock branch limits against stand-in tables.
describe('stock changes by branch', () => {
  const stock = new PGlite();
  const limits = readFileSync(`drizzle/migrations/${readdirSync('drizzle/migrations').find(f => f.includes('limit_stock_changes_to_assigned_branch'))}`, 'utf8');
  const own = id(3), other = id(4);

  beforeAll(async () => {
    await stock.exec(`
      CREATE SCHEMA auth;
      CREATE ROLE authenticated;
      CREATE TYPE public.app_role AS ENUM ('admin','stock_manager');
      CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT '${id(1)}'::uuid $$;
      CREATE FUNCTION public.has_role(uuid, public.app_role) RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;
      CREATE FUNCTION public.has_any_role(uuid, public.app_role[]) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
      CREATE FUNCTION public.has_all_branches(uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT coalesce(current_setting('test.all', true) = 'on', false) $$;
      CREATE FUNCTION public.get_user_branch(uuid) RETURNS uuid LANGUAGE sql AS $$ SELECT '${own}'::uuid $$;
      CREATE TABLE public.branch_inventory(branch_id uuid, product_id uuid, quantity numeric, reserved_quantity numeric, last_restocked_at timestamptz, UNIQUE(branch_id, product_id));
      CREATE TABLE public.product_batches(branch_id uuid);
      CREATE TABLE public.stock_movements(branch_id uuid, product_id uuid, operation_type text, quantity numeric, reference_id uuid, reference_type text, reason text, performed_by uuid);
      CREATE TABLE public.stock_transfers(id uuid DEFAULT gen_random_uuid(), from_branch_id uuid, to_branch_id uuid, product_id uuid, quantity numeric, notes text, performed_by uuid);
      INSERT INTO branch_inventory(branch_id, product_id, quantity) VALUES ('${own}','${id(8)}',10), ('${other}','${id(8)}',10);
      GRANT USAGE ON SCHEMA auth, public TO authenticated;
      GRANT ALL ON ALL TABLES IN SCHEMA public TO authenticated;
      ALTER TABLE public.branch_inventory ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.product_batches ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.stock_movements ENABLE ROW LEVEL SECURITY;
      CREATE POLICY staff ON public.branch_inventory USING (true) WITH CHECK (true);
      CREATE POLICY staff ON public.product_batches USING (true) WITH CHECK (true);
      CREATE POLICY staff ON public.stock_movements USING (true) WITH CHECK (true);
    `);
    await stock.exec(limits);
    await stock.exec('SET ROLE authenticated');
  }, 30000);
  afterAll(async () => { await stock.close(); });

  const allAccess = (on: boolean) => stock.query("SELECT set_config('test.all', $1, false)", [on ? 'on' : 'off']);
  const transfer = (from: string, to: string) => stock.query('SELECT transfer_stock($1,$2,$3,1,null)', [from, to, id(8)]);
  const receive = (branch: string) => stock.query('INSERT INTO product_batches VALUES ($1)', [branch]);

  it('limits a one-branch user to their own branch', async () => {
    await allAccess(false);
    await expect(transfer(other, own)).rejects.toThrow('assigned branch');
    await expect(receive(other)).rejects.toThrow('row-level security');
    const changed = await stock.query('UPDATE branch_inventory SET quantity = 99 WHERE branch_id = $1', [other]);
    expect(changed.affectedRows).toBe(0);
    await receive(own);
    await transfer(own, other);
  });
  it('lets an all-branch user work in any branch', async () => {
    await allAccess(true);
    await receive(other);
    await transfer(other, own);
  });
});
