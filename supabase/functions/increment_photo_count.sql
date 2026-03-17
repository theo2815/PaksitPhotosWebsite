
BEGIN
  UPDATE events
  SET photo_count = GREATEST(0, COALESCE(photo_count, 0) + amount)
  WHERE id = target_event_id;
END;
