export const EVENT_STATUSES = {
  DRAFT: 'draft',
  ACTIVE: 'active',
  ARCHIVED: 'archived',
};

export const EVENT_STATUS_LABELS = {
  [EVENT_STATUSES.DRAFT]: 'Draft',
  [EVENT_STATUSES.ACTIVE]: 'Active',
  [EVENT_STATUSES.ARCHIVED]: 'Archived',
};

export const EVENT_STATUS_OPTIONS = [
  { value: 'draft', label: 'Draft' },
  { value: 'active', label: 'Active' },
  { value: 'archived', label: 'Archived' },
];

export const ITEMS_PER_PAGE = 12;
