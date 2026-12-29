-- Replace read rules that always said yes with real conditions. Store isolation stays in place.

-- Shop reference data: readable by members of the same store.
ALTER POLICY "Branches viewable by authenticated users" ON public.branches
  USING (store_id = (select public.current_store_id()));
ALTER POLICY "Suppliers viewable by authenticated users" ON public.suppliers
  USING (store_id = (select public.current_store_id()));
ALTER POLICY "Settings viewable by authenticated users" ON public.system_settings
  USING (store_id = (select public.current_store_id()));
ALTER POLICY "Auth read taxes" ON public.tax_components
  USING (store_id = (select public.current_store_id()));

-- Screen settings: staff read their own role's settings, administrators read all of them.
ALTER POLICY "Read screen settings" ON public.role_screen_access
  USING (
    store_id = (select public.current_store_id())
    AND ((select public.has_role((select auth.uid()), 'admin')) OR public.has_role((select auth.uid()), role))
  );

-- Stock records: limited to the branches the user may work in.
ALTER POLICY "Inventory viewable by authenticated users" ON public.branch_inventory
  USING (store_id = (select public.current_store_id()) AND public.can_use_branch(branch_id));
ALTER POLICY "Auth read batches" ON public.product_batches
  USING (store_id = (select public.current_store_id()) AND public.can_use_branch(branch_id));
ALTER POLICY "Auth read transfers" ON public.stock_transfers
  USING (
    store_id = (select public.current_store_id())
    AND (public.can_use_branch(from_branch_id) OR public.can_use_branch(to_branch_id))
  );
ALTER POLICY "Suspended sales viewable by branch" ON public.suspended_sales
  USING (store_id = (select public.current_store_id()) AND public.can_use_branch(branch_id));

-- Creditor records: only staff who sell or supervise (branch isolation rules still apply on top).
ALTER POLICY "Staff view creditors" ON public.credit_customers
  USING (
    store_id = (select public.current_store_id())
    AND (select public.has_any_role((select auth.uid()), ARRAY['admin','cashier','branch_supervisor']::public.app_role[]))
  );
ALTER POLICY "Staff view credit sales" ON public.credit_sales
  USING (
    store_id = (select public.current_store_id())
    AND (select public.has_any_role((select auth.uid()), ARRAY['admin','cashier','branch_supervisor']::public.app_role[]))
  );
ALTER POLICY "Staff view payments" ON public.credit_payments
  USING (
    store_id = (select public.current_store_id())
    AND (select public.has_any_role((select auth.uid()), ARRAY['admin','cashier','branch_supervisor']::public.app_role[]))
  );

-- Sale and return lines: visible only when the sale or return itself is visible to the user.
ALTER POLICY "Sale items viewable with sales" ON public.sale_items
  USING (
    store_id = (select public.current_store_id())
    AND EXISTS (SELECT 1 FROM public.sales s WHERE s.id = sale_items.sale_id)
  );
ALTER POLICY "Return items viewable with returns" ON public.return_items
  USING (
    store_id = (select public.current_store_id())
    AND EXISTS (SELECT 1 FROM public.returns r WHERE r.id = return_items.return_id)
  );