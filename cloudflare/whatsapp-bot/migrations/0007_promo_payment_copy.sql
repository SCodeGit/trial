UPDATE messages
SET body = 'Promo code saved. Choose how you would like to pay to continue.'
WHERE key = 'promo_applied'
  AND body = (SELECT body FROM message_defaults WHERE key = 'promo_applied');

UPDATE message_defaults
SET body = 'Promo code saved. Choose how you would like to pay to continue.'
WHERE key = 'promo_applied';
