CREATE FUNCTION public.can_use_branch(_branch uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.has_role(auth.uid(), 'admin') OR public.has_all_branches(auth.uid())
    OR COALESCE(_branch = public.get_user_branch(auth.uid()), false)
$$;

CREATE POLICY "Branch limit on new stock" ON public.branch_inventory AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (public.can_use_branch(branch_id));
CREATE POLICY "Branch limit on stock changes" ON public.branch_inventory AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (public.can_use_branch(branch_id)) WITH CHECK (public.can_use_branch(branch_id));
CREATE POLICY "Branch limit on stock removal" ON public.branch_inventory AS RESTRICTIVE FOR DELETE TO authenticated
  USING (public.can_use_branch(branch_id));

CREATE POLICY "Branch limit on new batches" ON public.product_batches AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (public.can_use_branch(branch_id));
CREATE POLICY "Branch limit on batch changes" ON public.product_batches AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (public.can_use_branch(branch_id)) WITH CHECK (public.can_use_branch(branch_id));
CREATE POLICY "Branch limit on batch removal" ON public.product_batches AS RESTRICTIVE FOR DELETE TO authenticated
  USING (public.can_use_branch(branch_id));

CREATE POLICY "Branch limit on new movements" ON public.stock_movements AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (public.can_use_branch(branch_id));

CREATE OR REPLACE FUNCTION public.transfer_stock(p_from uuid, p_to uuid, p_product uuid, p_qty numeric, p_notes text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE v_avail numeric; v_id uuid;
BEGIN
  IF NOT public.has_any_role(auth.uid(), ARRAY['admin','stock_manager']::app_role[]) THEN RAISE EXCEPTION 'Not authorized'; END IF;
  IF NOT public.can_use_branch(p_from) THEN RAISE EXCEPTION 'You can only transfer stock out of your assigned branch'; END IF;
  IF p_qty IS NULL OR p_qty <= 0 THEN RAISE EXCEPTION 'Quantity must be positive'; END IF;
  IF p_from = p_to THEN RAISE EXCEPTION 'Source and destination must differ'; END IF;
  SELECT quantity INTO v_avail FROM branch_inventory WHERE branch_id=p_from AND product_id=p_product FOR UPDATE;
  IF COALESCE(v_avail,0) < p_qty THEN RAISE EXCEPTION 'Insufficient stock (available %)', COALESCE(v_avail,0); END IF;
  UPDATE branch_inventory SET quantity = quantity - p_qty WHERE branch_id=p_from AND product_id=p_product;
  INSERT INTO branch_inventory (branch_id, product_id, quantity, reserved_quantity) VALUES (p_to, p_product, p_qty, 0)
  ON CONFLICT (branch_id, product_id) DO UPDATE SET quantity = branch_inventory.quantity + p_qty, last_restocked_at = now();
  INSERT INTO stock_transfers (from_branch_id,to_branch_id,product_id,quantity,notes,performed_by)
  VALUES (p_from,p_to,p_product,p_qty,p_notes,auth.uid()) RETURNING id INTO v_id;
  INSERT INTO stock_movements (branch_id,product_id,operation_type,quantity,reference_id,reference_type,reason,performed_by) VALUES
  (p_from,p_product,'transfer_out',-p_qty,v_id,'transfer',p_notes,auth.uid()),
  (p_to,p_product,'transfer_in',p_qty,v_id,'transfer',p_notes,auth.uid());
  RETURN v_id;
END $function$;