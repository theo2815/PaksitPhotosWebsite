export function validateEventForm(data) {
  const errors = {};
  
  if (!data.name || data.name.trim() === '') {
    errors.name = 'Event name is required';
  } else if (data.name.length < 2) {
    errors.name = 'Event name must be at least 2 characters';
  } else if (data.name.length > 100) {
    errors.name = 'Event name cannot exceed 100 characters';
  }

  if (!data.date) {
    errors.date = 'Event date is required';
  }

  const isValid = Object.keys(errors).length === 0;
  
  return { valid: isValid, errors };
}
