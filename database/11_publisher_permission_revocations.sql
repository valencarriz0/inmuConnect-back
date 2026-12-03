BEGIN;

ALTER TABLE inmobiliaria.admin_user_actions
  DROP CONSTRAINT IF EXISTS admin_user_actions_action_check,
  ADD CONSTRAINT admin_user_actions_action_check CHECK (action IN (
    'disabled', 'reactivated', 'password_reset_requested', 'correction_requested', 'publishing_revoked'
  ));

ALTER TABLE inmobiliaria.notifications
  DROP CONSTRAINT IF EXISTS notifications_reference_type,
  DROP CONSTRAINT IF EXISTS notifications_type_check,
  ADD CONSTRAINT notifications_reference_type CHECK (
    (type = 'new_consultation' AND consultation_id IS NOT NULL
      AND publisher_application_id IS NULL AND search_alert_id IS NULL AND property_id IS NULL)
    OR (type IN ('publisher_approved', 'publisher_rejected', 'new_publisher_application')
      AND publisher_application_id IS NOT NULL
      AND consultation_id IS NULL AND search_alert_id IS NULL AND property_id IS NULL)
    OR (type = 'new_property_match' AND search_alert_id IS NOT NULL AND property_id IS NOT NULL
      AND consultation_id IS NULL AND publisher_application_id IS NULL)
    OR (type IN ('profile_correction_requested', 'publishing_revoked') AND consultation_id IS NULL
      AND publisher_application_id IS NULL AND search_alert_id IS NULL AND property_id IS NULL)
  ),
  ADD CONSTRAINT notifications_type_check CHECK (type IN (
    'new_consultation', 'publisher_approved', 'publisher_rejected', 'new_property_match',
    'new_publisher_application', 'profile_correction_requested', 'publishing_revoked'
  ));

DO $migration$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid = 'inmobiliaria.publisher_applications'::regclass AND conname = 'applications_resolution'
  ) THEN
    ALTER TABLE inmobiliaria.publisher_applications
      DROP CONSTRAINT applications_resolution,
      ADD CONSTRAINT applications_reviewed_date CHECK (reviewed_at >= created_at);
  END IF;
END;
$migration$;

ALTER TABLE inmobiliaria.publisher_applications
  DROP CONSTRAINT IF EXISTS publisher_applications_status_check,
  DROP CONSTRAINT IF EXISTS publisher_application_resolution,
  ADD CONSTRAINT publisher_applications_status_check CHECK (status IN ('pending', 'approved', 'rejected', 'revoked')),
  ADD CONSTRAINT publisher_application_resolution CHECK (
    (status = 'pending' AND reviewed_at IS NULL AND reviewed_by IS NULL AND rejection_reason IS NULL)
    OR (status IN ('approved', 'rejected', 'revoked') AND reviewed_at IS NOT NULL AND reviewed_by IS NOT NULL
      AND reviewed_by <> user_id AND (status = 'rejected' OR rejection_reason IS NULL))
  );

-- Las bases creadas con el script original conservan los triggers de solicitudes y perfiles.
DO $migration$
BEGIN
  IF to_regprocedure('inmobiliaria.guard_publisher_application()') IS NOT NULL THEN
    EXECUTE $ddl$
      CREATE OR REPLACE FUNCTION inmobiliaria.guard_publisher_application() RETURNS TRIGGER
      LANGUAGE plpgsql SET search_path = inmobiliaria, pg_catalog AS $function$
      BEGIN
        IF TG_OP = 'DELETE' THEN
          RAISE EXCEPTION 'Las solicitudes se conservan como historial.' USING ERRCODE = '23514';
        ELSIF TG_OP = 'INSERT' THEN
          IF NEW.status <> 'pending' THEN
            RAISE EXCEPTION 'La solicitud debe comenzar pendiente.' USING ERRCODE = '23514';
          END IF;
          PERFORM 1 FROM users WHERE id = NEW.user_id AND role = 'interested' AND account_status = 'active' FOR SHARE;
          IF NOT FOUND THEN
            RAISE EXCEPTION 'El solicitante debe ser un interesado activo.' USING ERRCODE = '23514';
          END IF;
        ELSIF OLD.status = 'approved' AND NEW.status = 'revoked'
          AND (to_jsonb(NEW) - 'status' - 'updated_at') = (to_jsonb(OLD) - 'status' - 'updated_at') THEN
          RETURN NEW;
        ELSIF OLD.status <> 'pending' OR NEW.status = 'revoked' OR
          ROW(NEW.id, NEW.user_id, NEW.publisher_type, NEW.tax_id, NEW.agency_name, NEW.phone)
            IS DISTINCT FROM ROW(OLD.id, OLD.user_id, OLD.publisher_type, OLD.tax_id, OLD.agency_name, OLD.phone) THEN
          RAISE EXCEPTION 'No se puede reescribir una solicitud ni su resolución.' USING ERRCODE = '23514';
        END IF;
        IF NEW.status IN ('approved', 'rejected') THEN
          PERFORM 1 FROM users WHERE id = NEW.reviewed_by AND role = 'admin' AND account_status = 'active' FOR SHARE;
          IF NOT FOUND THEN
            RAISE EXCEPTION 'La resolución requiere un administrador activo.' USING ERRCODE = '23514';
          END IF;
        END IF;
        RETURN NEW;
      END;
      $function$;
    $ddl$;
  END IF;

  IF to_regprocedure('inmobiliaria.check_publisher_consistency()') IS NOT NULL THEN
    EXECUTE $ddl$
      CREATE OR REPLACE FUNCTION inmobiliaria.check_publisher_consistency() RETURNS TRIGGER
      LANGUAGE plpgsql SET search_path = inmobiliaria, pg_catalog AS $function$
      DECLARE
        target_ids uuid[];
        target_id uuid;
        target_role text;
        has_profile boolean;
        is_approved boolean;
      BEGIN
        IF TG_TABLE_NAME = 'users' THEN
          target_ids := ARRAY[NEW.id, OLD.id];
        ELSE
          target_ids := ARRAY[NEW.user_id, OLD.user_id];
        END IF;
        FOR target_id IN SELECT DISTINCT unnest(target_ids) LOOP
          SELECT role INTO target_role FROM users WHERE id = target_id;
          IF NOT FOUND THEN CONTINUE; END IF;
          SELECT EXISTS (SELECT 1 FROM publisher_profiles WHERE user_id = target_id),
                 EXISTS (SELECT 1 FROM publisher_applications WHERE user_id = target_id AND status = 'approved')
            INTO has_profile, is_approved;
          -- El perfil anterior sigue vinculado a las publicaciones y conserva su historial.
          IF (target_role = 'publisher') IS DISTINCT FROM is_approved
            OR (is_approved AND NOT has_profile)
            OR (has_profile AND NOT is_approved AND NOT EXISTS (
              SELECT 1 FROM publisher_applications WHERE user_id = target_id AND status = 'revoked'
            )) THEN
            RAISE EXCEPTION 'Rol, perfil y aprobación de publicador inconsistentes para %.', target_id USING ERRCODE = '23514';
          END IF;
        END LOOP;
        RETURN NULL;
      END;
      $function$;
    $ddl$;
  END IF;
END;
$migration$;

COMMIT;
