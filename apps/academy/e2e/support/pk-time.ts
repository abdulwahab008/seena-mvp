// The school runs on Pakistan time (UTC+5), and the app derives "today" and "this month" from it.
// Specs that build dates with getUTC*() or toISOString() use this instead of new Date(), so the
// UTC fields read Pakistan's wall clock; otherwise they pick the wrong day or month between
// 00:00 and 05:00 PKT.
export const pkNow = () => new Date(Date.now() + 5 * 60 * 60 * 1000);
