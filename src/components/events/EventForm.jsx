'use client';

import { useState } from 'react';
import { Input, Button } from '@/components/ui';
import { validateEventForm } from '@/lib/utils/validators';
import styles from './EventForm.module.css';

export default function EventForm({ initialData, onSubmit, loading, onCancel }) {
  const [formData, setFormData] = useState({
    name: initialData?.name || '',
    date: initialData?.date ? new Date(initialData.date).toISOString().split('T')[0] : '',
    location: initialData?.location || '',
  });

  const [errors, setErrors] = useState({});

  const handleChange = (e) => {
    const { id, value } = e.target;
    setFormData((prev) => ({ ...prev, [id]: value }));
    // Clear error for field on change
    if (errors[id]) {
      setErrors((prev) => ({ ...prev, [id]: null }));
    }
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    const { valid, errors: validationErrors } = validateEventForm(formData);
    
    if (!valid) {
      setErrors(validationErrors);
      return;
    }

    onSubmit(formData);
  };

  return (
    <form onSubmit={handleSubmit} className={styles.form}>
      <Input
        id="name"
        label="Event Name *"
        placeholder="e.g. Manila Marathon 2026"
        value={formData.name}
        onChange={handleChange}
        error={errors.name}
        disabled={loading}
        autoFocus
      />
      
      <Input
        id="date"
        type="date"
        label="Event Date *"
        value={formData.date}
        onChange={handleChange}
        error={errors.date}
        disabled={loading}
      />
      
      <Input
        id="location"
        label="Location (Optional)"
        placeholder="e.g. Quirino Grandstand"
        value={formData.location}
        onChange={handleChange}
        error={errors.location}
        disabled={loading}
      />

      <div className={styles.actions}>
        <Button 
          variant="ghost" 
          onClick={onCancel} 
          disabled={loading}
          type="button"
        >
          Cancel
        </Button>
        <Button 
          variant="primary" 
          type="submit" 
          loading={loading}
        >
          {initialData ? 'Save Changes' : 'Create Event'}
        </Button>
      </div>
    </form>
  );
}
