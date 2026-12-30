// @vitest-environment node
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Runs the production category rules for branch supervisors against stand-in tables.
const db = new PGlite();
const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const migration = (name: string) => readFileSync(`drizzle/migrations/${readdirSync('drizzle/migrations').find(f => f.includes(name))}`, 'utf8');

beforeAll(async () => {
  await db.exec(`
    CREATE SCHEMA auth;
    CREATE ROLE authenticated;
    CREATE TYPE public.app_role AS ENUM ('branch_supervisor','cashier');
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT current_setting('test.uid')::uuid $$;
    CREATE FUNCTION public.has_role(uid uuid, r public.app_role) RETURNS boolean LANGUAGE sql
      AS $$ SELECT r = 'branch_supervisor' AND uid IN ('${id(1)}', '${id(3)}') $$;
    CREATE TABLE public.user_access(user_id uuid, screens text[]);
    CREATE TABLE public.categories(name text);
    INSERT INTO user_access VALUES ('${id(3)}', ARRAY['/categories']);
    INSERT INTO categories VALUES ('Drinks');
    GRANT USAGE ON SCHEMA auth, public TO authenticated;
    GRANT ALL ON ALL TABLES IN SCHEMA public TO authenticated;
    ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;
    CREATE POLICY view ON public.categories FOR SELECT TO authenticated USING (true);
  `);
  await db.exec(migration('supervisors_add_edit_categories'));
  await db.exec(migration('faster_category_supervisor_checks'));
  await db.exec('SET ROLE authenticated');
}, 30000);
afterAll(async () => { await db.close(); });

const signInAs = (n: number) => db.query("SELECT set_config('test.uid', $1, false)", [id(n)]);
const add = () => db.query("INSERT INTO categories VALUES ('Snacks')");
const edit = async () => (await db.query("UPDATE categories SET name = 'Beverages' WHERE name = 'Drinks' OR name = 'Beverages'")).affectedRows;
const remove = async () => (await db.query('DELETE FROM categories')).affectedRows;

describe('category changes', () => {
  it('lets a branch supervisor add and edit, but not delete', async () => {
    await signInAs(1);
    await add();
    expect(await edit()).toBe(1);
    expect(await remove()).toBe(0);
  });
  it.each([['cashier', 2], ['custom-access user', 3]])('keeps a %s view only', async (_, n) => {
    await signInAs(n);
    await expect(add()).rejects.toThrow('row-level security');
    expect(await edit()).toBe(0);
  });
});
