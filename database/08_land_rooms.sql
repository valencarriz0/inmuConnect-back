ALTER TABLE inmobiliaria.properties
  DROP CONSTRAINT IF EXISTS "properties_rooms_check";

ALTER TABLE inmobiliaria.properties
  ADD CONSTRAINT "properties_rooms_check"
  CHECK (rooms > 0 OR (property_type = 'land' AND rooms = 0));
