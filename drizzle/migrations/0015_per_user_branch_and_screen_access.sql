CREATE TABLE public.user_access (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  store_id uuid NOT NULL REFERENCES public.stores(id) ON DELETE CASCADE,
  all_branches boolean NOT NULL DEFAULT false,
  screens text[],
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX user_access_store_id_idx ON public.user_access (store_id);
REVOKE ALL ON public.user_access FROM anon, authenticated;
GRANT SELECT ON public.user_access TO authenticated;
GRANT ALL ON public.user_access TO service_role;
ALTER TABLE public.user_access ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users read own access" ON public.user_access FOR SELECT TO authenticated
  USING (user_id = auth.uid());
CREATE POLICY "Store admins read access" ON public.user_access FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin') AND store_id = public.current_store_id());

CREATE FUNCTION public.has_all_branches(_uid uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.user_access a
    JOIN public.profiles p ON p.user_id = a.user_id AND p.store_id = a.store_id
    WHERE a.user_id = _uid AND a.all_branches
  )
$$;

ALTER POLICY "Creditor branch isolation" ON public.credit_customers
  USING (public.has_role(auth.uid(), 'admin') OR public.has_all_branches(auth.uid()) OR branch_id = public.get_user_branch(auth.uid())
    OR EXISTS (SELECT 1 FROM public.credit_sales s WHERE s.customer_id = credit_customers.id AND s.branch_id = public.get_user_branch(auth.uid())))
  WITH CHECK (public.has_role(auth.uid(), 'admin') OR public.has_all_branches(auth.uid()) OR branch_id = public.get_user_branch(auth.uid()));

ALTER POLICY "Credit sale branch isolation" ON public.credit_sales
  USING (public.has_role(auth.uid(), 'admin') OR public.has_all_branches(auth.uid()) OR branch_id = public.get_user_branch(auth.uid()))
  WITH CHECK (public.has_role(auth.uid(), 'admin') OR public.has_all_branches(auth.uid()) OR branch_id = public.get_user_branch(auth.uid()));

ALTER POLICY "Payment branch isolation" ON public.credit_payments
  USING (EXISTS (SELECT 1 FROM public.credit_sales s WHERE s.id = credit_payments.credit_sale_id AND s.store_id = credit_payments.store_id
    AND (public.has_role(auth.uid(), 'admin') OR public.has_all_branches(auth.uid()) OR s.branch_id = public.get_user_branch(auth.uid()))))
  WITH CHECK (EXISTS (SELECT 1 FROM public.credit_sales s WHERE s.id = credit_payments.credit_sale_id AND s.store_id = credit_payments.store_id
    AND (public.has_role(auth.uid(), 'admin') OR public.has_all_branches(auth.uid()) OR s.branch_id = public.get_user_branch(auth.uid()))));

ALTER POLICY "Cashiers view assigned branch credit transactions" ON public.sales
  USING (public.has_role(auth.uid(), 'cashier') AND store_id = public.current_store_id()
    AND (public.has_all_branches(auth.uid()) OR branch_id = public.get_user_branch(auth.uid()))
    AND EXISTS (SELECT 1 FROM public.credit_sales cs WHERE cs.sale_id = sales.id AND cs.store_id = sales.store_id AND cs.branch_id = sales.branch_id));

CREATE OR REPLACE FUNCTION public.guard_credit_branch_links()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
BEGIN
 IF TG_TABLE_NAME = 'credit_customers' THEN
  IF NEW.branch_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.id=NEW.branch_id AND b.store_id=NEW.store_id) THEN RAISE EXCEPTION 'Creditor branch must belong to the same store'; END IF;
 ELSE
  IF NOT EXISTS (SELECT 1 FROM public.sales s WHERE s.id=NEW.sale_id AND s.store_id=NEW.store_id AND s.branch_id=NEW.branch_id) THEN RAISE EXCEPTION 'Credit sale must match the original sale branch'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.credit_customers c WHERE c.id=NEW.customer_id AND c.store_id=NEW.store_id AND (public.has_role(auth.uid(), 'admin') OR public.has_all_branches(auth.uid()) OR c.branch_id=NEW.branch_id OR EXISTS (SELECT 1 FROM public.credit_sales cs WHERE cs.customer_id=c.id AND cs.branch_id=NEW.branch_id AND cs.store_id=NEW.store_id))) THEN RAISE EXCEPTION 'Select a creditor assigned to this branch'; END IF;
 END IF;
 RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.deduct_sale_item_stock()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE v_sale public.sales%ROWTYPE; v_available numeric; v_reserved numeric;
BEGIN
 SELECT * INTO v_sale FROM public.sales WHERE id=NEW.sale_id FOR UPDATE;
 IF NOT FOUND OR v_sale.store_id IS DISTINCT FROM NEW.store_id THEN RAISE EXCEPTION 'Sale item must belong to its sale store'; END IF;
 IF auth.uid() IS NOT NULL THEN
  IF public.current_store_id() IS DISTINCT FROM NEW.store_id OR NOT public.has_any_role(auth.uid(), ARRAY['admin','cashier']::public.app_role[]) THEN RAISE EXCEPTION 'Not authorized to sell this stock'; END IF;
  IF NOT public.has_role(auth.uid(), 'admin') AND (v_sale.cashier_id IS DISTINCT FROM auth.uid() OR (NOT public.has_all_branches(auth.uid()) AND v_sale.branch_id IS DISTINCT FROM public.get_user_branch(auth.uid()))) THEN RAISE EXCEPTION 'Sales must use your assigned outlet'; END IF;
 END IF;
 IF NEW.quantity IS NULL OR NEW.quantity <= 0 OR NEW.quantity::text IN ('NaN','Infinity','-Infinity') THEN RAISE EXCEPTION 'Sale quantity must be positive and finite'; END IF;
 IF v_sale.status IS DISTINCT FROM 'completed'::public.transaction_status THEN RAISE EXCEPTION 'Stock can only be sold on completed sales'; END IF;
 IF NOT EXISTS (SELECT 1 FROM public.products WHERE id=NEW.product_id AND store_id=NEW.store_id) THEN RAISE EXCEPTION 'Product is not in this store'; END IF;
 SELECT quantity, reserved_quantity INTO v_available, v_reserved FROM public.branch_inventory WHERE store_id=NEW.store_id AND branch_id=v_sale.branch_id AND product_id=NEW.product_id AND is_available FOR UPDATE;
 IF NOT FOUND OR COALESCE(v_available,0)-COALESCE(v_reserved,0) < NEW.quantity THEN RAISE EXCEPTION 'Insufficient stock at this outlet'; END IF;
 UPDATE public.branch_inventory SET quantity=quantity-NEW.quantity WHERE store_id=NEW.store_id AND branch_id=v_sale.branch_id AND product_id=NEW.product_id;
 INSERT INTO public.stock_movements(store_id,branch_id,product_id,operation_type,quantity,reference_id,reference_type,performed_by) VALUES(NEW.store_id,v_sale.branch_id,NEW.product_id,'sale',-NEW.quantity,NEW.sale_id,'sale',v_sale.cashier_id);
 RETURN NEW;
END $function$;

-- Staff may change their own assigned branch only when given all-branch access.
CREATE OR REPLACE FUNCTION public.guard_profile_store()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.is_platform_owner(auth.uid()) THEN
    IF TG_OP = 'INSERT' OR NEW.store_id IS DISTINCT FROM OLD.store_id THEN
      RAISE EXCEPTION 'Not allowed to change store';
    END IF;
    IF NEW.branch_id IS DISTINCT FROM OLD.branch_id AND NOT public.has_role(auth.uid(), 'admin') THEN
      IF NOT public.has_all_branches(auth.uid()) OR NEW.user_id IS DISTINCT FROM auth.uid()
         OR NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.id = NEW.branch_id AND b.store_id = NEW.store_id) THEN
        RAISE EXCEPTION 'Only an administrator can change your branch';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END $function$;