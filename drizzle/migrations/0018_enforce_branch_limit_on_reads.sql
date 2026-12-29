-- The management policies on these tables also grant reading across every branch, so the branch
-- condition has to be restrictive to hold.
CREATE POLICY "Branch limit on stock reads" ON public.branch_inventory
  AS RESTRICTIVE FOR SELECT TO authenticated USING (public.can_use_branch(branch_id));
CREATE POLICY "Branch limit on batch reads" ON public.product_batches
  AS RESTRICTIVE FOR SELECT TO authenticated USING (public.can_use_branch(branch_id));
CREATE POLICY "Branch limit on held sale reads" ON public.suspended_sales
  AS RESTRICTIVE FOR SELECT TO authenticated USING (public.can_use_branch(branch_id));