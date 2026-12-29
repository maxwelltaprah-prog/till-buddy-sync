// @vitest-environment node
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Runs the production read rules against stand-in tables, with store isolation deliberately left out
// so that each rule has to hold on its own.
const db = new PGlite();
const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const store = id(2), otherStore = id(9), own = id(3), other = id(4), me = id(1);
const migration = (name: string) => readFileSync(`drizzle/migrations/${readdirSync('drizzle/migrations').find(f => f.includes(name))}`, 'utf8');

const plain = ['branches', 'suppliers', 'system_settings', 'tax_components', 'credit_customers', 'credit_sales', 'credit_payments'];
const branchTables = ['branch_inventory', 'product_batches', 'suspended_sales'];
const policies: [string, string][] = [
  ['branches', 'Branches viewable by authenticated users'], ['suppliers', 'Suppliers viewable by authenticated users'],
  ['system_settings', 'Settings viewable by authenticated users'], ['tax_components', 'Auth read taxes'],
  ['role_screen_access', 'Read screen settings'], ['branch_inventory', 'Inventory viewable by authenticated users'],
  ['product_batches', 'Auth read batches'], ['stock_transfers', 'Auth read transfers'],
  ['suspended_sales', 'Suspended sales viewable by branch'], ['credit_customers', 'Staff view creditors'],
  ['credit_sales', 'Staff view credit sales'], ['credit_payments', 'Staff view payments'],
  ['sale_items', 'Sale items viewable with sales'], ['return_items', 'Return items viewable with returns'],
];

beforeAll(async () => {
  await db.exec(`
    CREATE SCHEMA auth;
    CREATE ROLE authenticated;
    CREATE TYPE public.app_role AS ENUM ('admin','branch_supervisor','stock_manager','cashier');
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT '${me}'::uuid $$;
    CREATE FUNCTION public.current_store_id() RETURNS uuid LANGUAGE sql AS $$ SELECT '${store}'::uuid $$;
    CREATE FUNCTION public.has_role(uuid, public.app_role) RETURNS boolean LANGUAGE sql AS $$ SELECT current_setting('test.role', true) = $2::text $$;
    CREATE FUNCTION public.has_any_role(uuid, public.app_role[]) RETURNS boolean LANGUAGE sql AS $$ SELECT current_setting('test.role', true) = ANY($2::text[]) $$;
    CREATE FUNCTION public.can_use_branch(uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT current_setting('test.role', true) = 'admin' OR current_setting('test.all', true) = 'on' OR $1 = '${own}'::uuid $$;

    ${plain.map(t => `CREATE TABLE public.${t}(store_id uuid); INSERT INTO public.${t} VALUES ('${store}'), ('${otherStore}');`).join('\n')}
    ${branchTables.map(t => `CREATE TABLE public.${t}(store_id uuid, branch_id uuid); INSERT INTO public.${t} VALUES ('${store}','${own}'), ('${store}','${other}');`).join('\n')}
    CREATE TABLE public.stock_transfers(store_id uuid, from_branch_id uuid, to_branch_id uuid);
    INSERT INTO public.stock_transfers VALUES ('${store}','${own}','${other}'), ('${store}','${other}','${own}'), ('${store}','${other}','${id(5)}');
    CREATE TABLE public.role_screen_access(store_id uuid, role public.app_role);
    INSERT INTO public.role_screen_access VALUES ('${store}','cashier'), ('${store}','stock_manager');

    CREATE TABLE public.sales(id uuid, store_id uuid, cashier_id uuid);
    INSERT INTO public.sales VALUES ('${id(10)}','${store}','${me}'), ('${id(11)}','${store}','${id(7)}');
    CREATE TABLE public.sale_items(store_id uuid, sale_id uuid);
    INSERT INTO public.sale_items VALUES ('${store}','${id(10)}'), ('${store}','${id(11)}');
    CREATE TABLE public.returns(id uuid, store_id uuid);
    INSERT INTO public.returns VALUES ('${id(20)}','${store}');
    CREATE TABLE public.return_items(store_id uuid, return_id uuid);
    INSERT INTO public.return_items VALUES ('${store}','${id(20)}');

    GRANT USAGE ON SCHEMA auth, public TO authenticated;
    GRANT SELECT ON ALL TABLES IN SCHEMA public TO authenticated;
    ${policies.map(([t, name]) => `ALTER TABLE public.${t} ENABLE ROW LEVEL SECURITY; CREATE POLICY "${name}" ON public.${t} FOR SELECT TO authenticated USING (true);`).join('\n')}
    ALTER TABLE public.sales ENABLE ROW LEVEL SECURITY;
    CREATE POLICY own_sales ON public.sales FOR SELECT TO authenticated USING (cashier_id = auth.uid() OR public.has_role(auth.uid(), 'admin'));
    ALTER TABLE public.returns ENABLE ROW LEVEL SECURITY;
    CREATE POLICY staff_returns ON public.returns FOR SELECT TO authenticated USING (public.has_any_role(auth.uid(), ARRAY['admin','cashier']::public.app_role[]));
    ${branchTables.map(t => `CREATE POLICY manage ON public.${t} FOR ALL TO authenticated USING (public.has_any_role(auth.uid(), ARRAY['admin','stock_manager','cashier']::public.app_role[]));`).join('\n')}
  `);
  await db.exec(migration('tighten_always_true_read_rules'));
  await db.exec(migration('enforce_branch_limit_on_reads'));
  await db.exec('SET ROLE authenticated');
}, 30000);
afterAll(async () => { await db.close(); });

const signIn = async (role: string, allBranches = false) => {
  await db.query("SELECT set_config('test.role', $1, false), set_config('test.all', $2, false)", [role, allBranches ? 'on' : 'off']);
};
const count = async (table: string) => (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM public.${table}`)).rows[0].n;

describe('who can read records', () => {
  it('keeps one shop’s records from another shop', async () => {
    await signIn('admin');
    for (const table of plain) expect(await count(table), table).toBe(1);
  });
  it('shows one-branch staff only their own branch, even where they manage the records', async () => {
    for (const role of ['cashier', 'stock_manager', 'branch_supervisor']) {
      await signIn(role);
      for (const table of branchTables) expect(await count(table), `${role} ${table}`).toBe(1);
      expect(await count('stock_transfers')).toBe(2);
    }
  });
  it('shows administrators and all-branch users every branch', async () => {
    for (const [role, all] of [['admin', false], ['cashier', true]] as const) {
      await signIn(role, all);
      for (const table of branchTables) expect(await count(table), table).toBe(2);
      expect(await count('stock_transfers')).toBe(3);
    }
  });
  it('hides creditor records from staff who do not sell or supervise', async () => {
    await signIn('stock_manager');
    for (const table of ['credit_customers', 'credit_sales', 'credit_payments']) expect(await count(table), table).toBe(0);
  });
  it('shows sale and return items only with a sale or return the user can see', async () => {
    await signIn('cashier');
    expect(await count('sale_items')).toBe(1);
    expect(await count('return_items')).toBe(1);
    await signIn('stock_manager');
    expect(await count('return_items')).toBe(0);
  });
  it('shows staff only their own role’s screen settings', async () => {
    await signIn('cashier');
    expect(await count('role_screen_access')).toBe(1);
    await signIn('admin');
    expect(await count('role_screen_access')).toBe(2);
  });
});
