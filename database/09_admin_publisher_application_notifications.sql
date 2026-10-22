-- Habilita un aviso por administrador activo para cada nueva solicitud de publicador.
-- Aplicar antes de desplegar el backend que crea este tipo de notificación.
BEGIN;

ALTER TABLE inmobiliaria.notifications
  DROP CONSTRAINT IF EXISTS notifications_reference_type;

ALTER TABLE inmobiliaria.notifications
  ADD CONSTRAINT notifications_reference_type CHECK (
    (type = 'new_consultation' AND consultation_id IS NOT NULL
      AND publisher_application_id IS NULL AND search_alert_id IS NULL AND property_id IS NULL)
    OR (type IN ('publisher_approved', 'publisher_rejected', 'new_publisher_application')
      AND publisher_application_id IS NOT NULL
      AND consultation_id IS NULL AND search_alert_id IS NULL AND property_id IS NULL)
    OR (type = 'new_property_match' AND search_alert_id IS NOT NULL AND property_id IS NOT NULL
      AND consultation_id IS NULL AND publisher_application_id IS NULL)
  );

ALTER TABLE inmobiliaria.notifications
  DROP CONSTRAINT IF EXISTS notifications_type_check;

ALTER TABLE inmobiliaria.notifications
  ADD CONSTRAINT notifications_type_check CHECK (
    type IN ('new_consultation', 'publisher_approved', 'publisher_rejected',
      'new_property_match', 'new_publisher_application')
  );

CREATE UNIQUE INDEX IF NOT EXISTS notifications_admin_application_unique
  ON inmobiliaria.notifications (user_id, publisher_application_id)
  WHERE type = 'new_publisher_application';

COMMIT;
