CREATE TABLE public.invoice_confirmations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 scope text NOT NULL CHECK (scope IN ('own','resale')),
 source_id uuid NOT NULL,
 company_id uuid NOT NULL REFERENCES public.companies(id),
 reference text NOT NULL CHECK (length(btrim(reference)) > 0),
 issued_on date NOT NULL,
 confirmed_at timestamptz NOT NULL DEFAULT now(),
 confirmed_by uuid NOT NULL DEFAULT auth.uid(),
 cancelled_at timestamptz
);
GRANT SELECT, INSERT, UPDATE ON public.invoice_confirmations TO authenticated;
GRANT ALL ON public.invoice_confirmations TO service_role;
ALTER TABLE public.invoice_confirmations ENABLE ROW LEVEL SECURITY;
CREATE POLICY "internal invoice confirmations" ON public.invoice_confirmations FOR ALL TO authenticated USING (public.is_internal_app()) WITH CHECK (public.is_internal_app());
CREATE UNIQUE INDEX invoice_confirmations_active ON public.invoice_confirmations(scope,source_id,company_id) WHERE cancelled_at IS NULL;
CREATE FUNCTION public.validate_invoice_confirmation() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
 IF TG_OP = 'UPDATE' THEN
  IF (to_jsonb(NEW) - 'cancelled_at') IS DISTINCT FROM (to_jsonb(OLD) - 'cancelled_at') OR OLD.cancelled_at IS NOT NULL OR NEW.cancelled_at IS NULL THEN
   RAISE EXCEPTION 'A confirmação só pode ser desfeita. Registre uma nova confirmação para corrigir os dados.';
  END IF;
  NEW.cancelled_at := now();
  RETURN NEW;
 END IF;
 IF NEW.issued_on > current_date THEN RAISE EXCEPTION 'A data de emissão não pode ser futura.'; END IF;
 NEW.reference := btrim(NEW.reference);
 NEW.confirmed_at := now();
 NEW.confirmed_by := auth.uid();
 NEW.cancelled_at := NULL;
 IF NEW.scope = 'own' THEN
  PERFORM 1 FROM public.shipments WHERE id = NEW.source_id AND company_id = NEW.company_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Remessa não encontrada para esta empresa.'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.shipment_items WHERE shipment_id = NEW.source_id AND qty > 0) THEN RAISE EXCEPTION 'A remessa não tem peças para confirmar.'; END IF;
 ELSE
  PERFORM 1 FROM public.resale_cycles WHERE id = NEW.source_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Ciclo não encontrado.'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.resale_cycle_allocations WHERE cycle_id = NEW.source_id AND company_id = NEW.company_id AND qty > 0) THEN RAISE EXCEPTION 'Não há rateio vinculado a esta empresa.'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER validate_invoice_confirmation BEFORE INSERT OR UPDATE ON public.invoice_confirmations FOR EACH ROW EXECUTE FUNCTION public.validate_invoice_confirmation();
CREATE FUNCTION public.guard_invoiced_source() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
DECLARE sid uuid; cid uuid; invoice_scope text;
BEGIN
 IF TG_TABLE_NAME = 'shipment_items' THEN
  sid := CASE WHEN TG_OP = 'DELETE' THEN OLD.shipment_id ELSE NEW.shipment_id END;
  PERFORM 1 FROM public.shipments WHERE id = sid FOR UPDATE;
  IF EXISTS (SELECT 1 FROM public.invoice_confirmations WHERE scope='own' AND source_id=sid AND cancelled_at IS NULL) OR (TG_OP='UPDATE' AND EXISTS (SELECT 1 FROM public.invoice_confirmations WHERE scope='own' AND source_id=OLD.shipment_id AND cancelled_at IS NULL)) THEN
   RAISE EXCEPTION 'Remessa com nota confirmada. Desfaça a confirmação antes de editar as peças.';
  END IF;
 ELSIF TG_TABLE_NAME = 'shipments' THEN
  IF EXISTS (SELECT 1 FROM public.invoice_confirmations WHERE scope='own' AND source_id=OLD.id AND cancelled_at IS NULL) AND (TG_OP='DELETE' OR NEW.company_id IS DISTINCT FROM OLD.company_id OR NEW.period_id IS DISTINCT FROM OLD.period_id OR NEW.id IS DISTINCT FROM OLD.id) THEN
   RAISE EXCEPTION 'Remessa com nota confirmada. Desfaça a confirmação antes de alterar ou excluir.';
  END IF;
 ELSIF TG_TABLE_NAME = 'resale_cycle_allocations' THEN
  sid := CASE WHEN TG_OP='DELETE' THEN OLD.cycle_id ELSE NEW.cycle_id END;
  cid := CASE WHEN TG_OP='DELETE' THEN OLD.company_id ELSE NEW.company_id END;
  PERFORM 1 FROM public.resale_cycles WHERE id=sid FOR UPDATE;
  IF EXISTS (SELECT 1 FROM public.invoice_confirmations WHERE scope='resale' AND source_id=sid AND company_id=cid AND cancelled_at IS NULL) OR (TG_OP='UPDATE' AND EXISTS (SELECT 1 FROM public.invoice_confirmations WHERE scope='resale' AND source_id=OLD.cycle_id AND company_id=OLD.company_id AND cancelled_at IS NULL)) THEN
   RAISE EXCEPTION 'Rateio com nota confirmada. Desfaça a confirmação antes de editar as peças.';
  END IF;
 ELSE
  IF EXISTS (SELECT 1 FROM public.invoice_confirmations WHERE scope='resale' AND source_id=OLD.id AND cancelled_at IS NULL) AND (TG_OP='DELETE' OR NEW.id IS DISTINCT FROM OLD.id OR NEW.closed_on IS DISTINCT FROM OLD.closed_on) THEN
   RAISE EXCEPTION 'Ciclo com nota confirmada. Desfaça a confirmação antes de reabrir ou alterar a data.';
  END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER guard_invoiced_shipment_items BEFORE INSERT OR UPDATE OR DELETE ON public.shipment_items FOR EACH ROW EXECUTE FUNCTION public.guard_invoiced_source();
CREATE TRIGGER guard_invoiced_shipments BEFORE UPDATE OR DELETE ON public.shipments FOR EACH ROW EXECUTE FUNCTION public.guard_invoiced_source();
CREATE TRIGGER guard_invoiced_allocations BEFORE INSERT OR UPDATE OR DELETE ON public.resale_cycle_allocations FOR EACH ROW EXECUTE FUNCTION public.guard_invoiced_source();
CREATE TRIGGER guard_invoiced_cycles BEFORE UPDATE OR DELETE ON public.resale_cycles FOR EACH ROW EXECUTE FUNCTION public.guard_invoiced_source();
COMMENT ON TABLE public.invoice_confirmations IS 'User-attested invoice issuance; preparing a shipment or closing a cycle does not confirm invoice issuance. No historical backfill.';