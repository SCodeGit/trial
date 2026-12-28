UPDATE message_defaults
SET body = 'Found {count} matching past questions. Showing {shown_count} at a time:
{papers}
{actions}'
WHERE key = 'result_intro';

UPDATE messages
SET body = (SELECT body FROM message_defaults WHERE key = 'result_intro')
WHERE key = 'result_intro'
  AND body = 'Found {count} past question(s):' || char(10) || '{papers}' || char(10) || char(10) ||
    'Reply ALL to download all PDFs, PDF 1 to download one, or TEXT 1 for copyable text.';

UPDATE message_defaults
SET body = 'Want these papers sent here on WhatsApp? Unlock this semester pass for {price}. Reply PAY to continue or PROMO followed by your code.
You can also download papers free on our website: {website_url}'
WHERE key = 'paywall';

UPDATE messages
SET body = (SELECT body FROM message_defaults WHERE key = 'paywall')
WHERE key = 'paywall'
  AND body = 'Want the papers sent here on WhatsApp? Unlock this semester pass for {price}. Reply PAY to continue or PROMO CODE to apply a code.' ||
    char(10) || 'You can also download papers free on our website: {website_url}';
