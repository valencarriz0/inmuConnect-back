BEGIN;

CREATE TABLE IF NOT EXISTS inmobiliaria.admin_user_actions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES inmobiliaria.users(id) ON DELETE CASCADE,
  admin_id uuid NOT NULL REFERENCES inmobiliaria.users(id) ON DELETE RESTRICT,
  action text NOT NULL CHECK (action IN ('disabled', 'reactivated', 'password_reset_requested', 'correction_requested')),
  details jsonb,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE inmobiliaria.admin_user_actions ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS admin_user_actions_user_date
  ON inmobiliaria.admin_user_actions (user_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS admin_user_actions_admin_id
  ON inmobiliaria.admin_user_actions (admin_id);
CREATE INDEX IF NOT EXISTS users_registration_date
  ON inmobiliaria.users (created_at DESC, id);

ALTER TABLE inmobiliaria.notifications DROP CONSTRAINT IF EXISTS notifications_reference_type;
ALTER TABLE inmobiliaria.notifications DROP CONSTRAINT IF EXISTS notifications_type_check;

ALTER TABLE inmobiliaria.notifications
  ADD CONSTRAINT notifications_reference_type CHECK (
    (type = 'new_consultation' AND consultation_id IS NOT NULL
      AND publisher_application_id IS NULL AND search_alert_id IS NULL AND property_id IS NULL)
    OR (type IN ('publisher_approved', 'publisher_rejected', 'new_publisher_application')
      AND publisher_application_id IS NOT NULL
      AND consultation_id IS NULL AND search_alert_id IS NULL AND property_id IS NULL)
    OR (type = 'new_property_match' AND search_alert_id IS NOT NULL AND property_id IS NOT NULL
      AND consultation_id IS NULL AND publisher_application_id IS NULL)
    OR (type = 'profile_correction_requested' AND consultation_id IS NULL
      AND publisher_application_id IS NULL AND search_alert_id IS NULL AND property_id IS NULL)
  ),
  ADD CONSTRAINT notifications_type_check CHECK (
    type IN ('new_consultation', 'publisher_approved', 'publisher_rejected',
      'new_property_match', 'new_publisher_application', 'profile_correction_requested')
  );

ALTER TABLE inmobiliaria.auth_tokens ADD COLUMN IF NOT EXISTS pending_email text;
ALTER TABLE inmobiliaria.auth_tokens DROP CONSTRAINT IF EXISTS auth_tokens_purpose_check;
ALTER TABLE inmobiliaria.auth_tokens DROP CONSTRAINT IF EXISTS auth_tokens_pending_email_check;
ALTER TABLE inmobiliaria.auth_tokens
  ADD CONSTRAINT auth_tokens_purpose_check CHECK (purpose IN ('email_verification', 'password_reset', 'email_change')),
  ADD CONSTRAINT auth_tokens_pending_email_check CHECK ((purpose = 'email_change') = (pending_email IS NOT NULL));

COMMIT;
