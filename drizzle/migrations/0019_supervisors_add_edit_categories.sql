-- Branch supervisors may add and edit categories in their own store. Deleting stays with administrators.
-- Users on a hand-picked screen list keep view-only access. Store isolation is already enforced restrictively.
CREATE POLICY "Categories addable by branch supervisors" ON public.categories
  FOR INSERT TO authenticated
  WITH CHECK (
    public.has_role(auth.uid(), 'branch_supervisor'::public.app_role)
    AND NOT EXISTS (SELECT 1 FROM public.user_access ua WHERE ua.user_id = auth.uid() AND ua.screens IS NOT NULL)
  );

CREATE POLICY "Categories editable by branch supervisors" ON public.categories
  FOR UPDATE TO authenticated
  USING (
    public.has_role(auth.uid(), 'branch_supervisor'::public.app_role)
    AND NOT EXISTS (SELECT 1 FROM public.user_access ua WHERE ua.user_id = auth.uid() AND ua.screens IS NOT NULL)
  )
  WITH CHECK (
    public.has_role(auth.uid(), 'branch_supervisor'::public.app_role)
    AND NOT EXISTS (SELECT 1 FROM public.user_access ua WHERE ua.user_id = auth.uid() AND ua.screens IS NOT NULL)
  );