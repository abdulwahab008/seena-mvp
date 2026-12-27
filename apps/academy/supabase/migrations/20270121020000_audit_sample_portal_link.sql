-- Product name (audit finding UX-13).
--
-- The message template editor shows a sample value next to each placeholder. The sample for
-- {{portal_link}} was an address with the product's old name in it, the last place a person at a
-- school could still read that name. It becomes a neutral example address. Only the sample shown
-- in the editor changes: a real message gets the school's own portal link when it is sent.

set lock_timeout = '5s';

update public.template_placeholder
   set sample_value = 'https://portal.example.edu.pk'
 where token = 'portal_link'
   and sample_value = 'https://portal.seenaacademy.edu.pk';
