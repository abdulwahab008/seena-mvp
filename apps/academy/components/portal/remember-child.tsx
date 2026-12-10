'use client';
import { useEffect } from 'react';
import { childCookie } from '@/lib/portal/children';

/**
 * Remembers the child a portal page is showing, so the next page opens on the same child.
 * It draws nothing. Put it on every portal page that shows one child at a time.
 */
export function RememberChild({ studentId }: { studentId?: string | null }) {
  useEffect(() => {
    if (!studentId) return;
    document.cookie = childCookie(studentId, window.location.protocol === 'https:');
  }, [studentId]);
  return null;
}
