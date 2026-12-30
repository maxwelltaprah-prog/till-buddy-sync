ALTER POLICY "Categories addable by branch supervisors" ON public.categories
  WITH CHECK (
    public.has_role((select auth.uid()), 'branch_supervisor'::public.app_role)
    AND NOT EXISTS (SELECT 1 FROM public.user_access ua WHERE ua.user_id = (select auth.uid()) AND ua.screens IS NOT NULL)
  );

ALTER POLICY "Categories editable by branch supervisors" ON public.categories
  USING (
    public.has_role((select auth.uid()), 'branch_supervisor'::public.app_role)
    AND NOT EXISTS (SELECT 1 FROM public.user_access ua WHERE ua.user_id = (select auth.uid()) AND ua.screens IS NOT NULL)
  )
  WITH CHECK (
    public.has_role((select auth.uid()), 'branch_supervisor'::public.app_role)
    AND NOT EXISTS (SELECT 1 FROM public.user_access ua WHERE ua.user_id = (select auth.uid()) AND ua.screens IS NOT NULL)
  );