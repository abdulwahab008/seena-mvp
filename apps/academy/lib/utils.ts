import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

/** A stored key such as "pending_approval" as words: "Pending approval". */
export const humanize = (key: string): string => (key.charAt(0).toUpperCase() + key.slice(1)).replace(/_/g, ' ');
