import { z } from 'zod';

/**
 * Sets the wording of the limits a rule leaves without its own message. Every rules file in this
 * folder imports this file, so the wording is in place wherever a rule is used.
 */

// Plain wording for limits a schema leaves without its own message, instead of Zod's
// "Number must be greater than or equal to 0". A schema's own message always wins.
z.config({
  customError: (issue) => {
    if (issue.code === 'too_small' && issue.origin === 'number') {
      return { message: Number(issue.minimum) === 0 ? 'Cannot be negative' : `Must be at least ${issue.minimum}` };
    }
    if (issue.code === 'too_big' && issue.origin === 'number') return { message: `Must be at most ${issue.maximum}` };
    if (issue.code === 'too_small' && issue.origin === 'string') return { message: Number(issue.minimum) <= 1 ? 'Required' : `Enter at least ${issue.minimum} characters` };
    if (issue.code === 'too_big' && issue.origin === 'string') return { message: `At most ${issue.maximum} characters` };
    return undefined;
  },
});
