UPDATE messages
SET body = (SELECT body FROM message_defaults WHERE key = 'paywall')
WHERE key = 'paywall'
  AND body = 'Want the papers sent here on WhatsApp? Unlock this semester pass for {price}. Reply PAY to continue or PROMO CODE to apply a code.' ||
    char(10) || 'You can also download papers free on our website: {website_url}';
