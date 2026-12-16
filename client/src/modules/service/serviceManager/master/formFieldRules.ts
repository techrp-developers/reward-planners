import type { BookingField, BookingInputType } from './masterApi';

/**
 * Client-side checks for the booking and enquiry form builders. They mirror the server rules
 * (serviceBookingForm.js, saveEnquiryForm) so problems show under the field before saving;
 * the server still validates every save and publish.
 */
export const INPUT_TYPE_LABELS: Record<BookingInputType, string> = {
  text: 'Short text', textarea: 'Long text', number: 'Number', email: 'Email', mobile: 'Mobile number',
  date: 'Date', dropdown: 'Dropdown', radio: 'Single choice', checkbox: 'Checkbox',
};
export const CHOICE_TYPES: BookingInputType[] = ['dropdown', 'radio', 'checkbox'];
const RESERVED = ['applicant_type', 'applicant', 'name', 'mobile', 'email', 'relationship'];
const FORBIDDEN = /(password|passcode|\botp\b|one[\s_-]?time|cvv|cvc|card[\s_-]?number|upi[\s_-]?pin|atm[\s_-]?pin|net[\s_-]?banking)/i;

/** A stable answer key from the label: lowercase letters, numbers and underscores, starting with a letter. */
export function keyFromLabel(label: string) {
  let key = label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 50);
  if (!/^[a-z]/.test(key)) key = `field_${key}`.slice(0, 50).replace(/_+$/, '');
  return key.length >= 2 ? key : '';
}

/** A key made from the label that is not in `taken`: aadhaar_card, aadhaar_card_2, … */
export function uniqueKey(label: string, taken: Set<string>, fallback = 'field') {
  const base = keyFromLabel(label) || fallback;
  let key = base;
  for (let n = 2; taken.has(key); n++) key = `${base}_${n}`;
  return key;
}

export type FieldErrors = { label?: string; key?: string; options?: string; input_type?: string };

const scopeOf = (field: BookingField) => field.variant_ids?.length ? [...field.variant_ids].sort((a, b) => a - b).join(',') : 'all';

export function validateBookingFields(fields: BookingField[]): FieldErrors[] {
  const seen = new Map<string, number>();
  return fields.map((field, index) => {
    const errors: FieldErrors = {};
    const label = field.label.trim();
    if (!label) errors.label = 'Enter the question customers will see.';
    else if (FORBIDDEN.test(`${field.key} ${label}`)) errors.label = 'Never ask for passwords, OTPs, PINs or card details.';
    if (!field.key) errors.key = label ? 'Enter a field key.' : undefined;
    else if (!/^[a-z][a-z0-9_]{1,49}$/.test(field.key)) errors.key = 'Use 2–50 lowercase letters, numbers or underscores, starting with a letter.';
    else if (RESERVED.includes(field.key)) errors.key = `"${field.key}" is already collected with the applicant details; remove this field or rename it.`;
    else {
      const scoped = `${field.key}|${scopeOf(field)}`;
      if (seen.has(scoped)) errors.key = `Another field (${(seen.get(scoped) ?? 0) + 1}) already uses this key. Change the label or the key.`;
      else seen.set(scoped, index);
    }
    if (CHOICE_TYPES.includes(field.input_type)) {
      const options = field.options || [];
      if (field.input_type !== 'checkbox' && options.length < 2) errors.options = 'Add at least two options, one per line.';
      else if (new Set(options.map(option => option.value.toLowerCase())).size !== options.length) errors.options = 'Each option must be different.';
    }
    return errors;
  });
}

export interface EnquiryFieldDraft { label: string; field_name: string; field_type: string; optionsText: string; originalOptions?: string | null }
export function validateEnquiryFields(fields: EnquiryFieldDraft[]): FieldErrors[] {
  const names = new Set<string>();
  return fields.map(field => {
    const errors: FieldErrors = {};
    if (!field.label.trim()) errors.label = 'Enter the question customers will see.';
    const name = field.field_name.trim().toLowerCase();
    if (!/^[a-z][a-z0-9_]*$/i.test(field.field_name.trim())) errors.key = 'Use letters, numbers or underscores, starting with a letter.';
    else if (names.has(name)) errors.key = 'Another question is worded the same. Change the wording.';
    names.add(name);
    // Stored choices that cannot be shown as text are kept as they are (sent back unchanged).
    if (field.field_type === 'select' && !(field.originalOptions && field.optionsText === '')) {
      const choices = field.optionsText.split(/\r?\n/).map(choice => choice.trim()).filter(Boolean);
      if (!choices.length) errors.options = 'Add the dropdown choices, one per line.';
      else if (new Set(choices).size !== choices.length) errors.options = 'Each choice must be different.';
    }
    return errors;
  });
}

/** Server messages look like "Field 3 (Label): …"; returns the zero-based field index, if any. */
export const fieldIndexOf = (message: string) => { const match = /^Field (\d+)\b/.exec(message); return match ? Number(match[1]) - 1 : null; };
export const hasErrors = (list: FieldErrors[]) => list.some(errors => Object.values(errors).some(Boolean));
